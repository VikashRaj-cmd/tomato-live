import { Router } from 'express';
import { z } from 'zod';
import { validateBody } from '../../middleware/validation.middleware';
import { actors, stats } from './eval.controller';

const router = Router();

const actorsSchema = z.object({
  riders: z.number().int().min(1).max(500),
  restaurants: z.number().int().min(1).max(500),
  customers: z.number().int().min(1).max(500),
  near: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  rider_capacity: z.number().int().min(1).max(20).optional(),
});

router.post('/actors', validateBody(actorsSchema), actors);
router.get('/stats', stats);

export default router;
