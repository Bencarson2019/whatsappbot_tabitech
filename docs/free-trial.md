# 14-day free trial

Run `db/11_free_trial_end.sql` after `07` and `08`. Nothing to configure: it uses the hourly `wa_billing_rollover`
pg_cron job from `db/07`.

## What happens

1. **Start.** A client created with status `trialing` (onboarding form: "14-day free trial"; API:
   `"subscription_status":"trialing"`) gets `trial_ends_at` = now + 14 days. The onboarding response shows the date.
   Clients created as `active` have no trial. The API still defaults to `active` when no status is sent.
2. **During the trial.** The AI-reply quota of the client's plan covers the whole trial; it does not reset on the 1st
   of the month.
3. **End without a payment.** AI replies stop exactly at `trial_ends_at`. At the next hourly run the client becomes
   `past_due`, and the usual past-due WhatsApp notice with the Pay now link is queued (then every 72 hours while unpaid).
   Clients without `billing_contact_wa_id` get no notice.
4. **Payment, during or after the trial.** The client becomes `active` and a full month starts at the payment.
   Unused trial days are not added.

The trial covers the monthly plan only, not the one-time Meta/WhatsApp setup fee or Meta's own message fees, which the
client pays to Meta directly.

There is no grace period after a trial. The 3-day grace for paying clients only delays the notice, and they get a
reminder 3 days before; a trial has no reminder, so its notice is sent straight away.

## Managing trials (as `postgres`)

```sql
-- Trials and when they end
SELECT id, business_name, trial_ends_at FROM tenants WHERE subscription_status = 'trialing' ORDER BY trial_ends_at;

-- Extend a running trial, or give a finished one more time (replies resume at once)
UPDATE tenants SET subscription_status = 'trialing', trial_ends_at = NOW() + INTERVAL '7 days', updated_at = NOW()
WHERE id = '<TENANT_ID>' AND subscription_status IN ('trialing', 'past_due');
```

Never edit `billing_period_end` of a trial: it follows `trial_ends_at`. Setting an ended trial back to `trialing` without
a new `trial_ends_at` does not restart it.

To change the length for new trials, edit `c_trial` in `db/11_free_trial_end.sql` and run the file again (and update
the form label). Running `03` or `07` again brings back an older rollover in which trials never end; run `11`, then `14`, after them.

When `11` is first installed, trials that already exist end 14 days after the client was created, or 3 days after the
migration if that is later.

## Not covered

Since `db/14_billing_fixes.sql`, a client created as `active` gets one month, then needs a payment like everyone else.
Record cash with [manual-payments.md](manual-payments.md).
