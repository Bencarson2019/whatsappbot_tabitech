# If there is a security breach

Work through the steps in order. Write down the time of everything you see and do, starting now.

**Treat it as a breach when** a client reports seeing someone else's data, a secret has leaked, an audit line or an SSH
login is not yours, or messages were sent that nobody wrote.

## 1. Contain it (first 15 minutes)

Pick the smallest step that stops the damage:

| Situation | Do this |
| --- | --- |
| Admin token leaked | Put a new `ADMIN_API_TOKEN` in `/etc/whatsappbot/app.env` (or remove the line to switch the admin pages off), then `sudo systemctl restart whatsappbot` |
| One client affected | Stop that client's bot: `UPDATE wa_phone_numbers SET is_active = FALSE WHERE tenant_id = '<ID>';` |
| Client data visible to another client, or cause unknown | `sudo systemctl stop whatsappbot whatsappbot-retry` |
| Someone is on the server | In hPanel, firewall everything except your own address. Don't wipe or reinstall yet |
| GitHub account or deploy key | Set the variable `DEPLOY_ENABLED` to `false` and remove the key from `/home/wadeploy/.ssh/authorized_keys` |

While the app is stopped Meta retries webhooks for a while, so a short stop loses few messages.

## 2. Save the evidence (before changing more)

```bash
sudo -i     # stay root for this block
install -d -m 700 /root/incident && cd /root/incident
journalctl --since "-14 days" -o cat > app.log
cp -a /var/log/caddy /var/log/auth.log* /var/log/postgresql .
sudo -u postgres pg_dump -d whatsappbot -Fc > incident.dump
last -Faiw > logins.txt
```

Take a Hostinger snapshot too. These files hold customer data: keep them off chat and email.

## 3. Replace the secrets

Replace the ones that may be exposed. If someone was on the server, or you can't tell, replace all of them.

| Secret | Where to replace it |
| --- | --- |
| `META_APP_SECRET` | Meta app → App settings → Basic → Reset |
| `WHATSAPP_TOKEN` | Meta Business settings → System users → revoke tokens, generate a new one |
| Clients' own WhatsApp tokens | Each client revokes theirs in their Meta Business settings; store the new one ([guide](per-tenant-whatsapp-tokens.md)) |
| `WA_TOKEN_KEYS` | Add a new key first in the list, re-encrypt, then drop the old one ([guide](per-tenant-whatsapp-tokens.md)). If the old key leaked, the client tokens leaked with it |
| `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY` | Delete the key in the provider's console, create a new one, check usage |
| Stripe, Paystack, Flutterwave, Tranzak | Roll the API key and the webhook secret in each dashboard |
| `ADMIN_API_TOKEN`, `PAY_LINK_SECRET`, `WHATSAPP_VERIFY_TOKEN` | `openssl rand -hex 32`. Changing `PAY_LINK_SECRET` breaks payment links already sent |
| Database passwords | `\password <role>` for each login, rebuild PgBouncer's `userlist.txt` (DEPLOY.md step 6), update `app.env` |
| SSH and deploy keys | New key pairs; clean every `authorized_keys` |
| GitHub, Meta, Hostinger and email accounts | New password, two-step login on, sign out other sessions |

Then `sudo systemctl restart whatsappbot whatsappbot-retry`.

## 4. Find out what was reached

```bash
grep '"security_event"\|"audit"' app.log | less     # who tried, who got in, what they changed
```

```sql
-- As postgres. Clients, contacts and messages that could have been seen in the period
SELECT t.business_name, count(DISTINCT m.contact_id) AS people, count(*) AS messages
FROM wa_messages m JOIN tenants t ON t.id = m.tenant_id
WHERE m.created_at BETWEEN '<FROM>' AND '<TO>' GROUP BY 1 ORDER BY 3 DESC;

-- Is the separation between clients still in place? Every row must be t / t
SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
WHERE relname IN ('tenants','wa_contacts','wa_messages','wa_dead_letters','billing_notifications','billing_events','tenant_wa_credentials');

-- Roles that can see across clients. Expect wa_admin, wa_billing_owner, wa_dlq_owner, wa_maintenance and postgres only
SELECT rolname FROM pg_roles WHERE rolbypassrls OR rolsuper;
```

## 5. Tell the people affected

Cameroon's personal data law (No. 2024/017 of 23 December 2024) has applied since 23 June 2026. According to a
[published review](https://techhiveadvisory.africa/insights/operationalising-cameroons-data-protection-law-a-review-of-key-provisions-and-impacts),
its article 22 requires breaches to be reported to the data protection authority and to the people affected, by both
the business that owns the data (your client) and the company that handles it for them (Tabitech). It found no clear
deadline or minimum severity, so plan to report **at once**. Have a lawyer confirm the current rules and whom to write to:
this page is not legal advice, and other countries' laws may apply to clients or customers there.

1. **Clients affected**, by phone and then in writing, the same day.
2. **The authority**, through your lawyer.
3. **Meta**, if WhatsApp tokens or data were involved, and the **payment provider** if billing was.
4. **The people whose messages were exposed**, agreed with the client.

> On <DATE> at <TIME> we found that <WHAT HAPPENED>. The information concerned is <WHAT DATA>, for about <NUMBER> people,
> between <FROM> and <TO>. We stopped it at <TIME> and have <WHAT WAS DONE>. We advise you to <ACTION>.
> Contact: William Tabi, +237 675 611 846, william@tabitech.org.

Say only what you know. Don't guess at the cause or the numbers.

## 6. Recover and learn

- If someone was on the server, build a **new** VPS from DEPLOY.md and restore a backup from before the break-in.
- Fix the cause and add a test that fails without the fix.
- Run the smoke test and go-live checklist (DEPLOY.md steps 14 and 15), then start the bot again.
- Within a week, write one page: what happened, when, why, and what changed.
