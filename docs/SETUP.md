# Setup

The app is a Next.js server, a background worker, PostgreSQL and Redis. The
easiest path is Docker Compose; a manual path exists for development.

## 1. Get the app running

```bash
cp .env.example .env
# edit .env — at least DATABASE_URL, REDIS_URL and APP_SECRET
docker compose up -d --build
```

The web service runs `prisma migrate deploy` on start, so the database is ready
when the container is. The worker starts alongside it.

Without Docker: Node 24+, PostgreSQL, Redis, then

```bash
npm ci
npx prisma migrate deploy
npm run dev          # http://localhost:3000
npm run worker       # in a second terminal
```

## 2. Create the first admin

```bash
npm run admin:create -- --email you@example.com --name "Your Name"
```

It prints a **temporary password** (or resets an existing account and gives it
admin rights). Sign in with it; the app then makes you choose your own password
of at least 12 characters. Every later account is created the same way, from
the command line, by an admin.

## 3. First hour in the app

1. **Customers → Import a list** — upload the CSV. Check the column mapping,
   decide what "no consent" means for that file, preview, import. Nothing is
   saved until the last click.
2. **Products → Import CSV** — the export from the Sinzo admin panel. Upload it
   again whenever products change.
3. **Segments** — a starter segment ("Everyone who agreed") already exists.
4. **Messages** — five starter templates and four quick replies are there; the
   delivery facts in them come from sinzooffcial.com and should be confirmed.
5. **Campaigns → New campaign** — write, preview for three people, save, Start.

### Optional: demo data

```bash
npm run db:seed:demo -- --password 'a-password-you-choose'
```

Fills an **empty** database with made-up customers (numbers starting 011,
which no operator uses), products and campaigns, and flags the app to say so on
every page. It refuses to run twice.

## Checks

```bash
npm run typecheck    # tsc
npm run lint         # eslint
npm run test         # needs TEST_DATABASE_URL pointing at a *test* database
```
