# Deployment

## The machine

- A VPS with Docker and Docker Compose.
- **2 GB of RAM** (the image build needs about 1.5 GB; if the VPS has less,
  build elsewhere and push the image, or add a 2 GB swap file first).
- ~10 GB disk for the image, database and backups.
- A domain with DNS pointing at the VPS, if you want TLS.

## Steps

```bash
git clone <your repository> /srv/sinzo && cd /srv/sinzo
cp .env.example .env
#   POSTGRES_PASSWORD=…            (new .env entry, used by compose)
#   APP_SECRET=<openssl rand -base64 48>
#   DATABASE_URL / REDIS_URL are set by compose; leave the example values
docker compose up -d --build       # first run builds the image (~5–10 min)
docker compose --profile proxy up -d   # with Caddy, once DNS points here
```

- **Migrations** run automatically: the web command starts with
  `prisma migrate deploy`. To run them by hand:
  `docker compose exec web npx prisma migrate deploy`.
- **Admin:** `docker compose exec web npm run admin:create -- --email … --name …`
- **TLS:** edit `Caddyfile`, replace `:80` with your domain, restart caddy.
  Caddy obtains and renews the certificate itself.
- **EMBED_ORIGINS** stays empty in production. It exists so a site you trust can
  frame the app; an empty value frames nothing.
- **EXTRA_ALLOWED_ORIGINS** is read at build time by `next.config.ts`. It only
  matters if another host posts forms to this app; the browser never does.

## Without a domain (plain HTTP on an IP)

The app is usable at `http://<ip>:<port>` with no TLS at all:

```bash
cp .env.example .env
#   POSTGRES_PASSWORD=… and APP_SECRET=… as above
#   ALLOW_PLAIN_HTTP=true        (required — see below)
#   PORT=8080                    (host port; 3000 may be taken by other tools)
docker compose up -d --build     # no --profile proxy: Caddy needs a domain
```

- **ALLOW_PLAIN_HTTP=true** is required: browsers refuse `Secure` and
  `__Host-` cookies on plain http, so without it every login silently fails.
  Leave it empty behind HTTPS.
- Open the chosen `PORT` in the VPS firewall/security group.
- This is convenient but not private: anyone on the path can read the
  traffic, including passwords. Add a domain with TLS (the proxy profile
  above) as soon as you can.

## Behind exactly one proxy

The app trusts the **last** entry of `X-Forwarded-For` as the client address
(login throttling, audit trails). Caddy in this repository is that one proxy.
Do not stack nginx in front of it without removing one of the two.

## Backups

```bash
# nightly, from cron
docker compose exec -T db pg_dump -U sinzo -d sinzo | gzip > /backups/sinzo-$(date +%F).sql.gz
```

Restore into an empty database with `psql`. Keep `.env` and the backups
somewhere that is not this server.

## Updating

```bash
git pull
docker compose up -d --build
docker compose exec web npx prisma migrate deploy   # if migrations changed
```

The worker restarts with the same command; reminders and clean-up re-register
themselves when it starts.
