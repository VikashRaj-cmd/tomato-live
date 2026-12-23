import { NextFunction, Request, Response } from 'express';
import { prisma } from '../../config/database';
import { AppError } from '../../middleware/error.middleware';
import { canView } from '../orders/order.service';
import { buildTrackingSnapshot, subscribeToOrder, TrackingEvent } from './tracking.service';

export const track = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id } });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');

    const allowed = await canView(order, {
      userId: req.user!.userId,
      role: req.user!.role,
    });
    if (!allowed) throw new AppError(403, 'FORBIDDEN', 'Not allowed to track this order');

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const write = (event: string, data: Record<string, unknown>) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const snapshot = await buildTrackingSnapshot(order.id);
    if (snapshot) write('snapshot', snapshot);

    const unsubscribe = await subscribeToOrder(order.id, (payload: TrackingEvent) => {
      write(payload.event, payload.data);
    });

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 15_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  } catch (error) {
    next(error);
  }
};
