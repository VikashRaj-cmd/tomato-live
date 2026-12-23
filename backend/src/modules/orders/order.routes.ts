import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.middleware';
import { authorize } from '../../middleware/role.middleware';
import { validateBody } from '../../middleware/validation.middleware';
import { create, get, updateStatus } from './order.controller';
import { track } from '../tracking/tracking.controller';

const router = Router();

const itemSchema = z.object({
  name: z.string().min(1).max(120),
  quantity: z.number().int().positive(),
  unitPrice: z.number().int().nonnegative(),
});

const createOrderSchema = z
  .object({
    restaurantId: z.string().min(1),
    items: z.array(itemSchema).min(1).optional(),
    total: z.number().int().nonnegative().optional(),
    amount: z.number().int().nonnegative().optional(),
  })
  .refine((data) => !!data.items?.length || data.total !== undefined || data.amount !== undefined, {
    message: 'items or total is required',
  });

const statusSchema = z.object({
  status: z.enum(['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']),
  reason: z.string().max(200).optional(),
});

router.post('/', authenticate, authorize('CUSTOMER'), validateBody(createOrderSchema), create);
router.get('/:id', authenticate, get);
router.get('/:id/track', authenticate, track);
router.post('/:id/status', authenticate, validateBody(statusSchema), updateStatus);

export default router;
