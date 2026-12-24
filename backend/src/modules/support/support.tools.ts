import { DelayReason, OrderStatus, PaymentStatus, Role } from '@prisma/client';
import { prisma } from '../../config/database';
import { AppError } from '../../middleware/error.middleware';
import { canView, Actor } from '../orders/order.service';
import { getRiderLocation, isRiderOnline } from '../riders/rider.service';
import { estimateEtaMinutes, Point } from '../tracking/eta';

const PREP_TARGET_MINUTES = 15;
const PAYMENT_TARGET_MINUTES = 5;
const ASSIGNMENT_TARGET_MINUTES = 5;
const TRAVEL_BUFFER_MINUTES = 5;
const DEFAULT_TRAVEL_ETA_MINUTES = 20;

export const TOOL_NAMES = {
  GET_ORDER_DETAILS: 'get_order_details',
  GET_RIDER_LOCATION: 'get_rider_location',
  CALCULATE_ORDER_DELAY: 'calculate_order_delay',
} as const;

export const toolDeclarations = [
  {
    name: TOOL_NAMES.GET_ORDER_DETAILS,
    description: 'Get real order details, current status, payment status and status event history from the database.',
    parameters: {
      type: 'OBJECT',
      properties: {
        order_id: { type: 'STRING', description: 'The order id to look up' },
      },
      required: ['order_id'],
    },
  },
  {
    name: TOOL_NAMES.GET_RIDER_LOCATION,
    description: 'Get the latest stored GPS location of a rider from Redis GEO.',
    parameters: {
      type: 'OBJECT',
      properties: {
        rider_id: { type: 'STRING', description: 'The rider id to locate' },
      },
      required: ['rider_id'],
    },
  },
  {
    name: TOOL_NAMES.CALCULATE_ORDER_DELAY,
    description: 'Compute delay minutes and the classified delay reason from real order timestamps and events.',
    parameters: {
      type: 'OBJECT',
      properties: {
        order_id: { type: 'STRING', description: 'The order id to analyse' },
      },
      required: ['order_id'],
    },
  },
];

export const orderInclude = {
  restaurant: true,
  assignment: true,
  events: { orderBy: { createdAt: 'asc' as const } },
  offers: { orderBy: { createdAt: 'asc' as const } },
  payments: true,
};

export type FullOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

export const loadOrder = (orderId: string) =>
  prisma.order.findUnique({ where: { id: orderId }, include: orderInclude });

const minutesBetween = (from: Date | string, to: Date | string = new Date()): number =>
  Math.max(0, (new Date(to).getTime() - new Date(from).getTime()) / 60_000);

const eventTime = (order: FullOrder, status: OrderStatus): Date | null => {
  const event = order.events.find((e) => e.toStatus === status);
  return event ? event.createdAt : null;
};

export interface DelayAssessment {
  order_id: string;
  status: OrderStatus;
  delayed: boolean;
  delay_minutes: number;
  reason: DelayReason;
  evidence: Record<string, unknown>;
}

export const assessDelay = async (order: FullOrder): Promise<DelayAssessment> => {
  const now = new Date();
  const createdAt = order.createdAt;
  const acceptedAt = eventTime(order, OrderStatus.ACCEPTED);
  const readyAt = eventTime(order, OrderStatus.READY);
  const pickedUpAt = eventTime(order, OrderStatus.PICKED_UP);
  const baseEvidence: Record<string, unknown> = {
    created_at: createdAt.toISOString(),
    status: order.status,
    payment_status: order.paymentStatus,
    assigned_rider_id: order.assignedRiderId,
  };

  let reason: DelayReason = DelayReason.UNKNOWN;
  let delayMinutes = 0;

  if (order.status === OrderStatus.PLACED && order.paymentStatus !== PaymentStatus.SUCCEEDED) {
    const age = minutesBetween(createdAt, now);
    if (age >= PAYMENT_TARGET_MINUTES) {
      reason = DelayReason.PAYMENT_DELAY;
      delayMinutes = Math.round(age - PAYMENT_TARGET_MINUTES);
    }
  } else if (order.status === OrderStatus.PLACED || order.status === OrderStatus.ACCEPTED) {
    const prepStart = acceptedAt ?? createdAt;
    const prepElapsed = minutesBetween(prepStart, now);
    if (prepElapsed > PREP_TARGET_MINUTES) {
      reason = DelayReason.RESTAURANT_PREPARATION_DELAY;
      delayMinutes = Math.round(prepElapsed - PREP_TARGET_MINUTES);
    }
  } else if (order.status === OrderStatus.READY) {
    const readyTime = readyAt ?? order.updatedAt;
    const acceptedOffer = order.offers.find((o) => o.status === 'ACCEPTED');
    const assignmentAt = order.assignment?.acceptedAt ?? acceptedOffer?.updatedAt ?? null;
    const waitMinutes = assignmentAt
      ? minutesBetween(readyTime, assignmentAt)
      : minutesBetween(readyTime, now);

    if (waitMinutes > ASSIGNMENT_TARGET_MINUTES) {
      reason = DelayReason.RIDER_ASSIGNMENT_DELAY;
      delayMinutes = Math.round(waitMinutes - ASSIGNMENT_TARGET_MINUTES);
    }
    baseEvidence.ready_at = readyTime.toISOString();
    baseEvidence.assignment_at = assignmentAt ? assignmentAt.toISOString() : null;
  } else if (order.status === OrderStatus.PICKED_UP) {
    const travelStart = pickedUpAt ?? order.updatedAt;
    const travelElapsed = minutesBetween(travelStart, now);
    let etaMinutes = DEFAULT_TRAVEL_ETA_MINUTES;
    let destination: Point = { lat: order.restaurant.lat, lng: order.restaurant.lng };

    if (order.assignedRiderId) {
      const location = await getRiderLocation(order.assignedRiderId);
      if (location) {
        destination = location;
        etaMinutes = estimateEtaMinutes(
          { lat: order.restaurant.lat, lng: order.restaurant.lng },
          location,
        );
      }
    }

    if (travelElapsed > etaMinutes + TRAVEL_BUFFER_MINUTES) {
      reason = DelayReason.RIDER_TRAVEL_DELAY;
      delayMinutes = Math.round(travelElapsed - etaMinutes - TRAVEL_BUFFER_MINUTES);
    }
    baseEvidence.picked_up_at = travelStart.toISOString();
    baseEvidence.estimated_travel_minutes = etaMinutes;
  }

  return {
    order_id: order.id,
    status: order.status,
    delayed: reason !== DelayReason.UNKNOWN,
    delay_minutes: delayMinutes,
    reason,
    evidence: baseEvidence,
  };
};

export const assertToolAccess = async (order: FullOrder, actor: Actor): Promise<void> => {
  if (!(await canView(order, actor))) {
    throw new AppError(403, 'FORBIDDEN', 'Not allowed to access this order');
  }
};

export const getOrderDetailsTool = async (orderId: string, actor: Actor) => {
  const order = await loadOrder(orderId);
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
  await assertToolAccess(order, actor);

  return {
    order_id: order.id,
    status: order.status,
    total: order.total,
    payment_status: order.paymentStatus,
    assigned_rider_id: order.assignedRiderId,
    restaurant: { name: order.restaurant.name, lat: order.restaurant.lat, lng: order.restaurant.lng },
    created_at: order.createdAt.toISOString(),
    updated_at: order.updatedAt.toISOString(),
    status_events: order.events.map((e) => ({
      from: e.fromStatus,
      to: e.toStatus,
      at: e.createdAt.toISOString(),
    })),
  };
};

export const getRiderLocationTool = async (riderId: string, actor: Actor) => {
  if (actor.role !== Role.ADMIN) {
    const related = await prisma.order.findMany({
      where: { assignedRiderId: riderId },
      include: orderInclude,
    });
    const allowed = [];
    for (const order of related) {
      if (await canView(order, actor)) allowed.push(order);
    }
    if (allowed.length === 0) throw new AppError(403, 'FORBIDDEN', 'Not allowed to locate this rider');
  }
  const location = await getRiderLocation(riderId);
  if (!location) {
    return { rider_id: riderId, available: false, reason: 'NO_LOCATION_RECORDED' };
  }
  return {
    rider_id: riderId,
    available: true,
    lat: location.lat,
    lng: location.lng,
    online: await isRiderOnline(riderId),
    recorded_at: new Date().toISOString(),
  };
};

export const calculateOrderDelayTool = async (orderId: string, actor: Actor): Promise<DelayAssessment> => {
  const order = await loadOrder(orderId);
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
  await assertToolAccess(order, actor);
  return assessDelay(order);
};

export const executeTool = async (
  name: string,
  args: Record<string, unknown>,
  actor: Actor,
): Promise<unknown> => {
  switch (name) {
    case TOOL_NAMES.GET_ORDER_DETAILS:
      return getOrderDetailsTool(String(args.order_id ?? ''), actor);
    case TOOL_NAMES.GET_RIDER_LOCATION:
      return getRiderLocationTool(String(args.rider_id ?? ''), actor);
    case TOOL_NAMES.CALCULATE_ORDER_DELAY:
      return calculateOrderDelayTool(String(args.order_id ?? ''), actor);
    default:
      throw new AppError(400, 'UNKNOWN_TOOL', `Unknown tool: ${name}`);
  }
};
