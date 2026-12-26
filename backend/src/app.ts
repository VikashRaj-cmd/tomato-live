import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import morgan from 'morgan';
import { errorHandler } from './middleware/error.middleware';
import { notFound } from './middleware/not-found.middleware';
import { env } from './config/env';
import authRoutes from './modules/auth/auth.routes';
import orderRoutes from './modules/orders/order.routes';
import paymentRoutes from './modules/payments/payment.routes';
import riderRoutes from './modules/riders/rider.routes';
import supportRoutes from './modules/support/support.routes';
import evalRoutes from './modules/eval/eval.routes';
import { openApiSpec } from './docs/openapi';

const app = express();

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: { 'script-src': ["'self'", "'unsafe-inline'"] },
    },
  }),
);
app.use(cors());
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));

app.use('/api/payments/webhook', express.raw({ type: 'application/json' }));
app.use(express.json());

app.get('/docs/openapi.json', (_req, res) => res.json(openApiSpec));
app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

app.get('/', (_req, res) => {
  res.json({
    success: true,
    message: 'Tomato Live API',
    docs: '/docs',
    health: '/api/health',
  });
});

app.get('/api/health', (req, res) => {
  res.json({ success: true, message: 'Tomato Live API is running', env: env.NODE_ENV });
});

app.use('/api/auth', authRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/riders', riderRoutes);
app.use('/api/support', supportRoutes);
if (env.ENABLE_EVAL_ENDPOINTS) app.use('/api/eval', evalRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
