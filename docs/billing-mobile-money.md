# Flutterwave and Tranzak (Cameroon / CEMAC, XAF)

Endpoints: `POST /webhooks/billing/flutterwave` and `POST /webhooks/billing/tranzak`. Run `db/07_prepaid_mobile_money_billing.sql` first.

## Placeholders to decide

The prices were set on 22 Dec 2026. The other two are still working defaults:

| Placeholder | Current value | Where to change it |
|---|---|---|
| XAF price per plan | starter 12,500, growth 35,000, pro 120,000 | `BILLING_PLAN_MAP` env var (no code change) |
| Grace before `past_due` | 3 days | `c_grace` in `db/14_billing_fixes.sql`, re-run that file |
| Early payment for another plan | switches plan and quota immediately | `apply_billing_transition` in `db/14` (alternative: apply at next period) |

## Setup

| Variable | Where it comes from |
|---|---|
| `FLUTTERWAVE_WEBHOOK_HASH` | Flutterwave dashboard, Settings > Webhooks > Secret hash (you choose it). Enable webhook retries there too. |
| `FLUTTERWAVE_SECRET_KEY` | Flutterwave API secret key, used only to re-verify transactions |
| `TRANZAK_WEBHOOK_AUTH_KEY` | Auth key set on the Tranzak webhook in the developer portal |
| `TRANZAK_APP_ID`, `TRANZAK_APP_KEY` | Tranzak developer portal app credentials |
| `TRANZAK_API_BASE` | Leave unset for live; `https://sandbox.dsapi.tranzak.me` for sandbox |
| `BILLING_PLAN_MAP` | Add one key per price you sell, `"<CURRENCY>:<amount>"`. Current prices: `{"XAF:12500":"starter","XAF:35000":"growth","XAF:120000":"pro"}` |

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
one month:

- Free trial: 14 days, one AI-reply quota for the whole trial. See [free-trial.md](free-trial.md).
- Trial, lapsed, `past_due` or `canceled` tenant pays: a new one-month period starts now, usage resets, plan is set
  from the amount.
- Active tenant pays early: the current period and its usage stay; `tenants.paid_through` moves one month later.
  Plan and quota switch to what was just paid for, immediately.
- At period end, the first message (or the hourly `wa_billing_rollover` pg_cron job) opens the next period if
  `paid_through` covers it.
  Otherwise AI replies stop at `billing_period_end` (as for every tenant), and 3 days later the tenant becomes
  `past_due` so the existing past-due notice can go out.
- A tenant can pay with Flutterwave one month and Tranzak the next. Moving between a prepaid provider and
  Stripe/Paystack is still a `subscription_mismatch` and needs a manual change.

## Payment links and reminders

- Pay now links and renewal reminders are built: see [billing-notices.md](billing-notices.md).
- Tranzak's mobile-wallet charge endpoint limits `mchTransactionRef` to 32 characters; our reference is 50+ and fits the
  64-character web-redirect request endpoint only.
