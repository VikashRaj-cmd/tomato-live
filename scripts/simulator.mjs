import crypto from 'crypto';

const args = Object.fromEntries(
  process.argv.slice(2).map((a, i, arr) =>
    a.startsWith('--') ? [a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true'] : [],
  ).filter(Boolean),
);

const base = (args.base || 'http://localhost:5000').replace(/\/$/, '') + '/api';
const riderCount = Number(args.riders || 100);
const orderCount = Number(args.orders || 200);
const restaurantCount = Number(args.restaurants || 5);
const customerCount = Number(args.customers || 10);
const capacity = Number(args.capacity || 2);
const near = { lat: Number(args['near-lat'] || 22.3072), lng: Number(args['near-lng'] || 73.1812) };
const statusConcurrency = Number(args['status-concurrency'] || 10);
const pingMs = Number(args['ping-ms'] || 5000);
const maxSeconds = Number(args['seconds'] || 120);
const webhookSecret = args['webhook-secret'] || 'whsec_aiopen_r2_test';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(method, path, token, body, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (index < items.length) {
        const current = index++;
        results[current] = await fn(items[current], current);
      }
    }),
  );
  return results;
}

const signWebhook = (body, ts) =>
  `t=${ts},v1=${crypto.createHmac('sha256', webhookSecret).update(`${ts}.${body}`).digest('hex')}`;

const main = async () => {
  const started = Date.now();
  const statsBefore = (await request('GET', '/eval/stats')).json;
  console.log(`[sim] creating ${riderCount} riders, ${restaurantCount} restaurants, ${customerCount} customers`);
  const actorsRes = await request('POST', '/eval/actors', null, {
    riders: riderCount,
    restaurants: restaurantCount,
    customers: customerCount,
    near,
    rider_capacity: capacity,
  });
  if (actorsRes.status !== 200) throw new Error(`eval/actors failed: ${JSON.stringify(actorsRes.json)}`);
  const { riders, restaurants, customers } = actorsRes.json;

  let stopPing = false;
  const positions = new Map(riders.map((r, i) => [r.id, { lat: near.lat + (i % 10 - 5) * 0.002, lng: near.lng + (Math.floor(i / 10) - 5) * 0.002 }]));
  const pingLoop = (async () => {
    let tick = 0;
    while (!stopPing) {
      tick++;
      await mapLimit(riders, 30, async (r) => {
        const p = positions.get(r.id);
        p.lat += Math.sin(tick / 4) * 0.0004;
        p.lng += Math.cos(tick / 4) * 0.0004;
        await request('POST', `/riders/${r.id}/location`, r.token, p);
      });
      await sleep(pingMs);
    }
  })();

  const createdAt = new Map();
  const orderSpecs = Array.from({ length: orderCount }, (_, i) => ({
    key: `sim_${started}_${i}`,
    customer: customers[i % customers.length],
    restaurant: restaurants[i % restaurants.length],
    total: 100 + (i % 5) * 50,
  }));

  console.log(`[sim] creating ${orderCount} orders`);
  const orders = await mapLimit(orderSpecs, 25, async (spec, i) => {
    const res = await request('POST', '/orders', spec.customer.token, {
      restaurantId: spec.restaurant.id,
      items: [{ name: 'Sim Item', quantity: 1, unitPrice: spec.total }],
    }, { 'Idempotency-Key': spec.key });
    if (res.status !== 201) return { index: i, error: res.json };
    const order = res.json.data ?? res.json;
    createdAt.set(order.id, Date.now());
    return { ...order, customer: spec.customer, restaurant: spec.restaurant };
  });
  const validOrders = orders.filter((o) => o.id);
  console.log(`[sim] orders created: ${validOrders.length}/${orderCount}`);

  console.log('[sim] paying and marking READY');
  await mapLimit(validOrders, statusConcurrency, async (order) => {
    const ts = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify({
      id: `simevt_${started}_${order.id}`,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: order.total },
    });
    const pay = await request('POST', '/payments/webhook', null, body, {
      'X-Signature': signWebhook(body, ts),
    });
    if (pay.status !== 200) {
      if (args.debug) console.error('[sim] webhook failed', pay.status, pay.json);
      return;
    }
    const acc = await request('POST', `/orders/${order.id}/status`, order.restaurant.token, { status: 'ACCEPTED' });
    if (acc.status !== 200 && args.debug) console.error('[sim] ACCEPTED failed', acc.status, acc.json);
    const rdy = await request('POST', `/orders/${order.id}/status`, order.restaurant.token, { status: 'READY' });
    if (rdy.status !== 200 && args.debug) console.error('[sim] READY failed', rdy.status, rdy.json);
  });

  let offersSeen = 0;
  let acceptsSucceeded = 0;
  let acceptsRejected = 0;
  let acceptLatencySum = 0;
  const seenOfferIds = new Set();
  const deadline = Date.now() + maxSeconds * 1000;

  console.log(`[sim] accepting offers for up to ${maxSeconds}s`);
  while (Date.now() < deadline) {
    const stats = (await request('GET', '/eval/stats')).json;
    if (stats.assigned_orders - statsBefore.assigned_orders >= validOrders.length) break;

    await mapLimit(riders, 25, async (r) => {
      const res = await request('GET', `/riders/${r.id}/offers`, r.token);
      if (res.status !== 200) return;
      const offers = res.json.offers ?? [];
      for (const offer of offers) {
        if (seenOfferIds.has(offer.offer_id)) continue;
        offersSeen++;
        const attempts = offersSeen % 5 === 0 ? 2 : 1;
        seenOfferIds.add(offer.offer_id);
        const results = await Promise.all(
          Array.from({ length: attempts }, () =>
            request('POST', `/riders/${r.id}/offers/${offer.offer_id}/accept`, r.token),
          ),
        );
        for (const result of results) {
          if (result.status === 200) {
            acceptsSucceeded++;
            acceptLatencySum += Date.now() - (createdAt.get(offer.order_id) ?? Date.now());
          } else {
            acceptsRejected++;
          }
        }
      }
    });
    await sleep(400);
  }

  stopPing = true;
  await pingLoop;
  const finalStats = (await request('GET', '/eval/stats')).json;
  const durationMs = Date.now() - started;
  const report = {
    duration_ms: durationMs,
    riders: riders.length,
    restaurants: restaurants.length,
    customers: customers.length,
    orders_created: validOrders.length,
    assigned_orders: finalStats.assigned_orders - statsBefore.assigned_orders,
    dispatch_success_rate: +(
      (finalStats.assigned_orders - statsBefore.assigned_orders) / Math.max(1, validOrders.length)
    ).toFixed(4),
    offers_seen: offersSeen,
    accepts_succeeded: acceptsSucceeded,
    accepts_rejected: acceptsRejected,
    avg_accept_latency_ms: acceptsSucceeded ? Math.round(acceptLatencySum / acceptsSucceeded) : null,
    duplicate_assignments: finalStats.duplicate_assignments,
    capacity_violations: finalStats.capacity_violations,
    offers: finalStats.offers,
    online_riders: finalStats.online_riders,
    verdict: finalStats.duplicate_assignments === 0 && finalStats.capacity_violations === 0 ? 'PASS' : 'FAIL',
  };
  console.log(JSON.stringify(report, null, 2));
  if (report.verdict !== 'PASS') process.exitCode = 1;
};

main().catch((error) => {
  console.error('[sim] error:', error);
  process.exit(1);
});
