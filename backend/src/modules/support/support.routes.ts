import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.middleware';
import { authorize } from '../../middleware/role.middleware';
import { validateBody } from '../../middleware/validation.middleware';
import { ask, delays } from './support.controller';

const router = Router();

const askSchema = z.object({
  question: z.string().min(3).max(500),
  order_id: z.string().min(1).optional(),
});

router.post('/ask', authenticate, validateBody(askSchema), ask);
router.get('/delays', authenticate, authorize('ADMIN'), delays);

export default router;
