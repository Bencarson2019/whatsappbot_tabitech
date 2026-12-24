# Campaigns

`https://<your domain>/campaigns` lets a client's owner and managers send an approved WhatsApp template to the customers
who agreed to receive offers. French and English, phone and computer. It uses the inbox login. Needs `db/16_campaigns.sql` and `db/19_campaign_pictures.sql`.

## What a client needs

- **Their own WhatsApp Business Account with a bank card**, saved with its WABA ID (`docs/per-tenant-whatsapp-tokens.md`).
  Meta charges that card for each delivered marketing message; Tabitech pays nothing. The token needs
  `whatsapp_business_management` as well as `whatsapp_business_messaging`.
- **A plan that includes campaigns** (`CAMPAIGN_PLANS`, default `growth,pro,custom`) and a subscription that is active or
  in its trial. Campaigns stop while a payment is due and continue after it.
- In the Meta app, the webhook field **`user_preferences`** subscribed next to `messages`, so that a stop chosen inside
  WhatsApp reaches the bot.

| Variable | Default | Meaning |
|---|---|---|
| `CAMPAIGN_PLANS` | `growth,pro,custom` | Plans with campaigns |
| `CAMPAIGN_HOURS` | `8-20` | Sending hours, Cameroon time |
| `CAMPAIGN_PRICE_XAF` | none | Price per marketing message, for the estimate shown before sending. Check Meta's price list |

## Consent

A campaign only goes to contacts marked **accepts offers**. Writing to the business is not consent.

- **Yes** comes from an import (the manager must say how people agreed) or from staff in a conversation (with how the
  customer said it).
- **No** comes from the customer writing just `STOP`, `ARRÊTER`, `DÉSABONNER` or similar, tapping **Stop offres / Stop
  offers** under an offer, stopping offers inside WhatsApp, or from staff. The customer gets a short confirmation in both
  languages. The AI is not called and the bot still answers their other messages.
- An import never brings back someone who refused. `START` from that customer does.
- Every change is kept in `wa_consent_events` with its source, date and person. The app can add to it, not change it.

## Sending

1. The list of people is fixed when the campaign is saved. Consent is checked again just before each message.
2. The app sends in small batches, sharing time between clients, within `CAMPAIGN_HOURS` and Meta's limit on how many
   different people the business may write to in 24 hours (read from Meta at launch; 250 if it cannot be read). The rest
   waits for the next day.
3. Nobody gets the same campaign twice. If the connection drops during a send, the message is **not confirmed** and is not
   sent again.
4. Temporary refusals are tried again, up to 5 times. A number that cannot receive is a failure for that person only.
5. Problems that concern everyone **pause** the campaign: card refused (131042), template paused or refused (1320xx),
   account limited by WhatsApp (131048, 131031, 368, 131064), access lost (190), sending number switched off. After **Resume**, people refused for one of
   these reasons get the message.

Campaign messages appear in each customer's conversation, but do not move it to the top of the inbox until the customer
answers. When they do, the bot knows which offer they are answering. Campaigns do not use the AI quota; the replies do.

## Templates

Managers write a template on the page and send it to WhatsApp for approval, or use one made in WhatsApp Manager. Offers
always get a stop button. Fields (`{{1}}`) are filled with the customer's name, a column of the imported file, or a fixed
text. A template can also have:

- **A picture** at the top (JPG or PNG, 5 MB). It is stored with the client's data and used for every campaign with that template, unless
  the manager picks another one for a campaign. Meta deletes its own copy after 30 days, so the app uploads it again when needed.
  Submitting such a template needs `META_APP_ID` (see `docs/connect-whatsapp.md`), because Meta wants a sample picture through our app.
  Without it, a picture template made in WhatsApp Manager still works.
- **A button that opens a page**: a fixed `https` address.

### Written by the AI

**Write with AI** on the template form turns a short description into a name, a type, a text with its examples, and a footer, in French or
English. It only fills in the form: a manager reads it, changes it and sends it to WhatsApp. The AI is told not to invent prices or dates and
to refuse subjects WhatsApp forbids. A draft that WhatsApp's rules on fields would refuse is written again once. Each draft counts as one AI
reply of the client's plan, given back when nothing was written; at most 20 tries an hour per client. It uses `ANTHROPIC_MODEL`.
Only the client's business name and the description are sent to Claude.

Not supported yet: video and document headers, links with variables, special buttons; those templates are listed but cannot be used.

## Results

Each campaign shows how many messages were sent, received, read and failed, how many people **replied** and how many **refused offers**.
A reply is the first message from a person within 7 days of the campaign, counted for the last campaign they got. Refusing offers in
the conversation is counted apart, not as a reply. A stop chosen in WhatsApp's own settings is recorded, but not counted here. "Read" is a
minimum: customers can switch read receipts off.

## Link and QR code

The **Link, QR code and button** tab works on every plan. It makes a `https://wa.me/...` link to the client's number, with a first message already
written if wanted, a QR code, and an A5 poster in French and English to print. Nothing is stored. A first message that is one of
the chatbot's words starts the chatbot.

### Button for the client's website

The same tab gives one line of code to paste into the client's own website. It loads `public/chat-button.js`, which shows a WhatsApp button
in a corner of the page, in French or English (the page's language, or a fixed one). On a phone only the icon shows. The number and the first
message are in the pasted line itself, so nothing is stored or looked up here, and a client who changes number pastes a new line. The button
sets no cookie and does not track visitors. It opens WhatsApp; it is not a chat window inside the website. A website with a strict
security policy (CSP) must allow scripts from this server. If this server is down, the button is missing but the website is not affected.

## Contacts file

CSV with `;`, `,` or tabs, at most 5,000 rows and about 1.5 MB. A phone column is required; a 9-digit Cameroon number gets
`237`, other numbers need their country code. Up to 10 extra columns are kept for use in messages.

## Keeping clients apart

Same rules as the inbox (`docs/inbox.md`): client from the session, forced row-level security, composite keys.
`claim_campaign_recipients()` is the only cross-client part. It returns ids only, and each message is then prepared under
its own client's context. `tests/integration/campaigns.pg.test.js` checks this with two clients.

## Not in this phase

Showing which click-to-WhatsApp ad a customer came from.
