import { PaymentStatus, Prisma } from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/database';
import { AppError } from '../../middleware/error.middleware';

export interface WebhookEvent {
  id: string;
  type: string;
  data: {
    order_id: string;
    amount: number;
  };
}

const isUniqueError = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export const processWebhook = async (event: WebhookEvent) => {
  const existing = await prisma.paymentEvent.findUnique({ where: { id: event.id } });
  if (existing) {
    return {
      replayed: true,
      order_id: existing.orderId,
      payment_status: PaymentStatus.SUCCEEDED,
    };
  }

  if (event.type !== 'payment.succeeded') {
    return { ignored: true, order_id: event.data?.order_id ?? null };
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: event.data.order_id } });
      if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
      if (order.total !== event.data.amount) {
        throw new AppError(400, 'PAYMENT_AMOUNT_MISMATCH', 'Payment amount does not match order total');
      }

      await tx.paymentEvent.create({
        data: {
          id: event.id,
          type: event.type,
          orderId: order.id,
          amount: event.data.amount,
        },
      });

      await tx.payment.create({
        data: {
          orderId: order.id,
          amount: event.data.amount,
          providerEventId: event.id,
          status: PaymentStatus.SUCCEEDED,
        },
      });

      const updated = await tx.order.update({
        where: { id: order.id },
        data: { paymentStatus: PaymentStatus.SUCCEEDED },
      });

      return {
        replayed: false,
        order_id: updated.id,
        status: updated.status,
        total: updated.total,
        payment_status: updated.paymentStatus,
      };
    }, TX_OPTIONS);
  } catch (error) {
    if (isUniqueError(error)) {
      const raced = await prisma.paymentEvent.findUnique({ where: { id: event.id } });
      if (raced) {
        return {
          replayed: true,
          order_id: raced.orderId,
          payment_status: PaymentStatus.SUCCEEDED,
        };
      }
    }
    throw error;
  }
};
