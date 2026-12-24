# Catalogue, orders, payments and ads

`/automation`, tab **Sales** (owners and managers). French and English. All plans. Needs `db/22_sales.sql` and
`db/23_ad_source.sql`.

## Catalogue

The client builds the catalogue in Meta's WhatsApp Manager (or Commerce Manager), connects it to their number, then ticks
**My number has a WhatsApp catalogue**. A colleague can then send it from a conversation (▤ button), and the chatbot
builder gets a **Send the catalogue** block. Both only work within 24 hours of the customer's last message.

When a customer sends a cart, it is stored as an order, shown in the conversation and in the Sales tab, and answered with
the total and how to pay. Product names are asked of Meta; the product codes are shown if it will not give them. No answer
goes out while a colleague has the chat or the client's subscription is not running.

## Payments

The money goes from the customer straight to the client's own account. It never passes through Tabitech.

| Way of paying | What the customer gets |
|---|---|
| A colleague says how | The total, and that the team will follow up |
| Instructions | The total and the client's text, for example a Mobile Money number. A colleague presses **Mark as paid** |
| Tranzak link | A payment link on the client's own Tranzak account (FCFA only) |

- Only the **owner** can change these settings.
- The Tranzak secret key is stored encrypted with `WA_TOKEN_KEYS` and is never sent back to a page. Links also need
  `PUBLIC_BASE_URL` (the payer comes back to `/paid`). `TRANZAK_API_BASE` points all accounts at the sandbox for trials.
- An order is marked paid only after the server asks Tranzak and the amount, currency and reference match. It asks every
  few minutes, less and less often, for 48 hours. A link paid later than that is not noticed: use **Mark as paid**.
- One order has one link, so sending it again cannot make the customer pay twice.
- **Cancel** does not switch off a link already sent. If it is paid anyway, the order shows as paid.
- A colleague can also ask for any amount from 100 to 5,000,000 FCFA from a conversation.
- With a Pabbly Connect address set, `order_new` (catalogue orders) and `order_paid` are sent there.

## Ads

When a customer starts writing by tapping a Facebook or Instagram "click to WhatsApp" ad, Meta says which one. The
conversation shows it, and the Sales tab counts customers per ad and how many of them then paid. Nothing is needed from
the client, and no spend or click figures are read from Meta.

## Not tested

Real Meta (catalogue messages, orders, ad details) and real Tranzak: the calls follow their documentation (December 2026)
and were tested against fakes. Place one order, pay one small link and tap one ad from a real phone first.
