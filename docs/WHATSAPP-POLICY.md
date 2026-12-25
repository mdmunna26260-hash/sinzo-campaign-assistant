# WhatsApp policy boundary

This app prepares, organises and tracks campaigns. **A person sends every
message by hand in the official WhatsApp Business App.** Nothing on this server
talks to WhatsApp. This document records what was verified and why the app is
built this way.

## What the official sources say

Where an article could not be opened directly (faq.whatsapp.com returned 403),
the wording below comes from search results quoting the official page.

**Sending**
- WhatsApp's Help Centre on bulk messaging: bulk or automated messaging "has
  always been a violation of our Terms of Service", with bans and legal action,
  including against those "assisting others" (faq 5957850900902049).
- Message only people who contacted you first or asked you to; frequent use of
  broadcast messages can lead to reports and bans (faq 361005896189245).
- The Terms of Service prohibit "bulk messaging, auto-messaging, auto-dialing"
  (whatsapp.com/legal/terms-of-service).
- The Business Policy: contact only people who gave their number and opted in,
  and honour every opt-out "either on or off WhatsApp", including removing them
  from your contacts list (business.whatsapp.com/policy).
- Free-form messages only within 24 hours of the customer's last message, and
  only to opted-in people; otherwise approved templates
  (developers.facebook.com …/messages/send-messages, updated 4 Nov 2026).
- Cloud API messaging limits for a new portfolio start at 250 unique users per
  moving 24 hours, then 2,000 / 10,000 / 100,000 (…/messaging-limits).
- Third-party reporting: WhatsApp told TechCrunch on 17 Oct 2025 it would test a
  cap on messages to people who do not reply, Business app included
  (broadchat.in, wavesflo.com — official text not seen).
- A monthly cap of 35 free broadcast messages where it applies, under Settings >
  Broadcasts, is reported by third parties quoting faq 1176325363861991
  (chatmaxima.com, dmly.io). The official article itself could not be read, and
  it is unclear whether sends or recipients are counted. The app therefore shows
  the phone's own figure as a setting, never an invented one.

**Broadcast lists, devices, labels, quick replies, catalog**
- Up to 256 contacts per broadcast list; any number of lists; not available on
  Windows, Mac or Web (faq 861663048350950, general app).
- Only contacts who have saved your number receive a broadcast
  (faq 653415899610349, Business app).
- One phone plus four linked devices; linked devices cannot use broadcast
  lists; scan the QR only inside official clients; the phone must be used at
  least once every 14 days (faq 647349420360876).
- Up to 20 labels (faq 3398508707096369); up to 50 quick replies, opened with
  "/" (faq 1791149784551042).
- Catalog items need a unique title, at least one image and a country of
  origin; images JPEG or PNG, at least 500×500, under 8 MB (faq 405903568419894,
  833697274483076; developers.facebook.com …/catalog/reference).
- One number in both the app and the API needs a Solution Partner or Tech
  Provider and app 2.24.17+; in that setup the app's broadcast lists become
  read-only (developers.facebook.com …/embedded-signup).
- Click-to-chat links: `https://wa.me/<number>?text=<urlencodedtext>` with the
  full international number, digits only (faq 5913398998672934).

## What this means for the app

1. **No unofficial clients.** No Baileys, whatsapp-web.js, venom or any
   reverse-engineered library, no QR automation, no anti-detection. The QR is
   scanned by a human in the official app, once, on their own phone.
2. **No programmatic sending.** There is no send function in the code. The
   "send desk" copies text and records what a person says they did.
3. **Consent is a record, not a guess.** Importing a number or having an old
   order is not consent. Every yes stores a source and a date; opt-outs live in
   their own list and outlive deleted customers.
4. **Opt-outs leave the phone too.** After an opt-out the app lists the
   broadcast lists the person is still on, so a human can remove them there as
   well — WhatsApp asks businesses to delete people who want that.
5. **Broadcasts are capped by the phone, not by us.** Lists are cut at a
   configurable size (default 256), and the send screen points at Settings >
   Broadcasts for the month's limit.
6. **Manual sending still has ban risk.** Frequent broadcasts to people who do
   not reply can trigger reports and the cap WhatsApp said it would test. The
   composer warns when the same people were messaged recently.

## When to consider the Cloud API

The optional `CloudApiAdapter` (`WHATSAPP_PROVIDER=cloud_api`) exists for a
later decision and is **off by default**. In this build it can only dry-run:
`WHATSAPP_CLOUD_MODE` accepts nothing but `sandbox`, so it can never send.

Consider it when:
- volume makes hand-sending impractical (remember: the free-form 24-hour window
  and approved templates then apply to every message);
- you need delivery/read receipts — while keeping in mind that reported metrics
  only ever come from what the API actually returns;
- one number must live in both the app and the API, which requires a Solution
  Partner or Tech Provider relationship and makes the app's broadcast lists
  read-only.

It needs your written approval and real credentials first: a Meta app, a phone
number not already used elsewhere, approved templates, recorded opt-in per
recipient, and the access token kept only in the environment. Until then the
answer stays: prepare here, send by hand there.

## The linked-account path (owner's decision, 2026-12-25)

The owner asked for the QR-code multi-device path: scan a QR on the website,
link a personal WhatsApp account, and let the app send campaigns through it
(with product images and sent/delivered/failed reports). That is unofficial
automation and breaks WhatsApp's terms; this project accepts the consequences
on the record:

- **Ban risk is real.** Promotional bulk sending is the classic trigger.
  Accounts can be blocked at any time with no appeal through Meta. Mitigations
  kept in the code: the consent gate (no recorded yes, no message), opt-out
  suppression, delays between messages, and a daily cap per account.
- **Baileys only.** `@whiskeysockets/baileys` is the single unofficial library
  allowed in the lockfile; the test in `tests/server/providers.test.ts` keeps
  the others (whatsapp-web, venom-bot, wppconnect, wa-automate, puppeteer)
  out. It runs only in `src/server/whatsapp/`, never in `src/server/providers/`,
  whose adapters stay prepare-only with no network code.
- **Manual mode stays the default** and needs nothing linked. Linked accounts
  are opt-in per campaign (`SendMode.AUTO`).
- **Statuses come from acks**: sent, delivered and failed are reported by the
  linked device itself; replies and orders stay human-entered as before.

### How auto-send behaves (Phase 3, 2026-12-26)

`SendMode.AUTO` is the only place this app sends anything by itself. The rules
it follows, all enforced in code rather than in a checklist:

- **The consent gate is the same one as everywhere else.** Auto-send reuses
  `CAN_BE_MESSAGED` from `src/server/segments.ts`, so a message is only queued
  for somebody with a recorded yes whose number is not on the opt-out list. A
  campaign cannot even be started while no account is connected, and the sender
  checks the opt-out list again immediately before handing a message over.
- **Opt-outs outlive the send list.** Every pass first takes people off
  auto-send lists who can no longer be messaged, and marks them opted out. They
  are never messaged, even if their row was written minutes earlier.
- **One at a time, slowly.** A pass sends one message per account; the worker
  runs a pass every 30 seconds. `autoSendDelaySeconds` (default 45, minimum 10)
  is the shortest gap between two messages from one account, and
  `autoSendDailyCap` (default 150, minimum 1) stops the account for the day.
  Both are Settings → Sending.
- **Nothing is sent outside its day or while it is stopped.** A campaign must be
  past its planned date and Active; pausing stops the next message immediately.
  Unlinking or losing the phone stops sending without marking anybody failed.
- **Reports come from the account.** Sent is recorded when WhatsApp accepts the
  message and keeps its id; delivered on the delivery ack; failed when WhatsApp
  reports an error or refuses the message. A late ack never overwrites a reply or
  an order that a person recorded. Failed messages are not counted as sent and
  keep the reason on the task.
- **What it does not do.** No broadcast lists, no automatic follow-up reminders
  for auto-send campaigns, no more than the first chosen product's picture with
  the caption, no messaging people who did not say yes, no retries when the
  account is offline (the message simply waits).

Stopping it for good: pause or cancel the campaign, set the daily cap to 1, or
remove the linked account on the WhatsApp page — the messages then stay on the
list and nobody is messaged.
