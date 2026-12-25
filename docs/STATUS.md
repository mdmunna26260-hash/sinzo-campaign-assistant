# Status — what is built, what is not

Date: 26 December 2026. Everything below was exercised in a browser against a
seeded demo database unless marked otherwise.

## Done

- **Sign-in:** email and password, temporary passwords that must be changed,
  five wrong attempts from one place block sign-in for 15 minutes, passwords of
  at least 12 characters, sign-out, other-device sign-out, change password.
- **Roles:** Admin, Manager, Staff, enforced in one permissions table; Staff can
  update campaign tasks and log conversations but cannot delete customers or
  change consent.
- **Customers:** list with search and filters, add, edit (phone changes are
  leads-only), tags and saved-number bulk changes, consent recording and
  removal, opt-out (with the phone-step list), lift, delete, export, per-customer
  page with consent history, messages, conversations and follow-ups.
- **Imports:** shared wizard for customers, opt-outs and products — upload,
  column mapping, options (existing rows, foreign numbers, tags, "record a
  yes"), preview with per-row outcomes and totals, commit, discard. CSV and
  Excel, 5 MB / 20,000 rows.
- **Products:** list with filters, staleness and catalog-problem warnings,
  message-name rename, catalog sheet export, CSV import, optional feed with
  encrypted token.
- **Segments:** rules builder with live counts and plain-language summary,
  exports (vCard, Google CSV, numbers, broadcast worksheet, "not in phone yet").
- **Messages:** template library and quick replies with the starter texts.
- **Campaigns:** list (open/done/all) with start, pause, resume, finish, cancel,
  duplicate, delete-draft; composer with live preview, checks and product
  picker; detail page with progress, price-change warnings, rewrite-unsent,
  send desk for both modes (copy-and-hold, mark sent, skip, broadcast lists with
  mark/undo sent and the worksheet), task table with filters, checkbox and
  paste-by-number bulk updates, follow-ups, report and CSV export.
- **Logbook:** list with filters, logging by number (creates the customer if
  new), campaign link, follow-up creation, delete.
- **Dashboard:** to-do list, open campaigns, consent breakdown with saved-in-
  phone counts, results (sent, answered, orders).
- **Follow-ups:** overdue / today / later / done with done, postpone and undo;
  late campaigns.
- **Opt-out list:** list, add by number, import, export, lift (Admin only).
- **Settings:** customers, sending (including the auto-send pace and daily cap),
  products, privacy retention, product feed.
- **Activity:** the audit log with masked numbers and metadata.
- **Reminders:** notifications with unread badge and mark-all-read.
- **WhatsApp accounts:** a page that shows a real WhatsApp QR code, links one or
  more accounts by scanning it, shows linked / waiting / offline, reconnects from
  saved keys, and removes an account together with its keys. The worker owns the
  sockets; the web app never touches them.
- **Auto-send (opt-in per campaign):** a third send mode. The worker sends one
  message per account every pass (45 seconds apart and 150 a day by default,
  both configurable), only to people with a recorded yes, re-checking the opt-out
  list right before each message and dropping anyone who opted out since the list
  was made. Sent / delivered / failed come back from the account itself; replies
  and orders stay human-entered. The campaign page shows the account it uses,
  what is waiting, how much went out today and when the last one went.
- **Infrastructure:** one Dockerfile with shared build and separate web/worker
  targets, docker-compose with
  PostgreSQL, Redis and an optional Caddy proxy, `.env.example`, health check,
  worker jobs (reminders, clean-up, feed, auto-send), `create-admin`, demo seed,
  352 automated tests, typecheck and lint clean.

## Known limitations

- **Only auto-send campaigns are sent by the app**, and only from an account
  somebody linked by QR code. One-by-one and broadcast campaigns are still copied
  and sent by hand. Nothing is ever read back from a chat: replies, orders and
  opt-out requests stay human-entered, and delivery status only exists for
  auto-send messages.
- **Auto-send is unofficial and can get the number blocked.** There are no
  retries, no scheduling by hour of day, and no picture beyond the first chosen
  product. A campaign that starts with the account offline simply waits.
- The **Cloud API adapter is a dry run** (`sandbox` only) and off by default.
- **No undo for an import.** The preview is the safety; a wrong commit must be
  repaired by hand or from a backup.
- **Segment export "worksheet"** is one file with a sheet per list; the app
  cannot create broadcast lists on the phone itself.
- **The demo seed's product links** point at example.com; real links come from
  your CSV. Starter quick replies repeat delivery facts from the site, which
  contradicts the homepage banner in one place — confirm them.
- **Image files are not checked** for the catalog sheet; only the link and
  surrounding fields are.
- The **monthly broadcast limit** is a number you copy from the phone, not
  something the app can read.
- `docker compose` itself was not run in the build sandbox (no Docker there);
  the Dockerfiles follow the documented build of this app but should be
  considered untested until the first `up` on the VPS.
- Browser checks covered Chrome at 1280 px and 390 px. Other browsers and
  screen readers were not tested.

## Deliberately left out

- Anti-detection tricks, number warm-up schemes or anything meant to hide that
  these messages are automated. The QR-linked path was added at the owner's
  direction, with the ban risk written down in docs/WHATSAPP-POLICY.md.
- Reading sinzooffcial.com without permission; the approved route is your own
  admin export.
- Importing a number or an old order as consent.

## Next steps, in the order we would do them

1. Rebuild the VPS with this version, open the WhatsApp page and scan the QR
   with the shop phone — the one step that needs the owner's own device.
2. Import the real customer list and the product CSV; confirm the quick-reply
   delivery facts.
3. Send a first small campaign by hand and adjust the workflow (who sends,
   who records).
4. Try auto-send on a handful of people who said yes, with the daily cap set to
   a couple of messages, and watch the report for a day before scaling up.
4. Decide on the address-book question: whether exports should target Google
   Contacts only, or another phone book as well.
5. Only then, if volume demands it, evaluate the Cloud API with written
   approval and real credentials.
