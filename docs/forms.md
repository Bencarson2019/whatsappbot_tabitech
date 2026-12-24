# Forms inside WhatsApp

A client builds a form on `/automation`, tab **Forms** (owners and managers). The customer fills it in without leaving the
chat. French and English. Needs `db/21_forms.sql`.

## What it needs

- The client's **own WhatsApp Business account** (forms live in that account). All plans.
- Meta may ask the business to be **verified** before a form can be published, and can block an account that has a quality
  problem. Meta's own message is shown on the page when it refuses.
- Meta webhook field `messages` (already needed by the bot).

## How it works

- A form has up to 15 questions: short text, long text, number, phone, email, date, one choice or several choices.
- **Publish** creates it at Meta as a "Flow" (one screen, no server of ours is called while it is open) and publishes it.
  If Meta refuses it, the draft is removed.
- A published form cannot be changed, here or at Meta. **Copy** starts a new one from it.
- It is sent by a **Send a form** block of the chatbot builder, or by a colleague from a conversation (▤ button). Both only
  work within 24 hours of the customer's last message. Sending a form outside that time needs a template, not built.
- When it is filled in, the answers are kept, shown in the conversation, and the customer gets the form's thank-you message.
  A chatbot then goes on to the next block. While a colleague has the chat, no thank-you is sent.
- **Download (Excel)** gives up to 10,000 answers. Text that looks like a formula is made harmless.
- With a Pabbly Connect address set, each answer is also sent there as `form_filled`.
- **Delete** removes the form and its answers, and retires it at Meta so old messages no longer open it.

Do not use forms for passwords, codes or card numbers: Meta forbids it, and nothing here is built for them.

## Not tested

Real Meta: the calls follow Meta's documentation (Flow JSON 7.3, December 2026) and were tested against a fake. Publish one
form and fill it in from a real phone before offering it to clients.
