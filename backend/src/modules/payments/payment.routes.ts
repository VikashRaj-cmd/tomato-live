import { Router } from 'express';
import { webhook } from './payment.controller';

const router = Router();

router.post('/webhook', webhook);

export default router;
