# Stage-by-Stage Manual Work

## Stage 1 – Project Planning & Setup

### Install (skip if already done)
- [ ] Node.js v20+: https://nodejs.org
- [ ] Git: https://git-scm.com
- [ ] Docker Desktop: https://www.docker.com/products/docker-desktop
- [ ] VS Code: https://code.visualstudio.com
- [ ] Postman: https://www.postman.com/downloads

### GitHub
- [ ] Go to https://github.com/new
- [ ] Name: `tomato-live` | Visibility: **Public** | No README init
- [ ] Copy the remote URL

### Terminal (in project folder)
```bash
git init
git remote add origin https://github.com/YOUR_USERNAME/tomato-live.git
```

### Verify
- [ ] `node -v` -> v20+
- [ ] `git -v` -> any version
- [ ] `docker -v` -> any version
- [ ] GitHub repo is public and accessible

---

## Stage 2 - Backend Foundation (Express + TypeScript) [CODE DONE]

### 1. Fix Docker (leftover from Stage 1)
- [ ] Close and reopen terminal (or restart PC) after Docker Desktop install
- [ ] Open Docker Desktop app and wait until whale icon is steady
- [ ] Run: `docker -v` (should print version)

### 2. Install backend deps (if needed)
Run in `C:\Users\HP\Downloads\Tomato Live\backend`:
```
npm install
```

### 3. Check `.env` exists
Confirm `backend/.env` exists with:
```
PORT=5000
NODE_ENV=development
JWT_SECRET=tomato_live_dev_secret_change_in_production
JWT_EXPIRES_IN=24h
WEBHOOK_SECRET=whsec_aiopen_r2_test
ENABLE_EVAL_ENDPOINTS=true
```

### 4. Run server
Run in `C:\Users\HP\Downloads\Tomato Live\backend`:
```
npm run dev
```
Expected:
```
Tomato Live API running on port 5000
```

### 5. Test (browser or Postman)
- [ ] `GET http://localhost:5000/api/health` -> `{"success":true,"message":"Tomato Live API is running","env":"development"}`
- [ ] `GET http://localhost:5000/api/unknown` -> JSON 404 with `ROUTE_NOT_FOUND`

### 6. Stop server
- [ ] Press `Ctrl + C`

### 7. Reply "done"
Reply **done** to commit Stage 2 docs and start Stage 3.

---

## Stage 3 - Database Design
> Instructions will be added when we reach this stage.

## Stage 4 - Auth & Authorization
> Instructions will be added when we reach this stage.

## Stage 5 - Order Management
> Instructions will be added when we reach this stage.

## Stage 6 - Payment Webhook
> Instructions will be added when we reach this stage.

## Stage 7 - Rider & GPS Locations
> Instructions will be added when we reach this stage.

## Stage 8 - Queue & Worker
> Instructions will be added when we reach this stage.

## Stage 9 - Dispatch Engine
> Instructions will be added when we reach this stage.

## Stage 10 - Concurrency & Capacity
> Instructions will be added when we reach this stage.

## Stage 11 - Live Tracking & ETA
> Instructions will be added when we reach this stage.

## Stage 12 - AI Support
> Instructions will be added when we reach this stage.

## Stage 13 - Eval Hooks & Simulator
> Instructions will be added when we reach this stage.

## Stage 14 - Testing & Docs
> Instructions will be added when we reach this stage.

## Stage 15 - Deployment & Submission
> Instructions will be added when we reach this stage.
