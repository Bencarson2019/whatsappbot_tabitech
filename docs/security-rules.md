# Security rules

Every change must keep these rules. Where a check is named, the build fails when the rule is broken.

## 1. One client never sees another client's data

All clients share one PostgreSQL database, and PostgreSQL itself separates them. The app opens each piece of work by
naming one client; from then on the database hides every other client's rows, even if a query in the app forgets to
filter. Clients never get a database login.

| Rule | Enforced by |
| --- | --- |
| Every table with client data has row-level security, forced, tied to the current client | `tenant-isolation.pg.test.js` (reads the database, so new tables are covered) |
| The client is set for one transaction only and never carries over to the next request | same, and `security-rules.test.js` |
| A message or failed message can only belong to a contact of the same client | same (composite foreign keys) |
| Only `wa_admin`, `wa_billing_owner`, `wa_dlq_owner`, `wa_maintenance` and `wa_portal_owner` can work across clients; no app login can become one of the last four. `wa_portal_owner` cannot log in: it owns the functions that find a staff login before the client is known (`db/12`), the one that picks the next campaign messages (`db/16`), the one that saves a client's own number (`db/17`) and those that pick due follow-ups, unread shared chats and events (`db/18`), the one that queues form answers for events (`db/21`), and those that pick due payment checks and queue order events (`db/22`) | same |
| Claude receives only the client's own instructions and that client's conversation, even when one customer writes to two clients | same |
| The AI and staff only see their own client's documents, menus and follow-ups. Events go only to the client's own address, at allowed hosts | `automation.pg.test.js` |
| The portal returns one client's data and cannot change another's | same |
| Only a client's owner can connect a WhatsApp number, and never one that another client uses | `connect-whatsapp.pg.test.js` |
| A client only sees, names and sends from its own numbers | `several-numbers.pg.test.js` |
| Anything clients log in to takes the client from the login, never from the request | `inbox.pg.test.js` for the staff inbox; `/portal` is for Tabitech staff only |

`wa_admin` is used only by the onboarding and WhatsApp token screens. `ADMIN_API_TOKEN` opens every client's portal, so
never give it to a client.

## 2. Nobody gets in without proof

| Rule | Enforced by |
| --- | --- |
| WhatsApp webhooks are verified (HMAC over the raw body) before anything else happens | `security-rules.test.js`, `scripts/ci-smoke.sh` |
| Billing webhooks are verified, and only the billing login can change a subscription | `tenant-isolation.pg.test.js`, unit tests |
| 10 wrong admin tokens from one address lock it out for 15 minutes; fail2ban then blocks it for 24 hours | `security.test.js`, `scripts/ci-smoke.sh`, `ops/fail2ban/` |
| 10 wrong passwords for one inbox login lock that login for 15 minutes. The address is not banned, because a client's staff often share one | `inbox.pg.test.js` |
| Elevated database functions pin `search_path` and are closed to PUBLIC | `tenant-isolation.pg.test.js` |
| The server accepts SSH keys only and exposes ports 22, 80 and 443 only | DEPLOY.md steps 2 and 15 |

## 3. Secrets stay secret

| Rule | Enforced by |
| --- | --- |
| No password, key or token is ever committed. This repository is public | GitHub push protection, and a scan of the full history on every change |
| Production secrets exist only in `/etc/whatsappbot/app.env` and your password manager | review |
| Only `/connect` may load a script from outside, and only Meta's | `server.pg.test.js` |
| Browser pages never store tokens | `security-rules.test.js` |
| Clients' own WhatsApp tokens are encrypted in the database | `wa-tokens.test.js` |
| Logs never contain tokens or message text | review |

A secret that was committed, sent by chat or shown on a screen share is leaked: replace it, as in
[breach-response.md](breach-response.md#3-replace-the-secrets). Deleting the commit is not enough.

## 4. The code we run is the code we checked

| Rule | Enforced by |
| --- | --- |
| Packages with known high-severity vulnerabilities block the build; checked weekly too | CI, Dependabot |
| The code is scanned for security mistakes | CodeQL |
| Build steps are pinned to exact versions | review, Dependabot |
| Only commits on `main` that passed every check can be deployed | [ci-cd.md](ci-cd.md) |

## 5. Keep less, and be able to recover

- Messages are deleted after 90 days and closed failed messages after 30 (`db/05`).
- Backups are encrypted, copied off the server and restore-tested monthly (DEPLOY.md step 13).

## What gets logged

The app writes one line per security event. On the server:

```bash
journalctl -u whatsappbot --since -1d | grep security_event     # wrong tokens, lockouts, bad signatures
journalctl -u whatsappbot --since -1d | grep '"audit"'          # clients added, tokens changed, contacts resumed
sudo fail2ban-client status whatsappbot                         # addresses blocked now
```

A few wrong tokens or bad signatures are normal internet noise. An `admin_auth_locked` you did not cause, or an audit
line you don't recognise, is a reason to open [breach-response.md](breach-response.md). Nothing sends an alert yet, so
look at these weekly.
