# Architecture – Tomato Live

## System Overview

```
Clients (Customer / Restaurant / Rider / Admin)
        │
        ▼
Express.js API Gateway
(JWT Auth · Validation · Consistent Error Envelope · OpenAPI /docs)
        │
   ┌────┴─────────────────────────────────┐
   │                                      │
Order Module          Rider Module        Payment Module
Order lifecycle       GPS locations       Webhook verify
State machine         Redis GEO           Idempotency
Idempotency           Offline detect
   │                                      │
   └────────────┬─────────────────────────┘
                │
         BullMQ Queue (Redis)
                │
         Dispatch Worker (background)
         Find nearest rider → Offer → Assign
                │
         PostgreSQL (permanent store)
                │
         SSE Gateway → Customer live tracking
```

## Data Model (summary)

- **users** – auth, role (customer/restaurant/rider/admin)
- **restaurants** – restaurant profile
- **riders** – capacity, active_load, last_seen_at
- **orders** – status, total, assigned_rider_id
- **order_items** – line items
- **payments** – payment record per order
- **payment_events** – webhook event dedup
- **rider_offers** – dispatch offers with expiry
- **assignments** – confirmed rider-order assignments
- **order_events** – full status history
- **idempotency_keys** – duplicate request prevention

## Order State Machine

```
PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED
  └──────────────────────────────────────────────→ CANCELLED (rules apply)
```

## Dispatch Algorithm

1. Restaurant marks order READY
2. API enqueues dispatch job (BullMQ) — never blocks HTTP
3. Worker finds riders via Redis GEOSEARCH (nearest first)
4. Filters: online (last_seen < 60s), capacity available, not already offered
5. Creates offer with 30s expiry in PostgreSQL
6. Rider polls GET /api/riders/:id/offers
7. Rider accepts → PostgreSQL transaction with SELECT FOR UPDATE
8. Unique constraint on active assignment prevents double-assign
9. On timeout → next eligible rider

## Concurrency Safety

- `SELECT ... FOR UPDATE` on order row before assignment
- Unique constraint: one active assignment per order
- Rider capacity checked and incremented atomically in same transaction
- Redis lock as first-line guard before DB transaction
- Prisma interactive transactions configured with 20s maxWait/timeout and pool limit 20 to avoid P2028 under concurrent load
- Accepting an expired offer returns 409 `OFFER_EXPIRED`; the worker has already moved the order to the next eligible rider

## Location Writes Scale

- Redis GEOADD on every ping (O(log N))
- GEOSEARCH for nearest riders (O(N+log N))
- PostgreSQL only updated on status changes, not every ping
- Offline detection: Redis heartbeat (`riders:heartbeat`) entry older than 60s is treated as offline

## Payment Webhook

- Raw body preserved for HMAC-SHA256 verification
- Timestamp checked within ±5 minute window
- Event ID stored in payment_events (unique constraint)
- Order only moves to ACCEPTED after verified payment

## Live Tracking (SSE)

- Customer connects to GET /api/orders/:id/track
- On each rider location ping → SSE pushes lat/lng + ETA
- ETA = haversine distance / avg speed (20 km/h)
- On order status change → SSE pushes status event

## Trade-offs

| Decision | Reason |
|---|---|
| PostgreSQL over MongoDB | ACID transactions needed for dispatch safety |
| Redis GEO over PostGIS | Faster writes for high-frequency GPS pings |
| SSE over WebSocket | Simpler for server-push only tracking |
| BullMQ over raw Redis pub/sub | Retry, delay, and job lifecycle management |
| Monolith over microservices | Single deployable, easier to reason about under time constraint |
| Embedded worker on free tier | Render has no free background worker; `RUN_DISPATCH_WORKER=true` runs the BullMQ consumer inside the web process, with READY-order recovery on boot |

## Deployment

- `backend/Dockerfile` builds a multi-stage Node 20 image; `render.yaml` provisions a Free Web Service, Free Postgres and Free Key Value (Redis).
- Container start runs `prisma migrate deploy`, `npm run db:seed`, then `npm start`; `server.ts` re-enqueues `READY` orders after startup so Redis restarts do not strand dispatches.
- Keepalive ping to `/api/health` every 10 minutes avoids the 15-minute Free Web Service spin-down; upgrade Free Postgres before its 30-day expiry to keep the live link up until 31 Jan.
