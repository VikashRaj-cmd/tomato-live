import { OfferStatus, OrderStatus, Prisma } from '@prisma/client';
import { prisma, TX_OPTIONS } from '../../config/database';
import { redis } from '../../config/redis';
import { AppError } from '../../middleware/error.middleware';
import { findNearbyRiders } from '../riders/rider.service';
import { enqueueDispatch } from '../../queue/dispatch.queue';
import { publishOrderStatus } from '../tracking/tracking.service';

const OFFER_TTL_MS = 30_000;
const SEARCH_RADIUS_KM = 5;
const RETRY_DELAY_MS = 5_000;
const LOCK_TTL_MS = 10_000;

const lockKey = (orderId: string) => `dispatch:lock:${orderId}`;

const withOrderLock = async <T>(orderId: string, fn: () => Promise<T>): Promise<T | null> => {
  const key = lockKey(orderId);
  const acquired = await redis.set(key, '1', { NX: true, PX: LOCK_TTL_MS });
  if (acquired !== 'OK') return null;
  try {
    return await fn();
  } finally {
    const current = await redis.get(key);
    if (current === '1') await redis.del(key);
  }
};

export const expireOffers = async (orderId: string): Promise<void> => {
  await prisma.riderOffer.updateMany({
    where: { orderId, status: OfferStatus.PENDING, expiresAt: { lte: new Date() } },
    data: { status: OfferStatus.EXPIRED },
  });
};

export const dispatchOrder = async (orderId: string) => {
  return withOrderLock(orderId, async () => {
    await expireOffers(orderId);

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { restaurant: true, assignment: true },
    });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    if (order.status !== OrderStatus.READY || order.assignedRiderId || order.assignment) {
      return { orderId, dispatched: false, reason: 'ORDER_NOT_DISPATCHABLE' as const };
    }

    const activeOffer = await prisma.riderOffer.findFirst({
      where: { orderId, status: OfferStatus.PENDING, expiresAt: { gt: new Date() } },
    });
    if (activeOffer) {
      return { orderId, dispatched: false, reason: 'ACTIVE_OFFER_EXISTS' as const, offerId: activeOffer.id };
    }

    const offered = await prisma.riderOffer.findMany({
      where: { orderId, status: { in: [OfferStatus.PENDING, OfferStatus.ACCEPTED, OfferStatus.REJECTED] } },
      select: { riderId: true },
    });
    const offeredIds = new Set(offered.map((o) => o.riderId));

    const nearby = await findNearbyRiders(order.restaurant.lat, order.restaurant.lng, SEARCH_RADIUS_KM);
    const candidate = nearby.find(
      (r) => r.online && r.isActive && r.activeLoad < r.capacity && !offeredIds.has(r.riderId),
    );

    if (!candidate) {
      await enqueueDispatch(orderId, { delay: RETRY_DELAY_MS });
      return { orderId, dispatched: false, reason: 'NO_RIDER_AVAILABLE' as const };
    }

    const expiresAt = new Date(Date.now() + OFFER_TTL_MS);
    const offer = await prisma.riderOffer.create({
      data: { orderId, riderId: candidate.riderId, status: OfferStatus.PENDING, expiresAt },
    });

    await enqueueDispatch(orderId, { delay: OFFER_TTL_MS + 1000 });
    return {
      orderId,
      dispatched: true,
      offerId: offer.id,
      riderId: candidate.riderId,
      expiresAt: expiresAt.toISOString(),
    };
  });
};

export const getOffersForRider = async (riderId: string, actorUserId: string, actorRole: string) => {
  const rider = await prisma.rider.findUnique({ where: { id: riderId } });
  if (!rider) throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found');
  if (rider.userId !== actorUserId && actorRole !== 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Cannot view another rider offers');
  }

  await prisma.riderOffer.updateMany({
    where: { riderId, status: OfferStatus.PENDING, expiresAt: { lte: new Date() } },
    data: { status: OfferStatus.EXPIRED },
  });

  const offers = await prisma.riderOffer.findMany({
    where: { riderId, status: OfferStatus.PENDING, expiresAt: { gt: new Date() } },
    include: { order: { include: { restaurant: true, items: true } } },
    orderBy: { createdAt: 'desc' },
  });

  return offers.map((offer) => ({
    id: offer.id,
    orderId: offer.orderId,
    status: offer.status,
    expiresAt: offer.expiresAt,
    createdAt: offer.createdAt,
    order: {
      id: offer.order.id,
      status: offer.order.status,
      total: offer.order.total,
      restaurant: {
        id: offer.order.restaurant.id,
        name: offer.order.restaurant.name,
        lat: offer.order.restaurant.lat,
        lng: offer.order.restaurant.lng,
      },
      items: offer.order.items.map((i) => ({ name: i.name, quantity: i.quantity, unitPrice: i.unitPrice })),
    },
  }));
};

export const acceptOffer = async (riderId: string, offerId: string, actorUserId: string, actorRole: string) => {
  const rider = await prisma.rider.findUnique({ where: { id: riderId } });
  if (!rider) throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found');
  if (rider.userId !== actorUserId && actorRole !== 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Cannot accept offers for another rider');
  }

  const accepted = await prisma.$transaction(async (tx) => {
    const offerRows = await tx.$queryRaw<Array<{ id: string; orderId: string; riderId: string; status: OfferStatus; expiresAt: Date }>>(
      Prisma.sql`SELECT id, "orderId", "riderId", status, "expiresAt" FROM "rider_offers" WHERE id = ${offerId} FOR UPDATE`,
    );
    const offer = offerRows[0];
    if (!offer || offer.riderId !== riderId) throw new AppError(404, 'OFFER_NOT_FOUND', 'Offer not found');
    if (offer.status !== OfferStatus.PENDING) throw new AppError(409, 'OFFER_NOT_PENDING', 'Offer is no longer pending');
    if (new Date(offer.expiresAt).getTime() <= Date.now()) {
      await tx.riderOffer.update({ where: { id: offerId }, data: { status: OfferStatus.EXPIRED } });
      throw new AppError(409, 'OFFER_EXPIRED', 'Offer has expired');
    }

    const orderRows = await tx.$queryRaw<Array<{ id: string; status: OrderStatus; assignedRiderId: string | null }>>(
      Prisma.sql`SELECT id, status, "assignedRiderId" FROM "orders" WHERE id = ${offer.orderId} FOR UPDATE`,
    );
    const order = orderRows[0];
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    if (order.status !== OrderStatus.READY || order.assignedRiderId) {
      throw new AppError(409, 'ORDER_NOT_ASSIGNABLE', 'Order is no longer assignable');
    }

    const riderRows = await tx.$queryRaw<Array<{ id: string; activeLoad: number; capacity: number; isActive: boolean }>>(
      Prisma.sql`SELECT id, "activeLoad", capacity, "isActive" FROM "riders" WHERE id = ${riderId} FOR UPDATE`,
    );
    const lockedRider = riderRows[0];
    if (!lockedRider || !lockedRider.isActive) throw new AppError(409, 'RIDER_NOT_AVAILABLE', 'Rider is not available');
    if (lockedRider.activeLoad >= lockedRider.capacity) {
      throw new AppError(409, 'RIDER_AT_CAPACITY', 'Rider is at capacity');
    }

    await tx.riderOffer.update({ where: { id: offerId }, data: { status: OfferStatus.ACCEPTED } });
    await tx.riderOffer.updateMany({
      where: { orderId: offer.orderId, id: { not: offerId }, status: OfferStatus.PENDING },
      data: { status: OfferStatus.EXPIRED },
    });

    const assignment = await tx.assignment.create({
      data: { orderId: offer.orderId, riderId },
    });

    await tx.rider.update({
      where: { id: riderId },
      data: { activeLoad: { increment: 1 } },
    });

    const updatedOrder = await tx.order.update({
      where: { id: offer.orderId },
      data: { assignedRiderId: riderId },
    });

    return { assignment, order: updatedOrder };
  }, TX_OPTIONS);

  await publishOrderStatus(accepted.order.id, accepted.order.status);

  return {
    offerId,
    orderId: accepted.order.id,
    riderId,
    assignmentId: accepted.assignment.id,
    orderStatus: accepted.order.status,
  };
};
