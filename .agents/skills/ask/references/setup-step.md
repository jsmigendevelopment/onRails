# Setup step for you

Load when the person must act outside the repo: make an account, paste a key into a file, click a dashboard setting, approve a deploy. Put the message in the ask, under the questions or in place of them.

## The message

```text
Setup step for you · <what, in under 8 words> · about <N> minutes

1. Open <exact link, to the page itself, not the home page>.
2. Click <exact button or menu name>.
3. Copy <exact text to copy, in a code block if it's a command or a value you give them>.
4. Paste it into <exact file or prompt>. Never into this chat.

When it worked: <what they'll see, e.g. "the key starts with sk_test_ and the app starts without 'Missing env'">.
Stuck? <the one most likely problem and its fix>.
```

## Rules

- Numbered steps, one action each. Exact links and button names, not "go to settings".
- For a secret value, follow the `secrets` skill's checklist. The person types the value into a file or a hidden prompt, never into chat.
- **A key?** Do every step you can first (`secrets`, "Keys on Full"): open the page, make the key, open where it goes. The step you write holds only the sign-in and the paste.
