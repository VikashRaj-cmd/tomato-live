import { NextFunction, Request, Response } from 'express';
import { Actor } from '../orders/order.service';
import { askSupport, listOperationalDelays } from './support.service';

export const ask = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const actor: Actor = { userId: req.user!.userId, role: req.user!.role };
    const data = await askSupport(req.body.question, req.body.order_id, actor);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

export const delays = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const actor: Actor = { userId: req.user!.userId, role: req.user!.role };
    const data = await listOperationalDelays(actor);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};
