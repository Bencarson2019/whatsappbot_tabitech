# Staff inbox

`https://<your domain>/inbox` is where a client's staff read their WhatsApp conversations, take over from the bot,
reply, and hand back. It is one page for phone and computer, in French and English. Needs `db/12_staff_inbox.sql` and
`db/15_team_tools.sql`.

## Give a client access

1. Open `/portal`, enter the client's tenant UUID and the admin token, then the owner's name and email.
2. **Create access link** shows a link. Send it to the owner only: it works once and expires after 3 days.
3. The owner chooses a language and a password, and is in. They add their own staff under **Settings > Team**, the same way.

Check the email address before you create the login: whoever controls that mailbox can reset the password.

| Role | Conversations | Team | Labels and quick replies |
|---|---|---|---|
| Owner | All of this client's | Everyone except themselves | Create and delete |
| Manager | All of this client's | Agents only | Create and delete |
| Agent | All of this client's | None | Use |

The owner also connects the client's WhatsApp numbers (**Settings > WhatsApp numbers**, see `docs/connect-whatsapp.md`).
With two or more, the list can show one number only, and each conversation says which number it goes through
(`docs/several-numbers.md`).

Switching a login off signs that person out at once.

## How a conversation moves

- **Bot answering:** the normal state.
- **Needs you:** the bot asked for a person (`[HANDOFF]`), or the customer wrote again during a takeover. The page shows
  a count in its title, plays a short sound and, on computers, shows a browser notification. The page must be open.
- **Staff:** someone pressed **Take over** or simply replied. The bot stays silent until **Hand back to bot**, and then
  answers the customer's *next* message. If the bot was already writing, its reply is dropped and the quota refunded.

WhatsApp allows free text for 24 hours after the customer's last message. After that the reply box is locked.

## Working as a team

- **Assigned to:** taking over, or replying, puts the conversation in your name. The list next to it gives it to a
  colleague, who then sees it under **Needs you** and **Mine**. Only the person who has a conversation is alerted when
  the customer writes again; a conversation with nobody alerts everyone.
- **Two people, one customer:** if a colleague took the conversation while you were typing, your message is not sent and
  the page says who has it. Pressing **Send** again takes it over. Switching a login off frees that person's conversations.
- **Labels** sort customers and filter the list. **Notes** are for staff only: never sent to the customer or to the AI.
  Notes stay as long as the contact does.
- **Quick replies:** type `/` and the shortcut in the reply box.

## Export

Owners and managers can save conversations as an Excel file: all of them, optionally between two dates (**Settings > Export
conversations**), or one (under **Labels and notes** in the conversation). One row per message: customer, phone, Cameroon time, who
wrote, type, text and delivery, in the reader's language, and the client's number when it has several. Internal notes and files are left out, and messages older than 90 days are
already deleted. Every export is written to the log (`conversations_exported`) with who asked and how many messages. At most 10 per
person in 10 minutes.

## Photos, voice notes and documents

Staff can open what customers send and can send photos, MP4 videos, PDFs and Office documents: 5 MB for a photo (large
ones are made smaller in the browser first), 16 MB for the rest. The bot does not answer photos and documents.

Meta deletes a customer's file 7 days after it was sent. The bot saves a copy the first time staff open it, and that copy
is deleted with the message (90 days). A file nobody opened within 7 days is lost. `INBOX_FILES_MAX_MB` (default 1024) is
the storage per client; past it, new files can still be opened for 7 days but are not saved. Files are in the database,
under the same client isolation as messages, so they are also in the backups. Only photos, audio and video are shown in
the page; any other file is offered as a download.

A message marked **Not confirmed** may or may not have reached the
customer: the connection to Meta dropped. It is never sent again automatically. If Meta refuses a message because the
client's card failed (code 131042), the inbox says so.

Staff replies do not use the AI quota. Meta counts them as service messages like the bot's replies.

## Forgot password

With SMTP set up, the sign-in page offers **Forgot password?**. A 6-digit code goes to the registered email: valid
15 minutes, one use, 5 tries, at most 3 codes an hour and 6 a day. It only works in the browser that asked for it. A
reset signs out every device and sends a "your password was changed" email. The page answers the same way whether or not
an email has a login.

| Variable | Value |
|---|---|
| `SMTP_HOST` | Outgoing mail server of your email host |
| `SMTP_PORT` | `465` (default) or `587`. Both are encrypted; an unencrypted connection is refused |
| `SMTP_USER`, `SMTP_PASSWORD` | The mailbox, e.g. `noreply@tabitech.org`, and its password |
| `MAIL_FROM` | e.g. `WA Desk AI <noreply@tabitech.org>` |

Set SPF and DKIM for the domain at your email host, or codes may land in spam. Without SMTP the sign-in page tells
people to ask the account owner for a new link (**Team > New link**); you can do the same for an owner from `/portal`.

The admin token used on `/portal` and `/onboarding` is a server setting, not an account, so it has no "forgot password":
change `ADMIN_API_TOKEN` in the environment file and restart.

## Keeping clients apart

- The client is taken from the session, never from the address or the request body.
- Every query runs in a transaction with that client's `app.current_tenant_id`, under forced row-level security, and also
  filters on `tenant_id`. Links between tables are composite `(id, tenant_id)` keys.
- The app's database role cannot read password hashes, sessions or reset codes. It uses narrow functions owned by
  `wa_portal_owner`, which cannot log in.
- `tests/integration/inbox.pg.test.js` checks, with two clients on a real database, that neither can list, open, answer or
  manage anything of the other.

Sessions are `HttpOnly`, `Secure`, `SameSite=Strict` cookies holding a random token; the database stores only its hash.
They end after 7 idle days or 30 days. Passwords are hashed with scrypt.

## API (`/api/inbox`, session cookie; every non-GET needs the header `X-WA-Inbox: 1`)

| Method and path | Purpose |
|---|---|
| `GET /options` | Is password reset on; language last used on this device |
| `POST /login`, `/logout`, `/set-password`, `/forgot-password`, `/reset-password` | Sign-in |
| `GET /me`, `POST /me/language` | The signed-in person |
| `GET /conversations?filter=all\|needs_person\|unread&q=&before=` | List, 30 at a time |
| `GET /conversations/:id?before=` | One conversation, 50 messages at a time |
| `POST /conversations/:id/messages` | `{ text, client_ref }`; the same `client_ref` (UUID) is sent once |
| `POST /conversations/:id/takeover`, `/handback`, `/read` | State |
| `GET /export?contact=&from=&to=` | Excel file (owner, manager); all parameters optional, dates as `YYYY-MM-DD` |
| `GET /staff`, `POST /staff`, `PATCH /staff/:id`, `POST /staff/:id/invite` | Team (owner, manager) |

Admin: `POST /api/admin/tenants/:tenantId/portal-users` with `{ email, display_name }` and the admin bearer token.

The page asks for updates every 4 seconds (15 in the background). `LISTEN/NOTIFY` is not used because it does not work
through PgBouncer in transaction mode.

## Campaigns

Offers to many customers are on their own page, `/campaigns`, for owners and managers: see `docs/campaigns.md`. In a
conversation, staff can record whether the customer accepts offers (under **Labels and notes**).

## Automation

Documents for the AI, chat menus, follow-ups and sharing new chats in turn are on `/automation`: see
`docs/automation.md`. When sharing is on, everyone sees an **Available / Away** switch at the top of the inbox.
