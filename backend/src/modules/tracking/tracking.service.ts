import { createClient } from 'redis';
import { env } from '../../config/env';
import { prisma } from '../../config/database';
import { redis as redisPublisher } from '../../config/redis';
import { estimateEtaMinutes, haversineKm, Point } from './eta';

const GEO_KEY = 'riders:locations';
const CHANNEL_PREFIX = 'order:track:';

export interface TrackingEvent {
  event: 'location' | 'status' | 'snapshot';
  data: Record<string, unknown>;
}

type Listener = (payload: TrackingEvent) => void;

const listeners = new Map<string, Set<Listener>>();
let subscriber: ReturnType<typeof createClient> | null = null;

const ensureSubscriber = async (): Promise<void> => {
  if (subscriber?.isOpen) return;

  subscriber = createClient({ url: env.REDIS_URL });
  subscriber.on('error', (error) => console.error('[tracking-subscriber] error:', error));
  await subscriber.connect();
  await subscriber.pSubscribe(`${CHANNEL_PREFIX}*`, (message, channel) => {
    const orderId = channel.slice(CHANNEL_PREFIX.length);
    const handlers = listeners.get(orderId);
    if (!handlers) return;
    try {
      const payload = JSON.parse(message) as TrackingEvent;
      handlers.forEach((handler) => handler(payload));
    } catch (error) {
      console.error('[tracking-subscriber] bad payload:', error);
    }
  });
};

export const closeTrackingSubscriber = async (): Promise<void> => {
  if (!subscriber) return;
  await subscriber.pUnsubscribe();
  await subscriber.quit();
  subscriber = null;
  listeners.clear();
};

export const publishTrackingEvent = async (orderId: string, payload: TrackingEvent): Promise<void> => {
  await redisPublisher.publish(`${CHANNEL_PREFIX}${orderId}`, JSON.stringify(payload));
};

export const subscribeToOrder = async (orderId: string, handler: Listener): Promise<() => void> => {
  await ensureSubscriber();
  const set = listeners.get(orderId) ?? new Set<Listener>();
  set.add(handler);
  listeners.set(orderId, set);

  return () => {
    set.delete(handler);
    if (set.size === 0) listeners.delete(orderId);
  };
};

export const getRiderPoint = async (riderId: string): Promise<Point | null> => {
  const result = (await redisPublisher.sendCommand([
    'GEOPOS',
    GEO_KEY,
    riderId,
  ])) as unknown as Array<[string, string] | null>;
  const point = result[0];
  if (!point) return null;
  return { lng: Number(point[0]), lat: Number(point[1]) };
};

export const buildTrackingSnapshot = async (orderId: string): Promise<Record<string, unknown> | null> => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { restaurant: true },
  });
  if (!order) return null;

  const destination: Point = { lat: order.restaurant.lat, lng: order.restaurant.lng };
  const location = order.assignedRiderId ? await getRiderPoint(order.assignedRiderId) : null;
  const distanceKm = location ? haversineKm(location, destination) : null;
  const etaMinutes = location ? estimateEtaMinutes(location, destination) : null;

  return {
    orderId: order.id,
    status: order.status,
    assignedRiderId: order.assignedRiderId,
    riderLocation: location,
    restaurant: destination,
    distanceKm,
    etaMinutes,
    updatedAt: new Date().toISOString(),
  };
};

export const publishOrderStatus = async (orderId: string, status: string): Promise<void> => {
  const snapshot = await buildTrackingSnapshot(orderId);
  if (!snapshot) return;
  await publishTrackingEvent(orderId, { event: 'status', data: { status, ...snapshot } });
};

export const publishRiderLocation = async (riderId: string, location: Point): Promise<void> => {
  const orders = await prisma.order.findMany({
    where: {
      assignedRiderId: riderId,
      status: { in: ['READY', 'PICKED_UP'] },
    },
    include: { restaurant: true },
  });

  await Promise.all(
    orders.map(async (order) => {
      const destination: Point = { lat: order.restaurant.lat, lng: order.restaurant.lng };
      await publishTrackingEvent(order.id, {
        event: 'location',
        data: {
          lat: location.lat,
          lng: location.lng,
          distanceKm: haversineKm(location, destination),
          etaMinutes: estimateEtaMinutes(location, destination),
          status: order.status,
          recordedAt: new Date().toISOString(),
        },
      });
    }),
  );
};
