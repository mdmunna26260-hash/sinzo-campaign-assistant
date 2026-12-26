# Operations

## The pieces

| Piece | What it does | Started by |
|---|---|---|
| web | The app itself | `docker compose up` |
| worker | Reminders, clean-up, feed checks | compose (`dist/worker.mjs`) |
| db | PostgreSQL | compose |
| redis | Queue for the worker | compose |
| caddy | The one reverse proxy, TLS | compose `--profile proxy` |

`GET /api/health` answers `ok` when the web app can reach the database — use it
for uptime checks.

## What runs in the background

| Job | When | What it does |
|---|---|---|
| reminders | 08:00 app time, and every worker start | One notification per person for overdue follow-ups and late campaigns |
| clean-up | 03:30 app time | Empties expired previews and applies the retention settings |
| feed-check | every 10 minutes, only when the feed is on in Settings | Pulls the product feed; the normal way to update products is a CSV upload |

The worker logs one JSON line per run. If Redis is down, actions that queue work
fail with a clear message; the app itself keeps working.

## Logs

JSON lines on stdout (`docker compose logs -f web worker`). They contain ids and
counts only — never names, numbers, notes or message texts. Look up the ids in
the app, not in the logs.

## The activity log

Settings → **Activity** (or `/activity`) records imports, consent changes,
exports, deletions, campaign changes and settings edits, with masked phone
numbers. It is append-only: the database rejects edits and deletes until the
retention job runs with the setting turned on.

## Day-to-day

- **New admin:** `docker compose exec web npm run admin:create -- --email … --name …`
  It resets the password if the person already exists.
- **Forgot your own password:** another admin resets it from the command line
  (above); the person then chooses a new one at sign-in.
- **Product data changed:** Products → Import CSV with the fresh admin export.
- **Someone asks to stop:** anywhere you see "Opt out"; then remove them from
  the phone's contacts and broadcast lists too.
- **Retention:** Settings → Privacy. Empty means keep forever. The clean-up job
  never deletes customers, consent history or the opt-out list.
- **Date and time:** Settings uses `Asia/Dhaka` by default; the clean-up and
  reminder times follow the app's timezone.

## When something is wrong

| Symptom | Where to look |
|---|---|
| Sign-in says the database is unreachable | `docker compose ps`, `docker compose logs web` |
| "The background service cannot be reached" | Redis is down: `docker compose logs redis` |
| No reminders in the morning | `docker compose logs worker` — is the worker running? |
| A page shows "This has changed in the meantime" | Reload and try again; two people were editing the same thing |
| The app must be rebuilt after changing code | `docker compose up -d --build` |

## Linked WhatsApp accounts

- The worker owns the sockets. Keys live in `WHATSAPP_DATA_DIR` (default `./data/whatsapp`); Docker mounts `./data/whatsapp` into the worker at `/data/whatsapp`.
- The `/whatsapp` page creates the account row, the worker opens the socket and stores the QR code, the page redraws it every couple of seconds, and the phone's scan flips the row to Linked.
- Removing a row makes the worker close the socket and delete the keys on its next tick (about 4 seconds).
- Offline means the session dropped or the phone unlinked the device. Reconnect tries the saved keys (no new scan while they are valid); Remove deletes everything so you can scan again.
- A waiting QR older than 90 seconds is replaced automatically, so the page never shows a code the phone would refuse.
- When WhatsApp itself gives up on a code nobody scanned (about 100 seconds, close code 408), the account stays Waiting and a fresh code appears by itself. After 12 fresh codes — roughly 20 minutes of an open page — the account goes Offline and the person presses Reconnect. An account that was already linked and then drops goes Offline instead, because it is not waiting for a scan.
- Delivery and read reports arrive on the same socket. The worker matches them
  back to the person with WhatsApp's message id and updates the task, which is
  where the campaign report's sent/delivered numbers come from.

## Updating from GitHub

The server directory `/srv/sinzo` is a git checkout of `sinzo-campaign-assistant`
on GitHub, so an update is one command:

```sh
cd /srv/sinzo && sh scripts/deploy.sh
```

It pulls the newest commit, rebuilds the images and restarts the containers.
The web and worker images share one build stage, so dependencies are downloaded
once; the npm cache is kept between builds, so a slow link no longer means
starting the download again.
`.env`, the database volume and `data/whatsapp` (the linked accounts' keys) are
never touched by it. Expect 3–5 minutes when only code changed, and up to an
hour when `package-lock.json` changed, because `npm ci` re-downloads everything.

The server reads from GitHub through a read-only deploy key
(`/root/.ssh/sinzo_deploy`, named "sinzo-vps" on the repository). No personal
access token is stored on the server.

## Auto-send

- The `auto-send` job runs every 30 seconds and sends **one message per account**
  per pass. The pace comes from Settings → Sending: seconds between messages
  (default 45) and messages per account per day (default 150).
- Each pass first drops people from auto-send lists who opted out since the list
  was made, so nobody is messaged by mistake and the campaign can still finish.
- Log lines to look for: `auto_send` (messages sent, with counts), `auto_send_waiting`
  (something is waiting but no account is linked), `auto_send_failed` (WhatsApp
  refused a message).
- A campaign page for an auto-send campaign shows the account it uses, how many
  people are waiting, how many went out today and when the last one went.
- Nothing is sent while the account is Offline or waiting for a scan: the
  messages stay on the list and go out when the account comes back.

## The public address

The app answers on **https://app.sinzooffcial.com** and nowhere else.

- DNS: Cloudflare record `app` → A `162.4.112.68` (DNS only, not proxied).
- TLS: Traefik (the Dokploy ingress, which owns 80 and 443) requests the Let's
  Encrypt certificate itself. Its route lives on the server in
  `/etc/dokploy/traefik/dynamic/sinzo.yml` and forwards to `http://172.17.0.1:8080`.
- The app container publishes 8080 on the docker bridge, not on `0.0.0.0`, so the
  admin panel is not reachable over plain HTTP from the internet. `deploy.sh`
  checks both the bridge address and the hostname through Traefik.
- `.env` keeps `ALLOW_PLAIN_HTTP=false`, which is what makes the session cookie
  `__Host-sinzo` (Secure). Never set it to `true` on this server.

If the certificate ever fails to renew, look at
`docker logs dokploy-traefik | grep -i acme` and check the A record still exists.
