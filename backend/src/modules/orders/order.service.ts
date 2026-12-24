import { OfferStatus, Order, OrderItem, OrderStatus, PaymentStatus, Prisma, Role } from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/database';
import { AppError } from '../../middleware/error.middleware';
import { enqueueDispatch } from '../../queue/dispatch.queue';
import { publishOrderStatus } from '../tracking/tracking.service';

export interface CreateOrderInput {
  restaurantId: string;
  items?: Array<{ name: string; quantity: number; unitPrice: number }>;
  total?: number;
  amount?: number;
}

export interface StatusInput {
  status: OrderStatus;
  reason?: string;
}

export interface Actor {
  userId: string;
  role: Role;
}

const transitions: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: [],
};

const isUniqueError = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

const toOrderJson = (order: Order & { items?: OrderItem[] }) => ({
  id: order.id,
  status: order.status,
  total: order.total,
  customerId: order.customerId,
  restaurantId: order.restaurantId,
  paymentStatus: order.paymentStatus,
  assignedRiderId: order.assignedRiderId,
  delayReason: order.delayReason,
  createdAt: order.createdAt,
  updatedAt: order.updatedAt,
  items: (order.items ?? []).map((item) => ({
    name: item.name,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
  })),
});

export const canView = async (order: Order, actor: Actor): Promise<boolean> => {
  if (actor.role === Role.ADMIN) return true;
  if (actor.role === Role.CUSTOMER) return order.customerId === actor.userId;

  if (actor.role === Role.RESTAURANT) {
    const restaurant = await prisma.restaurant.findUnique({ where: { userId: actor.userId } });
    return !!restaurant && restaurant.id === order.restaurantId;
  }

  if (actor.role === Role.RIDER) {
    const rider = await prisma.rider.findUnique({ where: { userId: actor.userId } });
    return !!rider && order.assignedRiderId === rider.id;
  }

  return false;
};

const assertCanMutate = async (order: Order, actor: Actor): Promise<void> => {
  if (actor.role === Role.ADMIN) return;

  if (actor.role === Role.CUSTOMER) {
    if (order.customerId !== actor.userId || order.status !== OrderStatus.PLACED) {
      throw new AppError(403, 'FORBIDDEN', 'Customer can only cancel a placed order');
    }
    return;
  }

  if (actor.role === Role.RESTAURANT) {
    const restaurant = await prisma.restaurant.findUnique({ where: { userId: actor.userId } });
    if (!restaurant || restaurant.id !== order.restaurantId) {
      throw new AppError(403, 'FORBIDDEN', 'Not your restaurant order');
    }
    if (
      order.status === OrderStatus.PICKED_UP ||
      order.status === OrderStatus.DELIVERED ||
      order.status === OrderStatus.CANCELLED
    ) {
      throw new AppError(409, 'ORDER_LOCKED', 'Order can no longer be changed by restaurant');
    }
    return;
  }

  if (actor.role === Role.RIDER) {
    const rider = await prisma.rider.findUnique({ where: { userId: actor.userId } });
    if (!rider || order.assignedRiderId !== rider.id) {
      throw new AppError(403, 'FORBIDDEN', 'Only the assigned rider can update this order');
    }
    return;
  }

  throw new AppError(403, 'FORBIDDEN', 'Role cannot update orders');
};

export const createOrder = async (customerId: string, key: string, input: CreateOrderInput) => {
  const existing = await prisma.idempotencyKey.findUnique({
    where: { customerId_key: { customerId, key } },
    include: { order: { include: { items: true } } },
  });
  if (existing) return { order: toOrderJson(existing.order), reused: true };

  const restaurant = await prisma.restaurant.findUnique({ where: { id: input.restaurantId } });
  if (!restaurant) throw new AppError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found');

  const items = input.items?.length
    ? input.items
    : [{ name: 'Order item', quantity: 1, unitPrice: input.total ?? input.amount ?? 0 }];

  const total = input.items?.length
    ? input.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
    : (input.total ?? input.amount ?? 0);

  if (total <= 0) throw new AppError(400, 'INVALID_ORDER_TOTAL', 'Order total must be greater than zero');

  try {
    return await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          customerId,
          restaurantId: input.restaurantId,
          status: OrderStatus.PLACED,
          paymentStatus: PaymentStatus.PENDING,
          total,
          items: { create: items },
          events: { create: { toStatus: OrderStatus.PLACED, actorId: customerId } },
        },
        include: { items: true },
      });

      await tx.idempotencyKey.create({
        data: { customerId, key, orderId: order.id },
      });

      return { order: toOrderJson(order), reused: false };
    }, TX_OPTIONS);
  } catch (error) {
    if (isUniqueError(error)) {
      const raced = await prisma.idempotencyKey.findUnique({
        where: { customerId_key: { customerId, key } },
        include: { order: { include: { items: true } } },
      });
      if (raced) return { order: toOrderJson(raced.order), reused: true };
    }
    throw error;
  }
};

export const getOrder = async (orderId: string, actor: Actor) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true, assignment: true },
  });
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
  if (!(await canView(order, actor))) throw new AppError(403, 'FORBIDDEN', 'Not allowed to view this order');
  return toOrderJson(order);
};

export const updateStatus = async (orderId: string, input: StatusInput, actor: Actor) => {
  const updated = await prisma.$transaction(async (tx) => {
    const orderRows = await tx.$queryRaw<Array<Order>>(
      Prisma.sql`SELECT * FROM "orders" WHERE id = ${orderId} FOR UPDATE`,
    );
    const order = orderRows[0];
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');

    await assertCanMutate(order, actor);

    if (input.status === OrderStatus.CANCELLED && actor.role === Role.RIDER) {
      throw new AppError(403, 'FORBIDDEN', 'Rider cannot cancel an order');
    }

    if (!transitions[order.status].includes(input.status)) {
      throw new AppError(
        409,
        'INVALID_ORDER_TRANSITION',
        `Order cannot move from ${order.status} to ${input.status}`,
      );
    }

    if (
      input.status === OrderStatus.ACCEPTED &&
      order.paymentStatus !== PaymentStatus.SUCCEEDED &&
      actor.role !== Role.ADMIN
    ) {
      throw new AppError(409, 'PAYMENT_REQUIRED', 'Payment must succeed before acceptance');
    }

    const updatedOrder = await tx.order.update({
      where: { id: orderId },
      data: {
        status: input.status,
        cancelledAt: input.status === OrderStatus.CANCELLED ? new Date() : undefined,
        events: {
          create: {
            fromStatus: order.status,
            toStatus: input.status,
            actorId: actor.userId,
            reason: input.reason,
          },
        },
      },
      include: { items: true },
    });

    if (
      order.assignedRiderId &&
      (input.status === OrderStatus.DELIVERED || input.status === OrderStatus.CANCELLED)
    ) {
      const riderRows = await tx.$queryRaw<Array<{ id: string; activeLoad: number }>>(
        Prisma.sql`SELECT id, "activeLoad" FROM "riders" WHERE id = ${order.assignedRiderId} FOR UPDATE`,
      );
      const rider = riderRows[0];
      if (rider && rider.activeLoad > 0) {
        await tx.rider.update({
          where: { id: order.assignedRiderId },
          data: { activeLoad: { decrement: 1 } },
        });
      }
    }

    if (input.status === OrderStatus.CANCELLED) {
      await tx.riderOffer.updateMany({
        where: { orderId, status: OfferStatus.PENDING },
        data: { status: OfferStatus.EXPIRED },
      });
    }

    return toOrderJson(updatedOrder);
  }, TX_OPTIONS);

  if (updated.status === OrderStatus.READY) await enqueueDispatch(updated.id);
  await publishOrderStatus(updated.id, updated.status);
  return updated;
};
