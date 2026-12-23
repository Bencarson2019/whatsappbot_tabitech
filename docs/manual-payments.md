# Cash and bank payments

For money received outside Flutterwave and Tranzak: cash, bank transfer, or Mobile Money sent straight to you.
Run `db/14_billing_fixes.sql` and `db/20_yearly_plans.sql` first. `BILLING_DATABASE_URL` and `ADMIN_API_TOKEN` must be set.

Open `/manual-payment`, or call the API:

```bash
curl -s https://api.example.com/api/admin/tenants/<TENANT_ID>/manual-payment \
  -H "Authorization: Bearer <ADMIN_API_TOKEN>" -H "Content-Type: application/json" \
  -d '{"plan_code":"starter","reference":"RECEIPT-0042","months":1}'
```

- One call adds **one month** (`"months":1`, the default) or **one year** (`"months":12`), with the same rules as an online payment: a running month is extended, a stopped client
  restarts today. For three months, record three payments with different references (`RECEIPT-0042-1`, `-2`, `-3`).
- The same reference for the same client is only counted once (`409`, `duplicate_event`).
- The client can pay online next time without any change.
- Clients billed by Stripe or Paystack are refused (`subscription_mismatch`).

## Clients with no recorded payment

A client created as "Paid: active for one month" has one month from the day it is created. Then it is treated like a
mobile-money client: a reminder before the end, replies stop at the end, and `past_due` 3 days later.
