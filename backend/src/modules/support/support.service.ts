import { DelayReason, OrderStatus, Role } from '@prisma/client';
import { prisma } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../middleware/error.middleware';
import { Actor } from '../orders/order.service';
import { estimateEtaMinutes } from '../tracking/eta';
import {
  assessDelay,
  calculateOrderDelayTool,
  executeTool,
  getOrderDetailsTool,
  getRiderLocationTool,
  loadOrder,
  orderInclude,
  toolDeclarations,
  TOOL_NAMES,
} from './support.tools';

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const GEMINI_TIMEOUT_MS = 8_000;
const MAX_TOOL_ROUNDS = 4;

interface GeminiPart {
  text?: string;
  functionCall?: { name: string; args: Record<string, unknown>; thought_signature?: string };
  functionResponse?: { name: string; response: unknown };
  thoughtSignature?: string;
}

interface GeminiContent {
  role: string;
  parts: GeminiPart[];
}

const SYSTEM_INSTRUCTION =
  'You are Tomato Live support. Answer ONLY using data returned by the provided tools. ' +
  'Never invent an order status, rider location, ETA, or delay reason. ' +
  'If a tool does not return the requested information, say that the information is unavailable. ' +
  'Always call get_order_details first, then calculate_order_delay, and get_rider_location whenever a rider is assigned. ' +
  'Quote the classified delay reason and evidence from calculate_order_delay in your answer.';

const resolveOrderId = async (question: string, requestedId: string | undefined, actor: Actor) => {
  if (requestedId) {
    const order = await loadOrder(requestedId);
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    return order.id;
  }

  if (actor.role === Role.ADMIN) {
    const latest = await prisma.order.findFirst({ orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (latest) return latest.id;
    const match = question.match(/\b(?:order\s*#?|id[:\s]*)([a-z0-9_-]{12,})\b/i);
    if (match) {
      const byId = await loadOrder(match[1]);
      if (byId) return byId.id;
    }
    return null;
  }

  if (actor.role === Role.CUSTOMER) {
    const latest = await prisma.order.findFirst({
      where: { customerId: actor.userId },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    return latest?.id ?? null;
  }

  if (actor.role === Role.RESTAURANT) {
    const restaurant = await prisma.restaurant.findUnique({ where: { userId: actor.userId } });
    if (restaurant) {
      const latest = await prisma.order.findFirst({
        where: { restaurantId: restaurant.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      return latest?.id ?? null;
    }
  }

  if (actor.role === Role.RIDER) {
    const rider = await prisma.rider.findUnique({ where: { userId: actor.userId } });
    if (rider) {
      const latest = await prisma.order.findFirst({
        where: { assignedRiderId: rider.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      return latest?.id ?? null;
    }
  }

  return null;
};

const callGemini = async (
  question: string,
  orderId: string,
  actor: Actor,
): Promise<{ answer: string; toolsCalled: Array<{ name: string; args: Record<string, unknown> }> } | null> => {
  if (!env.GEMINI_API_KEY) return null;

  const toolsCalled: Array<{ name: string; args: Record<string, unknown> }> = [];
  const contents: GeminiContent[] = [
    {
      role: 'user',
      parts: [{ text: `Customer question: ${question}\nAuthoritative order id to inspect: ${orderId}` }],
    },
  ];

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

      let response: Response;
      try {
        response = await fetch(`${GEMINI_URL}?key=${encodeURIComponent(env.GEMINI_API_KEY)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents,
            tools: [{ functionDeclarations: toolDeclarations }],
            systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
            generationConfig: { temperature: 0 },
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) {
        console.error('[support] Gemini request failed:', response.status, (await response.text()).slice(0, 500));
        return null;
      }

      const payload = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
      };
      const parts = payload.candidates?.[0]?.content?.parts ?? [];
      const calls = parts.filter((p) => !!p.functionCall);

      if (calls.length === 0) {
        const text = parts
          .filter((p) => typeof p.text === 'string')
          .map((p) => p.text)
          .join('\n')
          .trim();
        return text ? { answer: text, toolsCalled } : null;
      }

      contents.push({
        role: 'model',
        parts: calls.map((p) => ({
          functionCall: p.functionCall,
          ...(p.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : {}),
        })),
      });

      for (const call of calls) {
        const fn = call.functionCall!;
        const args = { ...fn.args };
        if (fn.name === TOOL_NAMES.GET_ORDER_DETAILS || fn.name === TOOL_NAMES.CALCULATE_ORDER_DELAY) {
          args.order_id = orderId;
        }
        const result = await executeTool(fn.name, args, actor);
        toolsCalled.push({ name: fn.name, args });
        contents.push({
          role: 'user',
          parts: [{ functionResponse: { name: fn.name, response: result as object } }],
        });
      }
    }
    return null;
  } catch {
    console.error('[support] Gemini unavailable, using grounded fallback');
    return null;
  }
};

const buildGroundedAnswer = async (
  question: string,
  orderId: string,
  actor: Actor,
  toolsCalled: Array<{ name: string; args: Record<string, unknown> }>,
) => {
  const details = await getOrderDetailsTool(orderId, actor);
  toolsCalled.push({ name: TOOL_NAMES.GET_ORDER_DETAILS, args: { order_id: orderId } });
  const delay = await calculateOrderDelayTool(orderId, actor);
  toolsCalled.push({ name: TOOL_NAMES.CALCULATE_ORDER_DELAY, args: { order_id: orderId } });

  let location: Awaited<ReturnType<typeof getRiderLocationTool>> | null = null;
  let etaMinutes: number | null = null;
  if (details.assigned_rider_id) {
    location = await getRiderLocationTool(details.assigned_rider_id, actor);
    toolsCalled.push({ name: TOOL_NAMES.GET_RIDER_LOCATION, args: { rider_id: details.assigned_rider_id } });
    if (
      location.available &&
      typeof (location as { lat?: unknown }).lat === 'number' &&
      typeof (location as { lng?: unknown }).lng === 'number'
    ) {
      const point = location as { lat: number; lng: number };
      etaMinutes = estimateEtaMinutes(
        { lat: details.restaurant.lat, lng: details.restaurant.lng },
        { lat: point.lat, lng: point.lng },
      );
    }
  }

  const q = question.toLowerCase();
  const asksDelay = q.includes('late') || q.includes('delay') || q.includes('why');
  let answer: string;

  if (asksDelay) {
    if (delay.delayed) {
      answer =
        `Order ${orderId} is currently ${details.status} and is classified as ${delay.reason} ` +
        `(${delay.delay_minutes} minutes beyond target). ` +
        `This is based on recorded events: ${JSON.stringify(delay.evidence)}.`;
    } else {
      answer =
        `Order ${orderId} is currently ${details.status} and is not flagged as delayed ` +
        `based on the recorded timestamps (payment: ${details.payment_status}).`;
    }
  } else {
    const locationSentence = location
      ? location.available && 'lat' in location
        ? ` The assigned rider's latest recorded position is lat ${location.lat}, lng ${location.lng} ` +
          `(${location.online ? 'online' : 'offline'}), giving an estimated ${etaMinutes} minute travel time ` +
          `at 20 km/h to the delivery area.`
        : ' The assigned rider has not sent a GPS location yet.'
      : ' No rider has been assigned yet.';
    answer =
      `Order ${orderId} is currently ${details.status} (payment: ${details.payment_status}).` +
      locationSentence;
  }

  return {
    answer,
    order_id: orderId,
    status: details.status,
    delay: {
      delayed: delay.delayed,
      delay_minutes: delay.delay_minutes,
      reason: delay.reason,
      evidence: delay.evidence,
    },
    rider_location: location,
    eta_minutes: etaMinutes,
    tools_called: toolsCalled,
    grounded: true,
  };
};

export const askSupport = async (question: string, orderIdInput: string | undefined, actor: Actor) => {
  if (actor.role !== Role.CUSTOMER && actor.role !== Role.ADMIN && actor.role !== Role.RESTAURANT && actor.role !== Role.RIDER) {
    throw new AppError(403, 'FORBIDDEN', 'Role cannot use support');
  }

  const orderId = await resolveOrderId(question, orderIdInput, actor);
  if (!orderId) {
    return {
      answer: 'No order was found for your account, so there is no status to report.',
      order_id: null,
      status: null,
      delay: null,
      rider_location: null,
      eta_minutes: null,
      tools_called: [],
      grounded: true,
      source: 'grounded-fallback',
    };
  }

  const gemini = await callGemini(question, orderId, actor);
  if (gemini) {
    const ground = await buildGroundedAnswer(question, orderId, actor, []);
    return {
      ...ground,
      answer: gemini.answer,
      tools_called: gemini.toolsCalled,
      source: 'gemini',
    };
  }

  const fallback = await buildGroundedAnswer(question, orderId, actor, []);
  return { ...fallback, source: 'grounded-fallback' };
};

export const listOperationalDelays = async (actor: Actor) => {
  if (actor.role !== Role.ADMIN) {
    throw new AppError(403, 'FORBIDDEN', 'Admin access required');
  }

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const orders = await prisma.order.findMany({
    where: {
      status: { in: [OrderStatus.PLACED, OrderStatus.ACCEPTED, OrderStatus.READY, OrderStatus.PICKED_UP] },
      createdAt: { gte: since },
    },
    include: orderInclude,
    orderBy: { createdAt: 'desc' },
    take: 100,
  });

  const delayed = [];
  for (const order of orders) {
    const assessment = await assessDelay(order);
    if (!assessment.delayed) continue;
    if (order.delayReason !== assessment.reason) {
      await prisma.order.update({ where: { id: order.id }, data: { delayReason: assessment.reason } });
    }
    delayed.push(assessment);
  }

  return { count: delayed.length, delays: delayed };
};

export { assessDelay };
