# Tomato Live – Smart Food Delivery & Real-Time Rider Dispatch Platform

A scalable backend system for intelligent rider assignment, real-time GPS tracking, automated delivery dispatch, secure payments and AI-powered customer support.

## Live URL
> To be updated after deployment

## GitHub Repository
> https://github.com/YOUR_USERNAME/tomato-live

## Tech Stack
- **Backend:** Node.js + Express + TypeScript
- **Database:** PostgreSQL (Prisma ORM)
- **Cache / Queue:** Redis + BullMQ
- **Realtime:** Server-Sent Events (SSE)
- **Auth:** JWT + bcrypt
- **AI Support:** Google Gemini API
- **Docs:** Swagger / OpenAPI at `/docs`

## Features
| Feature | Status |
|---|---|
| M1 – Auth & Roles | 🔄 In Progress |
| M2 – Order State Machine | 🔄 In Progress |
| M3 – Rider Location (Redis GEO) | 🔄 In Progress |
| M4 – Async Dispatch Worker | 🔄 In Progress |
| M5 – Live Tracking (SSE) | 🔄 In Progress |
| M6 – Payment Webhook | 🔄 In Progress |
| M7 – AI Support | 🔄 In Progress |

## Setup

### Prerequisites
- Node.js v20+
- PostgreSQL
- Redis
- Docker (optional)

### Installation
```bash
git clone https://github.com/YOUR_USERNAME/tomato-live.git
cd tomato-live
npm install
cp .env.example .env
# Fill in your .env values
npm run db:migrate
npm run dev
```

### Environment Variables
See `.env.example` for all required variables.

### API Docs
Visit `http://localhost:5000/docs` after starting the server.

## Test Logins
> To be added after seeding

## AI Usage Log
- GitHub Copilot / Amazon Q: used for boilerplate scaffolding
- All business logic written and understood by the developer
