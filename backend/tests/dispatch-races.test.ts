import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { createHmac } from 'node:crypto';
import type { Server } from 'node:http';
import app from '../src/app';
import { connectRedis, redis } from '../src/config/redis';
import { prisma } from '../src/config/database';
import { dispatchQueue } from '../src/queue/dispatch.queue';
import { startDispatchWorker } from '../src/workers/dispatch.worker';
import { closeTrackingSubscriber } from '../src/modules/tracking/tracking.service';

const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'whsec_aiopen_r2_test';

let server: Server;
let worker: Awaited<ReturnType<typeof startDispatchWorker>>;
let base: string;
const runPrefixes: string[] = [];
const riderIds: string[] = [];

type Json = Record<string, any>;

const api = async (
  method: string,
  path: string,
  options: { body?: string; token?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: Json }> => {
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    ...options.headers,
  };
  const res = await fetch(`${base}${path}`, { method, headers, body: options.body });
  const text = await res.text();
  let parsed: Json = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  return { status: res.status, body: parsed };
};

const sendWebhook = (orderId: string, amount: number, id?: string) => {
  const raw = JSON.stringify({
    id: id || `evt_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    type: 'payment.succeeded',
    data: { order_id: orderId, amount },
  });
  const t = Math.floor(Date.now() / 1000).toString();
  const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex');
  return api('POST', '/api/payments/webhook', { body: raw, headers: { 'x-signature': `t=${t},v1=${v1}` } });
};

const waitFor = async <T>(fn: () => Promise<T | null>, timeoutMs = 12_000, stepMs = 200): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value !== null) return value;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms`);
};

const makeActors = async (
  riders: number,
  customers: number,
  capacity = 2,
): Promise<{ riders: Json[]; restaurants: Json[]; customers: Json[] }> => {
  const res = await api('POST', '/api/eval/actors', {
    body: JSON.stringify({
      riders,
      restaurants: 1,
      customers,
      near: { lat: 22.3072, lng: 73.1812 },
      rider_capacity: capacity,
    }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const data = res.body;
  runPrefixes.push(data.riders[0].id.split('_').slice(0, 2).join('_'));
  riderIds.push(...data.riders.map((r: Json) => r.id));
  return data;
};

const createOrder = async (customerToken: string, restaurantId: string, total = 150) => {
  const key = `test_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const res = await api('POST', '/api/orders', {
    token: customerToken,
    headers: { 'idempotency-key': key },
    body: JSON.stringify({ restaurantId, total }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data as Json;
};

const markReady = async (restaurantToken: string, orderId: string) => {
  for (const status of ['ACCEPTED', 'READY']) {
    const res = await api('POST', `/api/orders/${orderId}/status`, {
      token: restaurantToken,
      body: JSON.stringify({ status }),
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
};

before(async () => {
  await connectRedis();
  worker = startDispatchWorker();
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  base = `http://127.0.0.1:${address.port}`;
});

const cleanupActors = async () => {
  for (const prefix of runPrefixes) {
    await prisma.order.deleteMany({
      where: { OR: [{ customerId: { startsWith: prefix } }, { restaurantId: { startsWith: prefix } }] },
    });
    await prisma.rider.deleteMany({ where: { id: { startsWith: prefix } } });
    await prisma.restaurant.deleteMany({ where: { id: { startsWith: prefix } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: prefix } } });
  }
  if (riderIds.length) {
    await redis.hDel('riders:heartbeat', ...riderIds);
    await redis.sendCommand(['ZREM', 'riders:locations', ...riderIds]);
  }
  runPrefixes.length = 0;
  riderIds.length = 0;
};

beforeEach(() => {
  runPrefixes.length = 0;
  riderIds.length = 0;
});

afterEach(cleanupActors);

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeTrackingSubscriber();
  await worker.close();
  await dispatchQueue.obliterate({ force: true });
  await dispatchQueue.close();
  await prisma.$disconnect();
  await redis.quit();
});

describe('Tomato Live integration', () => {
  it('serves OpenAPI docs and consistent error format', async () => {
    const ui = await fetch(`${base}/docs`);
    assert.equal(ui.status, 200);
    assert.match(await ui.text(), /Swagger UI/);
    const docs = await api('GET', '/docs/openapi.json');
    assert.equal(docs.status, 200);
    for (const path of [
      '/api/orders',
      '/api/orders/{id}/status',
      '/api/riders/{id}/location',
      '/api/riders/{id}/offers/{offerId}/accept',
      '/api/orders/{id}/track',
      '/api/payments/webhook',
      '/api/support/ask',
      '/api/eval/actors',
    ]) {
      assert.ok(docs.body.paths[path], `missing OpenAPI path ${path}`);
    }
    const unauth = await api('GET', '/api/orders/anything');
    assert.equal(unauth.status, 401);
    assert.equal(unauth.body.success, false);
    assert.equal(typeof unauth.body.error.code, 'string');
  });

  it('enforces idempotency, legal transitions and signed webhook replay protection', async () => {
    const { restaurants, customers } = await makeActors(1, 1);
    const key = `idem_${Date.now()}`;
    const body = JSON.stringify({ restaurantId: restaurants[0].id, total: 250 });
    const first = await api('POST', '/api/orders', {
      token: customers[0].token,
      headers: { 'idempotency-key': key },
      body,
    });
    const second = await api('POST', '/api/orders', {
      token: customers[0].token,
      headers: { 'idempotency-key': key },
      body,
    });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(first.body.data.id, second.body.data.id);
    assert.equal(first.body.data.total, 250);

    const orderId = first.body.data.id;
    const forged = await api('POST', '/api/payments/webhook', {
      body: JSON.stringify({ id: `forged_${Date.now()}`, type: 'payment.succeeded', data: { order_id: orderId, amount: 250 } }),
      headers: { 'x-signature': 't=123,v1=deadbeef' },
    });
    assert.equal(forged.status, 400);

    const eventId = `evt_${Date.now()}_replay`;
    assert.equal((await sendWebhook(orderId, 250, eventId)).status, 200);
    assert.equal((await sendWebhook(orderId, 250, eventId)).status, 200);

    const illegal = await api('POST', `/api/orders/${orderId}/status`, {
      token: restaurants[0].token,
      body: JSON.stringify({ status: 'READY' }),
    });
    assert.equal(illegal.status, 409);
    assert.equal(illegal.body.error.code, 'INVALID_ORDER_TRANSITION');
    assert.equal(await prisma.payment.count({ where: { orderId } }), 1);
  });

  it('prevents double assignment under a parallel accept race', async () => {
    const { riders, restaurants, customers } = await makeActors(1, 1, 2);
    const order = await createOrder(customers[0].token, restaurants[0].id);
    assert.equal((await sendWebhook(order.id, order.total)).status, 200);
    await markReady(restaurants[0].token, order.id);

    const offer = await waitFor(async () => {
      const res = await api('GET', `/api/riders/${riders[0].id}/offers`, { token: riders[0].token });
      return (res.body.offers || []).find((o: Json) => o.order_id === order.id) || null;
    });

    const attempts = await Promise.all(
      Array.from({ length: 10 }, () =>
        api('POST', `/api/riders/${riders[0].id}/offers/${offer.offer_id}/accept`, { token: riders[0].token }),
      ),
    );
    assert.equal(attempts.filter((a) => a.status === 200).length, 1, JSON.stringify(attempts));
    assert.equal(await prisma.assignment.count({ where: { orderId: order.id } }), 1);
    const rider = await prisma.rider.findUniqueOrThrow({ where: { id: riders[0].id } });
    assert.equal(rider.activeLoad, 1);
  });

  it('enforces rider capacity and reports zero safety violations', async () => {
    const { riders, restaurants, customers } = await makeActors(1, 1, 2);
    const orders = [];
    for (let i = 0; i < 3; i++) {
      const order = await createOrder(customers[0].token, restaurants[0].id);
      assert.equal((await sendWebhook(order.id, order.total)).status, 200);
      await markReady(restaurants[0].token, order.id);
      orders.push(order);
    }

    await waitFor(async () => {
      const res = await api('GET', `/api/riders/${riders[0].id}/offers`, { token: riders[0].token });
      const offers = res.body.offers || [];
      const assigned = await prisma.assignment.findMany({ where: { orderId: { in: orders.map((o) => o.id) } } });
      const acceptedOrders = new Set(assigned.map((a) => a.orderId));
      const fresh = offers.filter((o: Json) => !acceptedOrders.has(o.order_id));
      for (const offer of fresh.slice(0, 2)) {
        await api('POST', `/api/riders/${riders[0].id}/offers/${offer.offer_id}/accept`, { token: riders[0].token });
      }
      const load = await prisma.rider.findUniqueOrThrow({ where: { id: riders[0].id } });
      return load.activeLoad >= 2 ? true : null;
    });

    await new Promise((r) => setTimeout(r, 1000));
    const rider = await prisma.rider.findUniqueOrThrow({ where: { id: riders[0].id } });
    assert.equal(rider.activeLoad, 2);
    assert.ok(rider.activeLoad <= rider.capacity);
    const stats = await api('GET', '/api/eval/stats');
    assert.equal(stats.body.duplicate_assignments, 0);
    assert.equal(stats.body.capacity_violations, 0);
  });

  it('streams SSE tracking and grounds AI support answers in real data', async () => {
    const { riders, restaurants, customers } = await makeActors(1, 1, 2);
    const order = await createOrder(customers[0].token, restaurants[0].id);
    assert.equal((await sendWebhook(order.id, order.total)).status, 200);
    await markReady(restaurants[0].token, order.id);

    const offer = await waitFor(async () => {
      const res = await api('GET', `/api/riders/${riders[0].id}/offers`, { token: riders[0].token });
      return (res.body.offers || []).find((o: Json) => o.order_id === order.id) || null;
    });
    assert.equal(
      (await api('POST', `/api/riders/${riders[0].id}/offers/${offer.offer_id}/accept`, { token: riders[0].token })).status,
      200,
    );

    const controller = new AbortController();
    const streamRes = await fetch(`${base}/api/orders/${order.id}/track`, {
      headers: { authorization: `Bearer ${customers[0].token}` },
      signal: controller.signal,
    });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') || '', /text\/event-stream/);
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const readEvent = async () => {
      while (!buffer.includes('\n\n')) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('SSE stream closed');
        buffer += decoder.decode(chunk.value);
      }
      const idx = buffer.indexOf('\n\n');
      const event = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      return event;
    };
    const snapshot = await readEvent();
    assert.match(snapshot, /event: snapshot/);
    assert.equal(
      (await api('POST', `/api/riders/${riders[0].id}/location`, {
        token: riders[0].token,
        body: JSON.stringify({ lat: 22.31, lng: 73.182 }),
      })).status,
      200,
    );
    const live = await waitFor(async () => {
      const event = await readEvent();
      return event.includes('"lat":22.31') ? event : null;
    }, 5000, 100);
    assert.match(live, /eta/i);
    controller.abort();

    const support = await api('POST', '/api/support/ask', {
      token: customers[0].token,
      body: JSON.stringify({ question: 'Where is my order?', order_id: order.id }),
    });
    assert.equal(support.status, 200, JSON.stringify(support.body));
    assert.deepEqual(
      support.body.data.tools_called.map((t: Json) => t.name).sort(),
      ['calculate_order_delay', 'get_order_details', 'get_rider_location'],
    );
    assert.match(support.body.data.answer.toLowerCase(), /ready|rider|order/);
  });
});
