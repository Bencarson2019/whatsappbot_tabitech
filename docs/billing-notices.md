# "Pay now" links and WhatsApp billing notices

Builds on `docs/billing-mobile-money.md`. Run `db/08_billing_notices.sql` after `07`.

## What clients see

1. **Renewal reminder**, 3 days before their paid month ends (Flutterwave / Tranzak clients only):
   a WhatsApp template from your platform number with a **Payer / Pay now** button.
2. **Past-due notice** once their account is `past_due`, again every 72 hours while it stays unpaid (same button).
3. The button opens `https://<your domain>/pay/<token>`: business name, plan, amount in XAF, and one button per
   payment method: **Mobile Money (MTN / Orange)** through Tranzak, and **card or Mobile Money** through Flutterwave
   (shown only when the client has a billing email, because Flutterwave requires one). Pressing it creates the
   payment at that moment and sends the client to the provider's page. After paying they land on `/pay/done`.
4. The provider's webhook renews the account (see the other doc). A queued notice that is no longer true when it
   is due (the client paid in between) is dropped, never sent.

Links are valid 14 days and signed, so they can't be edited to change the tenant or plan. A link only ever
starts a payment; it shows nothing private.

## Setup

| Variable | Value |
|---|---|
| `PAY_LINK_SECRET` | 32+ random characters (`openssl rand -hex 32`). Changing it invalidates links already sent. |
| `PUBLIC_BASE_URL` | Your bot's public HTTPS address, e.g. `https://bot.yourdomain.cm` |
| `BILLING_NOTICE_PHONE_NUMBER_ID` | `phone_number_id` of **your own** WhatsApp Business number that sends billing notices |
| `BILLING_CURRENCY` | Optional, default `XAF` |
| `BILLING_REMINDER_DAYS` | Optional, default `3` (placeholder) |
| `BILLING_PAST_DUE_COOLDOWN_HOURS` | Optional, default `72` (placeholder) |
| `BILLING_TEMPLATE_RENEWAL`, `BILLING_TEMPLATE_PAST_DUE` | Optional template names, defaults below |

Without `PAY_LINK_SECRET` + `PUBLIC_BASE_URL` the pay pages are off; without `BILLING_NOTICE_PHONE_NUMBER_ID`
no notices are sent. Prices come from `BILLING_PLAN_MAP` (`"XAF:12500": "starter"` gives starter = 12 500 XAF).

Per client (onboarding form or `POST /api/admin/tenants/onboard`): `billing_contact_wa_id` (owner's WhatsApp,
e.g. `2376XXXXXXXX`), `billing_email` (optional, enables Flutterwave), `billing_language` (`fr` default, or `en`).
Clients without `billing_contact_wa_id` get no notices. For an existing tenant, set the columns in SQL.

Send a link by hand: `GET /api/admin/tenants/<tenant id>/pay-link?plan=growth` with the admin bearer token.

## WhatsApp templates to create (WhatsApp Manager > Message templates)

Category **Utility**. Create each in **French (fr)** and **English (en)**, same name, same variables, same button.
Meta must approve them before anything is sent. The wording is a placeholder; keep the variable order.

**`billing_renewal_reminder`**, button: *Visit website*, URL `https://<your domain>/pay/{{1}}` (dynamic)

- fr: `Bonjour {{1}}, votre assistant WhatsApp est payé jusqu'au {{2}}. Pour continuer sans interruption, renouvelez maintenant : {{3}} pour un mois.` Button text: `Payer maintenant`
- en: `Hello {{1}}, your WhatsApp assistant is paid until {{2}}. To keep it running without interruption, renew now: {{3}} for one month.` Button text: `Pay now`

Body variables: {{1}} business name, {{2}} date (e.g. `15 janvier 2027`), {{3}} amount (e.g. `12 500 XAF`).

**`billing_paused_notice`**, same button

- fr: `Bonjour {{1}}, votre abonnement a expiré et votre assistant WhatsApp ne répond plus automatiquement à vos clients. Réactivez-le en payant {{2}} pour un mois.` Button text: `Payer maintenant`
- en: `Hello {{1}}, your subscription has expired and your WhatsApp assistant has stopped replying to your customers. Reactivate it by paying {{2}} for one month.` Button text: `Pay now`

Body variables: {{1}} business name, {{2}} amount.

Delivery statuses for these messages come back through the normal WhatsApp webhook and update
`billing_notifications` (already in place). Failed sends retry every 15 min × attempt, up to 5 attempts; errors
that will not fix themselves (bad number, template not approved) stop at once. Check
`SELECT * FROM billing_notifications ORDER BY id DESC LIMIT 20;` after launch.

## Known gaps

- Stripe / Paystack tenants get no WhatsApp past-due notice (the pay link only does Flutterwave / Tranzak).
- `rollover_tenant_billing_periods()` keeps `trialing` tenants rolling forever: trials never end on their own.
  The trial length is 14 days (decided 23 Dec 2026), but the code does not enforce it yet. Until rollover ends trials,
  set finished ones to `past_due` by hand (they then get the notice).
- The bot's own replies keep working for paid tenants only; a past-due client's customers simply get no AI reply.
