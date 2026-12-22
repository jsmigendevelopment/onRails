# Features

Every row names its originator, so whose idea it was is never lost.

| Feature | What it does, in plain words | Priority | Originator | Status |
|---|---|---|---|---|
|  |  | must / later / not now | person / AI / default | idea / planned / built |

**Priority:** **must** = in the MVP or first release; **later** = wanted after the MVP; **not now** = parked on purpose.

## The demo

The steps the person takes to see the core work, in order. One action and what they see, per step.

1. 

## Trace to the demo

Every **must** names the demo step it serves and what breaks there without it. Nothing breaks? It isn't a must: park it as **later** or **not now**, and keep its Originator with the words it came from.

| Feature | Demo step | Breaks without it |
|---|---|---|
|  | 1 | Step 1:  |

## Worked example

Disposable: delete this section once the rows above are filled. Pitch: "Save Buy milk and find it again after reopening. Sharing can wait."

Demo:

1. Type "Buy milk" and save it.
2. Close the app and open it again.
3. See "Buy milk" in the list and open it.

| Feature | What it does, in plain words | Priority | Originator | Status |
|---|---|---|---|---|
| Capture | Type a note and save it | must | person | planned |
| Reopen | Saved notes are still there after the app is closed and opened | must | person | planned |
| Sharing | Send a note to someone else | later | person: "Sharing can wait." | idea |

| Feature | Demo step | Breaks without it |
|---|---|---|
| Capture | 1 | Step 1: nothing is saved, so steps 2 and 3 have no note to find |
| Reopen | 3 | Step 3: after step 2 the list is empty and "Buy milk" is gone |
| Sharing | none | No step: parked as later, origin kept in its Originator |

## Floor checklist

Decisions people forget. Each needs an answer or a recorded default.

| Floor item | Decision | Chosen or default |
|---|---|---|
| Sign-up and sign-in |  |  |
| Password reset / account recovery |  |  |
| Who can see, change or delete what |  |  |
| Personal data stored, and how it's deleted |  |  |
| Children or age limits |  |  |
| Money: payments, refunds, taxes |  |  |
| Accessibility |  |  |
| What happens offline or on a bad connection |  |  |
