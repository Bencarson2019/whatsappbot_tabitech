# Flutterwave and Tranzak (Cameroon / CEMAC, XAF)

Endpoints: `POST /webhooks/billing/flutterwave` and `POST /webhooks/billing/tranzak`. Run `db/07_prepaid_mobile_money_billing.sql`, `db/14_billing_fixes.sql` and `db/20_yearly_plans.sql` first.

## Placeholders to decide

The prices were set on 23 Dec 2026. The others are still working defaults:

| Placeholder | Current value | Where to change it |
|---|---|---|
| XAF price per plan | starter 10,000, growth 25,000, pro 90,000 | `BILLING_PLAN_MAP` env var (no code change) |
| Grace before `past_due` | 3 days | `c_grace` in `db/14_billing_fixes.sql`, re-run that file |
| Yearly price per plan | starter 110,000, growth 275,000, pro 990,000 (pay 11 months, get 12) | `BILLING_YEARLY_PRICES` env var (no code change) |
| Early payment for another plan | new plan at once; time left is converted at the monthly prices | `apply_prepaid_payment` in `db/20` |

## Setup

| Variable | Where it comes from |
|---|---|
| `FLUTTERWAVE_WEBHOOK_HASH` | Flutterwave dashboard, Settings > Webhooks > Secret hash (you choose it). Enable webhook retries there too. |
| `FLUTTERWAVE_SECRET_KEY` | Flutterwave API secret key, used only to re-verify transactions |
| `TRANZAK_WEBHOOK_AUTH_KEY` | Auth key set on the Tranzak webhook in the developer portal |
| `TRANZAK_APP_ID`, `TRANZAK_APP_KEY` | Tranzak developer portal app credentials |
| `TRANZAK_API_BASE` | Leave unset for live; `https://sandbox.dsapi.tranzak.me` for sandbox |
| `BILLING_PLAN_MAP` | Add one key per price you sell, `"<CURRENCY>:<amount>"`. Current prices: `{"XAF:10000":"starter","XAF:25000":"growth","XAF:90000":"pro"}` |
| `BILLING_YEARLY_PRICES` | Optional. Amount for 12 months per plan, e.g. `{"starter":110000,"growth":275000,"pro":990000}`. Must be above the monthly price and at most 12 times it, or the server refuses to start. Unset: monthly only. |

Register the webhook URL in each dashboard. For Tranzak, use webhooks rather than `callbackUrl` on the payment request (their docs say not to combine them).

## How a payment is trusted

1. The webhook is authenticated: Flutterwave `verif-hash` must equal the secret hash, or, if Flutterwave sends the
   v4 `flutterwave-signature` header, it must equal base64 HMAC-SHA256 of the raw body keyed with that hash. Tranzak's
   `authKey` in the body must equal `TRANZAK_WEBHOOK_AUTH_KEY` and `appId` our app id. All comparisons are constant time.
   Neither scheme has a timestamp, so this alone does not stop replays.
2. Only `charge.completed` (Flutterwave) and `REQUEST.COMPLETED` (Tranzak) are processed; anything else is a 200 no-op.
3. The payment is **re-read from the provider's API** (`GET /v3/transactions/:id/verify`; Tranzak `POST /auth/token` then
   `GET /xp021/v1/request/details`). Status, amount, currency and reference come from that answer, not from the webhook.
   API unreachable, or our own key refused, means 500, so the provider retries.
4. Status must be `successful` / `SUCCESSFUL`. Failed or cancelled payments change nothing (a declined MoMo prompt is
   not a missed payment).
5. Tenant comes from our reference `wab-<tenant uuid>-<suffix>` (`buildPaymentReference()`), used as Flutterwave `tx_ref`
   and Tranzak `mchTransactionRef`. Plan comes from the exact amount paid via `BILLING_PLAN_MAP`. An amount that is not
   a price you sell is logged and ignored (refund or credit it by hand), never renewed.
6. Dedupe is per transaction (`tx:<id>`, `req:<requestId>`), so retries and replays apply at most once.

## How renewal works (no subscriptions)

Mobile money payments are one-off, so the provider never tells us a month went unpaid. Each successful payment buys
one month, or 12 months at the yearly price:

- Free trial: 14 days, one AI-reply quota for the whole trial. See [free-trial.md](free-trial.md).
- Trial, lapsed, `past_due` or `canceled` tenant pays: a new one-month period starts now, usage resets, plan is set
  from the amount.
- Active tenant pays early: the current period and its usage stay; `tenants.paid_through` moves one month (or
  12 months) later.
- Active tenant pays for **another plan**: the new plan starts at once with a full quota, and the time left on the old
  plan is converted at the monthly prices (90 days of Starter become 10 days of Pro).
- At period end, the first message (or the hourly `wa_billing_rollover` pg_cron job) opens the next period if
  `paid_through` covers it.
  Otherwise AI replies stop at `billing_period_end` (as for every tenant), and 3 days later the tenant becomes
  `past_due` so the existing past-due notice can go out.
- A tenant can pay with Flutterwave one month and Tranzak the next. Moving between a prepaid provider and
  Stripe/Paystack is still a `subscription_mismatch` and needs a manual change.

## Yearly plans

- The pay page shows the month and the year side by side when the plan has a price in `BILLING_YEARLY_PRICES`.
- A year is 12 monthly periods: the AI reply quota refreshes every month and unused replies are not carried over.
- The renewal reminder goes out 3 days before the whole year ends. It quotes the monthly price; its link offers both.
- A year of one plan may cost the same as a month of another. The payment reference then says which one was chosen on
  the pay page. Without that, the payment is logged as `ambiguous_amount` and must be recorded by hand.
- Mobile Money operators limit a single payment by account level. Published figures for Cameroon differ (about 500,000 to
  1,000,000 XAF) and we found none from Tranzak or Flutterwave, so ask them. Above 500,000 XAF the page suggests a card
  or contacting you; a bank transfer or a payment in parts is recorded on `/manual-payment` as 12 months.
- Stripe and Paystack plans stay monthly: a yearly Stripe price would give one month's quota for the whole year.

## Payment links and reminders

- Pay now links and renewal reminders are built: see [billing-notices.md](billing-notices.md).
- Tranzak's mobile-wallet charge endpoint limits `mchTransactionRef` to 32 characters; our reference is 50+ and fits the
  64-character web-redirect request endpoint only.
