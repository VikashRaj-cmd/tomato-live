# Tomato Live – Order Dispatch & Live Tracking Backend

A backend for high-volume food delivery dispatch: nearest-rider assignment, safe concurrency, live GPS tracking with ETA, signed payment webhooks and grounded AI support. A frontend is optional; the API is what is tested.

## Live URL
> Pending deployment (will be added after going live).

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
