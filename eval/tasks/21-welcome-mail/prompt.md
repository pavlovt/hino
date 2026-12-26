Mails to new users.

`deps` is `{ deliver(mail: { from: string; to: string[]; subject: string; text: string; html: string }): Promise<void> }`: the only way that a mail goes out. It stands for the mail server, is slow and may reject. `from` and `to` are plain addresses. Mails go through the framework's own way of sending mail, with `deliver` in the place of the mail server.

- `POST /sign-ups` takes `{ email, name }`: an email address, and a name of 1 to 60 characters without line breaks. It answers `201` with `{ id }`, ids counted from 1, without waiting for the mail. The mail comes from `hello@shop.example`, goes to the address, has the subject `Welcome, <name>`, the text `Hello <name>, your account is ready.` and as HTML the same sentence in a `<p>`. The name is what a user has typed: in the HTML it is text and never markup.
- `POST /mail-checks` takes `{ to }`, an email address, sends a mail with the subject `Check` and any text at once, and answers when it is out: `200` with `{ sent: true }`, or `502` when the mail server refused it. What the mail server said is not in the answer.

No address is in a log line.
