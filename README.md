# Fuel Meter

Shared car expense tracker: track drivers, fuel fill-ups, trips, tolls, and payments. OTP-based registration, JWT auth, and optional email reports.

## Prerequisites

- Node.js 18+ and npm

## Install and run (local)

```bash
npm install
npm start
```

Server runs on `http://localhost:3000` (or the port set by `PORT`).

## Environment variables

Use a `.env` file in the project root for local config; **do not commit** `.env` (it is gitignored).

| Variable       | Required | Description |
|----------------|----------|-------------|
| `JWT_SECRET`   | Production | Secret for signing auth tokens. Default in code is for dev only. |
| `EMAIL_USER`   | Optional | Email account for OTP and notifications (e.g. Gmail). |
| `EMAIL_PASS`   | Optional | Password or app password for `EMAIL_USER`. |
| `PORT`         | Optional | Server port (default: 3000). |

SMTP can also be configured in the app (stored in the database). For Gmail, setting `EMAIL_USER` and `EMAIL_PASS` is enough.

## Docker

```bash
docker-compose up --build
```

Data is persisted in `./data` on the host (mounted into the container). The `data/` directory is gitignored.

## Data

The SQLite database and app config (e.g. SMTP) live in the `data/` directory. The directory is created on first run; it is not in the repo. Do not commit `data/` or any `.env` file.
