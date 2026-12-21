import app from './app';
import { env } from './config/env';
import { connectRedis } from './config/redis';

connectRedis()
  .then(() => {
    app.listen(env.PORT, () => {
      console.log(`🚀 Tomato Live API running on port ${env.PORT} [${env.NODE_ENV}]`);
    });
  })
  .catch((error) => {
    console.error('Failed to connect to Redis:', error);
    process.exit(1);
  });
