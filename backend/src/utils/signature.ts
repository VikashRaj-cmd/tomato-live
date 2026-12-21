import crypto from 'crypto';
import { AppError } from '../middleware/error.middleware';

export const verifyWebhookSignature = (
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
  toleranceSeconds = 300,
): void => {
  if (!header) throw new AppError(400, 'INVALID_SIGNATURE', 'Missing X-Signature header');

  const parts = header.split(',').map((part) => part.trim());
  const timestampPart = parts.find((part) => part.startsWith('t='));
  const signatureParts = parts.filter((part) => part.startsWith('v1='));
  if (!timestampPart || signatureParts.length === 0) {
    throw new AppError(400, 'INVALID_SIGNATURE', 'Malformed X-Signature header');
  }

  const timestamp = Number(timestampPart.slice(2));
  if (!Number.isInteger(timestamp)) {
    throw new AppError(400, 'INVALID_SIGNATURE', 'Invalid signature timestamp');
  }

  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > toleranceSeconds) {
    throw new AppError(400, 'STALE_TIMESTAMP', 'Webhook timestamp outside tolerance');
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody.toString('utf8')}`)
    .digest('hex');

  const expectedBuffer = Buffer.from(expected, 'hex');
  const valid = signatureParts.some((part) => {
    const providedBuffer = Buffer.from(part.slice(3), 'hex');
    return (
      expectedBuffer.length === providedBuffer.length &&
      crypto.timingSafeEqual(expectedBuffer, providedBuffer)
    );
  });

  if (!valid) throw new AppError(400, 'INVALID_SIGNATURE', 'Webhook signature mismatch');
};
