# Tomato Live – Order Dispatch & Live Tracking Backend

A backend for high-volume food delivery dispatch: nearest-rider assignment, safe concurrency, live GPS tracking with ETA, signed payment webhooks and grounded AI support. A frontend is optional; the API is what is tested.

## Live URL
https://tomato-live-pd5x.onrender.com

- Health: https://tomato-live-pd5x.onrender.com/api/health
- Docs (Swagger): https://tomato-live-pd5x.onrender.com/docs

## GitHub Repository
https://github.com/VikashRaj-cmd/tomato-live

## Tech Stack
- **Runtime:** Node.js + Express + TypeScript
- **Database:** PostgreSQL (Prisma ORM)
- **Cache / Queue / Location:** Redis (GEO + heartbeat) + BullMQ
- **Realtime:** Server-Sent Events (SSE) at `GET /api/orders/:id/track`
- **Auth:** JWT + bcrypt
- **AI Support:** Google Gemini tool calling with deterministic grounded fallback
- **Docs:** OpenAPI 3.0.3 + Swagger UI at `/docs` and raw spec at `/docs/openapi.json`

## Feature Status
| Requirement | Status |
|---|---|
| M1 – Auth & Roles (customer, restaurant, rider, admin; JWT; validation; consistent errors) | Implemented |
| M2 – Order State Machine & Idempotent Creation | Implemented |
| M3 – Rider Locations (Redis GEO, 60s offline detection) | Implemented |
| M4 – Async Dispatch Worker (BullMQ, nearest radius, 30s offer TTL, concurrency-safe) | Implemented |
| M5 – Live Tracking (SSE, location + status + Haversine ETA) | Implemented |
| M6 – Signed Payment Webhook (HMAC-SHA256, replay protection, payment gate) | Implemented |
| M7 – AI Support (`get_order_details`, `get_rider_location`, `calculate_order_delay`; delay classification) | Implemented |
| G1 – Integration Tests for Dispatch Races (`npm test`) | Implemented |
| G2 – Simulator (`scripts/simulator.mjs`: 100 riders, 300 orders) | Implemented |
| Batch route bonus (2 orders to one rider) / Surge-aware / Rate limiting | Not implemented |

## Setup

### Prerequisites
- Node.js v20+
- Docker (PostgreSQL + Redis)
- Git

### Install & Run
```bash
git clone https://github.com/VikashRaj-cmd/tomato-live.git
cd tomato-live
docker compose up -d

cd backend
npm install
cp .env.example .env     # Windows PowerShell: copy .env.example .env
# set DATABASE_URL, REDIS_URL, JWT_SECRET, WEBHOOK_SECRET=whsec_aiopen_r2_test,
# ENABLE_EVAL_ENDPOINTS=true; GEMINI_API_KEY is optional
npx prisma generate
npx prisma migrate deploy
npm run db:seed

npm run dev              # Terminal A: API on http://localhost:5000
npm run worker:dev       # Terminal B: async dispatch worker
```

### Useful Commands
```bash
npx tsc --noEmit         # typecheck
npm run build            # compile to dist/
npm test                 # 5 automated integration tests
npm run db:seed          # seed demo logins and demo restaurant/rider
```

### Environment Variables
See `backend/.env.example`. Never commit a real `.env`.
- `WEBHOOK_SECRET=whsec_aiopen_r2_test` (required by evaluator tests)
- `ENABLE_EVAL_ENDPOINTS=true` (enables `POST /api/eval/actors` and `GET /api/eval/stats`)
- `GEMINI_API_KEY` optional; without it (or on API failure) AI support uses a deterministic grounded fallback.

## Deployment (Render Free Tier)

`render.yaml` is a Render Blueprint that provisions one Free Web Service (`tomato-live`), one Free Postgres (`tomato-live-db`) and one Free Key Value / Redis (`tomato-live-redis`). The web container runs `prisma migrate deploy`, seeds demo logins, starts the API and starts the BullMQ dispatch worker in the same process (`RUN_DISPATCH_WORKER=true`), because Render has no free background worker. On startup, any `READY` orders left in PostgreSQL are re-enqueued so a Redis restart does not strand them.

1. Push this repo to GitHub, then in Render Dashboard choose **New → Blueprint** and connect `VikashRaj-cmd/tomato-live`.
2. Apply the Blueprint and wait for the build to finish.
3. Verify `https://<your-service>.onrender.com/api/health` and `https://<your-service>.onrender.com/docs`.
4. Add an external keepalive ping to `/api/health` every 10 minutes (e.g. UptimeRobot) so the Free Web Service does not spin down after 15 idle minutes (~1 min wake time otherwise).
5. Free Postgres expires 30 days after creation: if created before ~2 Jan, upgrade only the database to a paid plan (Basic) or recreate it closer to 1 Jan so the live link stays up until 31 Jan. Free Key Value is in-memory and loses state on restart; rider heartbeats recover on the next GPS ping and `READY` orders are re-enqueued on boot.
6. Optional: add `GEMINI_API_KEY` in the Render service environment for real Gemini tool calling (`GEMINI_MODEL=gemini-2.5-flash` is set by the Blueprint); without it the grounded fallback answers from real DB/Redis data.

## Test Logins
Seeded by `npm run db:seed`:

| Role | Email | Password |
|---|---|---|
| ADMIN | `admin@tomato.local` | `admin123` |
| CUSTOMER | `customer@tomato.local` | `customer123` |
| RESTAURANT | `restaurant@tomato.local` | `restaurant123` |
| RIDER | `rider@tomato.local` | `rider123` |

Demo coordinates: `22.3072, 73.1812`. Demo restaurant ID: `cmxxllver00045lqvo576a3zh`; demo rider ID: `cmxxllvkq00075lqvgtiy4zhf` (IDs may differ on a fresh seeded DB; query with `psql` if needed).

## API Contract
- `POST /api/orders` with `Idempotency-Key` header → `201` `{success:true,data:{id,status,total,...}}`
- `POST /api/orders/:id/status`, `GET /api/orders/:id`
- `POST /api/riders/:id/location`, `GET /api/riders/:id/offers` (`{offers:[{offer_id,order_id}]}`), `POST /api/riders/:id/offers/:offerId/accept`
- `GET /api/orders/:id/track` → SSE stream (`snapshot`, `location`, `status`, `heartbeat` events with ETA)
- `POST /api/payments/webhook` with `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`
- `POST /api/support/ask` (tools: `get_order_details`, `get_rider_location`, `calculate_order_delay`), `GET /api/support/delays` (admin)
- `POST /api/eval/actors`, `GET /api/eval/stats` (when `ENABLE_EVAL_ENDPOINTS=true`)
- `GET /docs` (Swagger UI), `GET /docs/openapi.json`, `GET /api/health`

All API errors use `{success:false,error:{code,message,details?}}`.

## AI Usage Log
- Used the opencode AI coding assistant for scaffolding, iterative implementation and test harness setup.
- All business logic, concurrency controls, security checks and documentation were reviewed and understood by the developer before shipping.
