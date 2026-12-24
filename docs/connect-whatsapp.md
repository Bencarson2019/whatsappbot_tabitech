# Connect WhatsApp in a few clicks

`https://<your domain>/connect` lets a client's **owner** link their own WhatsApp number: they press one button, log in to
Facebook in Meta's window, choose their business and number, and the bot is connected. This is Meta's **Embedded Signup**.
French and English, phone and computer. Needs `db/17_connect_whatsapp.sql`.

It is off until Meta has approved Tabitech and the two settings below are in the environment file. Until then the page
tells clients to contact Tabitech, and you connect numbers by hand
([per-tenant-whatsapp-tokens.md](per-tenant-whatsapp-tokens.md)).

## What Tabitech must get from Meta

Checked against Meta's documentation in December 2026. Do these in order; only Meta decides how long each takes.

1. **Meta app** of type Business with the WhatsApp use case, connected to Tabitech's business portfolio
   ([DEPLOY.md step 10](../DEPLOY.md#10-meta-whatsapp-setup)).
2. **Business verification** of Tabitech: [Security Centre](https://business.facebook.com/settings/security). Legal name,
   address, phone, email and website must match the registration documents.
3. **Tech Provider and App Review.** In the app dashboard, WhatsApp, start the **Tech Provider** onboarding without a
   partner. Ask for **advanced access** to:
   - `whatsapp_business_messaging`: video of a message sent from the app and arriving in WhatsApp;
   - `whatsapp_business_management`: video of creating a message template.

   The bot does not have to be online for this: Meta also accepts a screen recording of an API call that sends the message,
   and of a template being created in WhatsApp Manager. The app also needs an icon, a category and a privacy policy page.

The separate **Access Verification** form is [no longer required](https://developers.facebook.com/blog/post/2026/10/09/retiring-access-verification-for-tech-provider-apps/)
(October 2026). Meta's Embedded Signup overview still mentions it; if the dashboard asks for it, fill it in.

Limits: 10 new clients in any 7 days, then 200 once Meta has approved everything above.

## Settings in the Meta app

1. **Facebook Login for Business > Settings:** Client OAuth login, Web OAuth login, Enforce HTTPS, Embedded Browser OAuth
   login, Strict mode for redirect URIs and Login with the JavaScript SDK on **Yes**. Add `https://<your domain>` to
   Allowed domains and `https://<your domain>/connect` to Valid OAuth redirect URIs.
2. **Facebook Login for Business > Configurations > Create:** variation **WhatsApp Embedded Signup**, WhatsApp accounts
   only, the two permissions above, token type **system user**. Choose a token that **never expires** if the form offers it.
   Do not start from the template with "60 Expiration Token" in its name: those clients must reconnect every 60 days.
3. **WhatsApp > Configuration > Webhook fields:** `account_update` as well as `messages` and `user_preferences`.

Then in `/etc/whatsappbot/app.env`, and restart:

```ini
META_APP_ID=<App ID, App settings > Basic>
META_SIGNUP_CONFIG_ID=<Configuration ID from step 2>
```

`META_APP_SECRET` and `WA_TOKEN_KEYS` must be set too. The log says `connect WhatsApp in a few clicks: on`.

**First real test:** connect a number of your own as a test client before sending anyone to the page. The tests in this
repository use a fake Meta; the real window has not been tried.

## Add a client

1. `/onboarding`: leave both number fields empty. A free trial starts now, so do this when the client is ready to connect.
2. `/portal`: create the owner's login and send them the link.
3. The owner signs in. The inbox shows "Your WhatsApp number is not connected yet"; the page is also under **Settings**.
4. The owner adds their bank card in WhatsApp Manager. Meta charges the client directly; we never see the card.

The number must not be in use in the WhatsApp or WhatsApp Business app. Meta also has a mode where a number stays in the
WhatsApp Business app next to the bot ("coexistence"). It is not switched on here: the bot would have to read the messages
the owner sends from the phone, or both would answer the same customer.

## What clients can see

| Shown | Meaning |
|---|---|
| Connected | Registered with Meta, and its messages reach this server |
| Not finished | Saved, but a last step failed. **Finish** repeats it, and asks for the number's PIN if it already had one |
| Access lost | The client removed our access, or it expired. Reconnecting repairs it |
| Status unknown | Meta did not answer |
| Set up by Tabitech | Connected by hand without an account id, so there is nothing to check |

Refused, with a message to contact Tabitech: a number another client already uses, a number you switched off
(`is_active = FALSE`), and a number in a different WhatsApp account from the client's current one (one token serves all of a
client's numbers). Also refused: a number more than the plan includes (`docs/several-numbers.md`).

## How it is protected

- Only the **owner** can open or use it. The client comes from the session, never from the request.
- The ids sent by the browser are only used if the token Meta gives **us** for the one-time code can open them.
- The token never reaches the browser or the logs. It is encrypted like every other client token.
- The app cannot write the number and token tables. It calls `connect_current_tenant_whatsapp()`, which only works for the
  client set for that transaction and never takes a number from another client.
- `/connect` is the only page allowed to load a script from outside: Meta's own (`connect.facebook.net`).
- `tests/integration/connect-whatsapp.pg.test.js` checks all this with two clients on a real database.

## API (`/api/inbox`, owner session)

| Method and path | Purpose |
|---|---|
| `GET /whatsapp` | Numbers with their state at Meta, and the public ids the signup window needs |
| `POST /whatsapp/connect` | `{ code, waba_id, phone_number_id }`: token, checks, save, webhooks, registration |
| `POST /whatsapp/finish` | `{ phone_number_id, pin? }`: repeats webhooks and registration |
| `POST /whatsapp/number` | `{ phone_number_id, label, main }`: names a number, or makes it the main one |

Meta's pages: [Embedded Signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation/),
[Tech Provider](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers),
[after signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider).
