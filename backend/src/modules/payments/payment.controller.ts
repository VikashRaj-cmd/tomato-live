import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { AppError } from '../../middleware/error.middleware';
import { verifyWebhookSignature } from '../../utils/signature';
import * as paymentService from './payment.service';

const eventSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.object({
    order_id: z.string().min(1),
    amount: z.number().int().nonnegative(),
  }),
});

export const webhook = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rawBody = req.body as Buffer;
    if (!Buffer.isBuffer(rawBody)) {
      throw new AppError(400, 'INVALID_PAYLOAD', 'Raw request body required');
    }

    verifyWebhookSignature(rawBody, req.header('X-Signature'), env.WEBHOOK_SECRET);

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new AppError(400, 'INVALID_PAYLOAD', 'Invalid JSON payload');
    }

    const result = eventSchema.safeParse(parsed);
    if (!result.success) return next(result.error);

    const data = await paymentService.processWebhook(result.data);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};
