import { env } from '../config/env';

const parsed = new URL(env.REDIS_URL);

export const bullConnection = {
  host: parsed.hostname,
  port: Number(parsed.port || 6379),
  password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
  tls: parsed.protocol === 'rediss:' ? {} : undefined,
};
