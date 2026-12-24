# Automation: documents, chatbot builder, follow-ups, sharing chats, Pabbly Connect

Owners and managers set these up on `/automation`, in French or English. Needs `db/18_automation.sql`.

## Who answers a customer

1. **The client's chatbot**, when the message belongs to it: a tapped button, the answer to a question, a choice typed by name or
   number, or one of its words. It is optional and uses no AI reply from the client's quota.
   A client with several numbers can make a chatbot for one of them only (`docs/several-numbers.md`).
2. **The AI**, for everything else. It needs no keywords. It uses the client's instructions and, when they fit the
   question, passages from the client's documents.
3. **A person**, when a menu choice says so, when the AI hands over, or when staff take over in the inbox.

## Documents

PDF, Word (`.docx`), Excel (`.xlsx`) and text files up to 10 MB and 200,000 characters, or text written on the page; 50 per
client. Only the text is kept, not the file. **See what the AI reads** shows it.

- A scanned document is a picture, so it has no text to read. The page says so.
- Up to 6,000 characters of the best-matching passages go with each AI reply, roughly 1,700 extra input tokens. Replies where
  nothing matches cost nothing extra. Check the cost model against real use once clients have documents.
- Matching is by word, without accents, in any language. A question that shares no word with a document will not find it.
- Files are opened in a separate thread with a memory limit and a deadline, so a broken file cannot stop the bot.
- The AI is told that documents are information, not instructions.

## Chatbot builder

On `/builder`, opened from the Chatbot tab, owners and managers drag blocks and join them with lines, with a mouse, a finger or the
keyboard. Words, or a new customer's first message, start the chatbot.

| Block | What it does |
| --- | --- |
| **Start** | The words that start it |
| **Send message** | Sends a text, with up to 10 buttons if wanted (20 letters each; 4 or more show as a list). Without buttons it can go straight on to the next block |
| **Ask a question** | Waits for the answer and keeps it under a name, such as `Area`. Staff see it under **Labels and notes**; messages can repeat it as `{{Area}}`, and campaigns can use it |
| **Condition** | Takes the Yes or No way: an answer contains a word, an answer is already known, the customer has a label, or it is opening time in Cameroon |

Every way out leads to another block, a person, or the AI. Any sent message can also put a label on the customer.

- **Try it** plays the unsaved chatbot in a phone preview, with the bot's own code (`ingress/lib/flows.js`). Nothing is sent or kept.
- A new chatbot is saved switched off.
- At most 40 blocks, and 5 messages in a row without waiting for the customer. Circles that never wait are refused.
- A question or typed choice waits 24 hours; after that, the message is treated as a new one. Whatever the customer types next is taken
  as the answer, except STOP. A voice note or picture is not: the AI answers it.
- `{{name}}` is the customer's WhatsApp name.

**Ready-made menus** exist in French and English for: school, clinic, shop, online shop, hardware store (quincaillerie), real
estate, insurance, interior design, accounting/tax/registration, restaurant, other services, and general. Pick one on
`/automation`, or while adding a client on `/onboarding`. They arrive switched off, so that the client reads them first. The texts are in
`ingress/lib/flow-sets.js`.

**Not offered on purpose:** alcohol, tobacco, medicines and other goods that WhatsApp restricts. Meta allows alcohol
messaging only in a list of countries, and on 2026-12-23 neither Cameroon nor any other African country was on it
([policy](https://whatsappbusiness.com/policy)). A client who sells such goods risks having its number blocked, whatever tool it
uses.

STOP and similar words cannot start a chatbot: they always refuse offers (see [campaigns.md](campaigns.md)).

## Follow-ups

Up to 5 messages that go out by themselves when a customer stops answering the bot, or gets a label. On the same plans as campaigns
(`CAMPAIGN_PLANS`), within the same hours (`CAMPAIGN_HOURS`, Cameroon time).

- They stop when the customer writes back after one of the messages, or refuses offers. If the customer writes before the first
  message, one that starts on silence starts counting again, and one that starts on a label still goes out as planned. While staff handle the chat, they wait.
- The same customer starts the same follow-up at most once in 30 days.
- Free text works only within 24 hours of the customer's last message, so it must be planned within 23 hours. Later messages need
  an approved template and the client's own WhatsApp account, and go only to customers who agreed to offers. A message that is
  not allowed at that moment is left out, not sent late.
- A message whose result is unclear is never sent again.

## Sharing chats

When switched on, a customer who needs a person is given to an available colleague, each in turn. If they do not open the chat within
10 minutes, it goes back to everyone. Each person sets **Available** or **Away** in the inbox; managers can do it for others.

## Pabbly Connect (optional)

The client pastes the webhook address of its Pabbly workflow. Nothing in the bot depends on it. Events: `new_contact`, `needs_person`,
`offers_changed`, `label_added`. The customer's name and number leave our system for Pabbly, and for `needs_person` their last
message too; the page says so.

- Only `https` addresses at the hosts in `EVENT_HOSTS` (default `pabbly.com` and its subdomains) are accepted, and redirects are refused.
- Each request carries `X-WA-Desk-Signature: sha256=<HMAC of the body>` with the client's own key.
- Up to 6 attempts. The last error is shown on the page. The same event can arrive twice; its `id` stays the same.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `EVENT_HOSTS` | `pabbly.com` | Where events may be sent, separated by commas |
| `CAMPAIGN_PLANS`, `CAMPAIGN_HOURS` | `growth,pro,custom`, `8-20` | Also apply to follow-ups |

Caddy must let 10 MB documents through: see the `@files` block in DEPLOY.md.

## Next

Forms are in [forms.md](forms.md); the catalogue, payments and ads in [sales.md](sales.md). The chatbot builder's **Send the
catalogue** block appears once the client says their number has one. Wanted, without a date: pictures in the chatbot, and
reminders for abandoned carts, which need a link to the client's online shop.
