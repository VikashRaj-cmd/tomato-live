import dotenv from 'dotenv';
dotenv.config();

const required = (key: string): string => {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
};

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT || '5000', 10),
  JWT_SECRET: process.env.JWT_SECRET || 'dev_jwt_secret_change_in_prod',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '24h',
  DATABASE_URL: process.env.DATABASE_URL || '',
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',
  WEBHOOK_SECRET: process.env.WEBHOOK_SECRET || 'whsec_aiopen_r2_test',
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  ENABLE_EVAL_ENDPOINTS: process.env.ENABLE_EVAL_ENDPOINTS === 'true',
  RUN_DISPATCH_WORKER: process.env.RUN_DISPATCH_WORKER === 'true',
};
