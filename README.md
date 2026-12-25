# Sinzo Campaign Assistant

A small system that **prepares, organises and tracks** WhatsApp campaigns for
Sinzo. By default a human sends every message by hand in the official WhatsApp
Business App and this server never connects to WhatsApp. Campaigns can opt in to
auto-send from an account linked by QR code instead, which is unofficial
automation with a real ban risk — see [docs/WHATSAPP-POLICY.md](docs/WHATSAPP-POLICY.md)
before using it.

## What it does

- **Customers** — CSV/Excel import with preview, validation and duplicate
  detection; E.164 numbers with Bangladesh as the default; tags, customer type,
  notes; a consent record with history; an opt-out list that outlives deleted
  customers; search, filter, edit, export, delete.
- **Products** — upload the CSV from the Sinzo admin panel whenever products
  change; scheduled feed checking as an option; staleness warnings and a
  WhatsApp catalog sheet in Meta's format.
- **Segments** — rules over tags, consent, purchase date and phone state, with
  a live count; exports as vCard, Google Contacts CSV, plain numbers or a
  broadcast worksheet in batches.
- **Composer** — template library, `{name}` `{product_name}` `{price}`
  `{product_link}` variables, product picker, character counter, problem
  warnings, and a live preview for three people from the segment.
- **Campaigns** — three modes (one-by-one with per-person text, broadcast
  lists of up to 256, or auto-send from a linked WhatsApp account); a send desk
  that copies one message at a time and holds it against double-sending; a task
  list with manual statuses, bulk and paste-by-number updates; pause, resume,
  finish, cancel, duplicate; follow-up reminders and an overdue view; a
  per-campaign report and CSV export; an activity log of who changed what.
- **Auto-send** — opt-in per campaign. Scan a QR on the WhatsApp page to link an
  account, and campaigns set to auto-send go out from it one message at a time
  (45 seconds apart, 150 a day by default), only to people with a recorded yes.
  Sent, delivered and failed come back from the account; replies and orders stay
  human-entered. See [docs/WHATSAPP-POLICY.md](docs/WHATSAPP-POLICY.md) for the
  ban risk this accepts.
- **Logbook** — a hand-written record of conversations, linked to the customer
  and the campaign; opt-out requests go straight to the suppression list.
- **People and security** — sign-in with Admin / Manager / Staff roles, audit
  log, upload limits, CSRF protection via origin checks, encrypted stored
  secrets, retention settings.

## Quick start (Docker)

```bash
cp .env.example .env    # set POSTGRES_PASSWORD and APP_SECRET
docker compose up -d --build
docker compose exec web npm run admin:create -- --email you@example.com --name "You"
```

Open http://localhost:3000 and sign in with the temporary password it prints.
Full instructions: [docs/SETUP.md](docs/SETUP.md). VPS deployment:
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Day-to-day running:
[docs/OPERATIONS.md](docs/OPERATIONS.md).

## Development

```bash
npm ci
npx prisma migrate deploy
npm run dev            # web on :3000
npm run worker         # background jobs, second terminal
npm run typecheck && npm run lint && npm run test
npm run db:seed:demo   # optional demo data, empty database only
```

Tests need `TEST_DATABASE_URL` pointing at a database whose name contains
"test" — the setup refuses anything else.

## Layout

```
src/lib        pure functions (parsing, rules, checks) — no database
src/server     everything that touches the database or Redis
src/app        pages and server actions
src/components interface components
src/worker     the background worker (bundled to dist/worker.mjs)
scripts        create-admin, seed-demo, build-worker
prisma         schema and migrations (hand-written checks and triggers included)
docs           setup, deployment, operations, WhatsApp policy, status
```

## A simpler stack, if you ever want one

Everything runs as agreed: Next.js, PostgreSQL, Redis with BullMQ, Tailwind,
Docker Compose. One honest simplification exists — BullMQ also has a
PostgreSQL backend, which would remove Redis and one container entirely (the
worker would need a small change). Redis was kept because it was part of the
agreed stack and is trivial to run next to the database.

## Status

[docs/STATUS.md](docs/STATUS.md) lists what is finished, what is missing and
what was deliberately left out.
