# Several WhatsApp numbers per client

A client can use several WhatsApp numbers with the same bot, for example one for sales and one for customer service. All
messages arrive in the same inbox. Needs `db/24_several_numbers.sql`.

| Plan | Numbers included |
| --- | --- |
| Starter | 2 |
| Growth | 4 |
| Pro, custom | 25 |

They are part of the plan's price: nothing is charged per extra number. The monthly AI replies are **shared** by all the
client's numbers. The figures live in `wa_number_limit()` (`db/24`) and are also shown in `public/help.html`.

- The database refuses a number too many, however it is added.
- A client that moves to a smaller plan keeps every number it has. It cannot add one, or switch one back on, until it is
  below the limit.
- **Meta has its own limit**: 2 numbers for a new business, raised to 20 once the business is verified or may message 2,000
  people ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers/)).
  Above 20, ask Meta.
- All numbers of a client must be in the same WhatsApp Business Account, because one token serves them all.

## Which number a message leaves from

| Message | Number |
| --- | --- |
| The bot, staff in the inbox, forms, orders, payment links | The one the customer last wrote to. WhatsApp's 24 hours count per number |
| Campaign, and its test message | The one chosen in the campaign; the main one is offered first |
| Follow-up | The one the customer last wrote to. If it was switched off, a template leaves from the main number, a plain text is left out |

Other rules:

- A customer who writes to two numbers of the same client is **one conversation**. The inbox shows where it moved from one
  number to the other, and which number the next reply leaves from.
- A chatbot answers on every number, or only on the one chosen in its **Start** block. One made for a number goes before
  one for all numbers. "First message" and open menus count per number.
- The AI is told which named number the customer wrote to, so a name such as "Sales" helps it. It uses the same
  instructions and documents on every number.
- A number that is switched off receives and sends nothing. Its history stays, staff see why a reply is refused, and a
  running campaign from it is paused.

## Adding a number

**By the client**, once connecting online is available: `/connect`, **Add a number or reconnect**
(`docs/connect-whatsapp.md`). The owner also names the numbers there and picks the main one.

**By Tabitech:**

1. In the client's WhatsApp Manager, add the number to the **same** WhatsApp Business Account and register it
   (`docs/per-tenant-whatsapp-tokens.md`). Copy its **phone number ID**.
2. On `/portal`, enter the tenant UUID and your admin token, then the phone number ID, the number and a name. Press
   **Add number**. It is refused when the client's token cannot open it, or when the plan is full.
3. Write to it from another phone. The conversation shows the number's name in the client's inbox.

**Switch off** on the same page stops a number and frees its place.

| Admin route | What it does |
| --- | --- |
| `GET /api/admin/tenants/:id/phone-numbers` | The plan's limit and the numbers |
| `POST /api/admin/tenants/:id/phone-numbers` | `{ phone_number_id, display_phone_number, label? }` |
| `PATCH /api/admin/tenants/:id/phone-numbers/:phone_number_id` | `{ label?, is_active? }` |

## Separation between clients

The app cannot read or write `wa_phone_numbers`. `current_tenant_numbers()` and `update_current_tenant_number()` only work
for the client set for the transaction, which comes from the session. Tested in
`tests/integration/several-numbers.pg.test.js` and `connect-whatsapp.pg.test.js`, with a fake Meta.
