import { prisma } from '../../config/database';
import { redis } from '../../config/redis';
import { AppError } from '../../middleware/error.middleware';
import { publishRiderLocation } from '../tracking/tracking.service';

const GEO_KEY = 'riders:locations';
const HEARTBEAT_KEY = 'riders:heartbeat';
const ONLINE_WINDOW_MS = 60_000;

export interface NearbyRider {
  riderId: string;
  distanceKm: number;
  lat: number;
  lng: number;
  online: boolean;
  activeLoad: number;
  capacity: number;
  isActive: boolean;
}

const isFresh = (value: string | null | undefined): boolean =>
  !!value && Date.now() - Number(value) <= ONLINE_WINDOW_MS;

export const saveLocation = async (riderId: string, lat: number, lng: number) => {
  const rider = await prisma.rider.findUnique({ where: { id: riderId } });
  if (!rider) throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found');

  await redis.sendCommand(['GEOADD', GEO_KEY, lng.toString(), lat.toString(), riderId]);
  await redis.hSet(HEARTBEAT_KEY, riderId, Date.now().toString());
  await publishRiderLocation(riderId, { lat, lng });

  return {
    rider_id: riderId,
    lat,
    lng,
    recorded_at: new Date().toISOString(),
    online: true,
  };
};

export const isRiderOnline = async (riderId: string): Promise<boolean> =>
  isFresh(await redis.hGet(HEARTBEAT_KEY, riderId));

export const getRiderLocation = async (
  riderId: string,
): Promise<{ lat: number; lng: number } | null> => {
  const result = (await redis.sendCommand([
    'GEOPOS',
    GEO_KEY,
    riderId,
  ])) as unknown as Array<[string, string] | null>;
  const point = result[0];
  if (!point) return null;
  return { lng: Number(point[0]), lat: Number(point[1]) };
};

export const findNearbyRiders = async (
  lat: number,
  lng: number,
  radiusKm: number,
): Promise<NearbyRider[]> => {
  const result = (await redis.sendCommand([
    'GEOSEARCH',
    GEO_KEY,
    'FROMLONLAT',
    lng.toString(),
    lat.toString(),
    'BYRADIUS',
    radiusKm.toString(),
    'KM',
    'ASC',
    'WITHDIST',
    'WITHCOORD',
  ])) as unknown as Array<[string, string, [string, string]]>;

  const ids = result.map((entry) => entry[0]);
  if (ids.length === 0) return [];

  const [riders, heartbeats] = await Promise.all([
    prisma.rider.findMany({ where: { id: { in: ids } } }),
    redis.hmGet(HEARTBEAT_KEY, ids),
  ]);

  const riderMap = new Map(riders.map((rider) => [rider.id, rider]));
  const heartbeatMap = new Map(ids.map((id, index) => [id, heartbeats[index]]));

  return result.map(([riderId, distance, coord]) => {
    const rider = riderMap.get(riderId);
    return {
      riderId,
      distanceKm: Number(distance),
      lng: Number(coord[0]),
      lat: Number(coord[1]),
      online: isFresh(heartbeatMap.get(riderId) ?? null),
      activeLoad: rider?.activeLoad ?? 0,
      capacity: rider?.capacity ?? 0,
      isActive: rider?.isActive ?? false,
    };
  });
};
