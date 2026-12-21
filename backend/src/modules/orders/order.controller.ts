import { NextFunction, Request, Response } from 'express';
import { AppError } from '../../middleware/error.middleware';
import * as orderService from './order.service';

export const create = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const key = req.header('Idempotency-Key');
    if (!key) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required');

    const result = await orderService.createOrder(req.user!.userId, key, req.body);
    res.status(201).json({ success: true, data: result.order, reused: result.reused });
  } catch (error) {
    next(error);
  }
};

export const get = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const order = await orderService.getOrder(req.params.id, {
      userId: req.user!.userId,
      role: req.user!.role,
    });
    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
};

export const updateStatus = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const order = await orderService.updateStatus(req.params.id, req.body, {
      userId: req.user!.userId,
      role: req.user!.role,
    });
    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
};
