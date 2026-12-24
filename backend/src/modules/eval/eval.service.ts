import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { OfferStatus, Prisma, Role } from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/database';
import { redis } from '../../config/redis';
import { AppError } from '../../middleware/error.middleware';
import { signToken } from '../../utils/jwt';

export interface ActorsInput {
  riders: number;
  restaurants: number;
  customers: number;
  near: { lat: number; lng: number };
  rider_capacity?: number;
}

const MAX_ACTORS = 500;

const jitter = (radiusDeg: number): number => (Math.random() * 2 - 1) * radiusDeg;

export const createActors = async (input: ActorsInput) => {
  const { riders, restaurants, customers, near } = input;
  const capacity = input.rider_capacity ?? 2;

  if (riders > MAX_ACTORS || restaurants > MAX_ACTORS || customers > MAX_ACTORS) {
    throw new AppError(400, 'TOO_MANY_ACTORS', `Maximum ${MAX_ACTORS} actors per role`);
  }

  const run = `${Date.now()}_${randomBytes(4).toString('hex')}`;
  const passwordHash = await bcrypt.hash('eval123', 10);
  const now = new Date();
  const heartbeat = Date.now().toString();

  const riderDefs = Array.from({ length: riders }, (_, i) => {
    const id = `ev_${run}_r${i}`;
    const email = `${id}@tomato.eval`;
    return {
      id,
      email,
      lat: near.lat + jitter(0.014),
      lng: near.lng + jitter(0.014),
      capacity,
      token: signToken({ userId: id, role: Role.RIDER, email }),
    };
  });

  const restaurantDefs = Array.from({ length: restaurants }, (_, i) => {
    const id = `ev_${run}_res${i}`;
    const email = `${id}@tomato.eval`;
    return {
      id,
      email,
      lat: near.lat + jitter(0.01),
      lng: near.lng + jitter(0.01),
      token: signToken({ userId: id, role: Role.RESTAURANT, email }),
    };
  });

  const customerDefs = Array.from({ length: customers }, (_, i) => {
    const id = `ev_${run}_c${i}`;
    const email = `${id}@tomato.eval`;
    return {
      id,
      email,
      token: signToken({ userId: id, role: Role.CUSTOMER, email }),
    };
  });

  await prisma.$transaction(async (tx) => {
    if (riderDefs.length) {
      await tx.user.createMany({
        data: riderDefs.map((r) => ({
          id: r.id,
          name: `Eval Rider ${r.id}`,
          email: r.email,
          passwordHash,
          role: Role.RIDER,
          createdAt: now,
          updatedAt: now,
        })),
      });
      await tx.rider.createMany({
        data: riderDefs.map((r) => ({
          id: r.id,
          userId: r.id,
          capacity: r.capacity,
          activeLoad: 0,
          isActive: true,
        })),
      });
    }

    if (restaurantDefs.length) {
      await tx.user.createMany({
        data: restaurantDefs.map((r) => ({
          id: r.id,
          name: `Eval Restaurant ${r.id}`,
          email: r.email,
          passwordHash,
          role: Role.RESTAURANT,
          createdAt: now,
          updatedAt: now,
        })),
      });
      await tx.restaurant.createMany({
        data: restaurantDefs.map((r) => ({
          id: r.id,
          userId: r.id,
          name: `Eval Restaurant ${r.id}`,
          lat: r.lat,
          lng: r.lng,
        })),
      });
    }

    if (customerDefs.length) {
      await tx.user.createMany({
        data: customerDefs.map((c) => ({
          id: c.id,
          name: `Eval Customer ${c.id}`,
          email: c.email,
          passwordHash,
          role: Role.CUSTOMER,
          createdAt: now,
          updatedAt: now,
        })),
      });
    }
  }, TX_OPTIONS);

  if (riderDefs.length) {
    await Promise.all(
      riderDefs.flatMap((r) => [
        redis.sendCommand(['GEOADD', 'riders:locations', r.lng.toString(), r.lat.toString(), r.id]),
        redis.hSet('riders:heartbeat', r.id, heartbeat),
      ]),
    );
  }

  return {
    riders: riderDefs.map((r) => ({ id: r.id, token: r.token, capacity: r.capacity })),
    restaurants: restaurantDefs.map((r) => ({ id: r.id, token: r.token })),
    customers: customerDefs.map((c) => ({ id: c.id, token: c.token })),
  };
};

export const getEvalStats = async () => {
  const [totalOrders, assignedOrders, offerCounts, duplicates, overCapacity, heartbeats] =
    await Promise.all([
      prisma.order.count(),
      prisma.assignment.count(),
      prisma.riderOffer.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.$queryRaw<Array<{ orderId: string; count: number }>>(
        Prisma.sql`SELECT "orderId", COUNT(*)::int AS count FROM "assignments" GROUP BY "orderId" HAVING COUNT(*) > 1`,
      ),
      prisma.$queryRaw<Array<{ id: string; activeLoad: number; capacity: number }>>(
        Prisma.sql`SELECT id, "activeLoad", capacity FROM "riders" WHERE "activeLoad" > capacity`,
      ),
      redis.hGetAll('riders:heartbeat'),
    ]);

  const offers: Record<string, number> = {
    PENDING: 0,
    ACCEPTED: 0,
    EXPIRED: 0,
    REJECTED: 0,
  };
  for (const row of offerCounts) offers[row.status as OfferStatus] = row._count._all;

  const cutoff = Date.now() - 60_000;
  const onlineRiders = Object.values(heartbeats).filter(
    (value) => Number(value) > cutoff,
  ).length;

  return {
    total_orders: totalOrders,
    assigned_orders: assignedOrders,
    duplicate_assignments: duplicates.length,
    capacity_violations: overCapacity.length,
    offers,
    online_riders: onlineRiders,
  };
};
