import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.middleware';
import { authorize } from '../../middleware/role.middleware';
import { validateBody } from '../../middleware/validation.middleware';
import { updateLocation } from './rider.controller';
import { acceptOffer, listOffers } from '../dispatch/dispatch.controller';

const router = Router();

const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

router.post('/:id/location', authenticate, authorize('RIDER', 'ADMIN'), validateBody(locationSchema), updateLocation);
router.get('/:id/offers', authenticate, authorize('RIDER', 'ADMIN'), listOffers);
router.post('/:id/offers/:offerId/accept', authenticate, authorize('RIDER', 'ADMIN'), acceptOffer);

export default router;
