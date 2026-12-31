---
test-requirement: unit
---

# held-submission

Seals a submission whose outcome is not known yet, so that a screen can keep it in the tab and the person who sent it can send the same one again.

**This directory does not declare the import ceiling.** Boundaries are declared at an element's root, and the root of the element containing this
directory is [`adapters/`](../../README.md) ([0008](../../../../docs/adr/0008-frontend-responsibility.md)).

## Differences from the Parent

`adapters` declares `integration`, but nothing here goes outside: it reads the session, seals and opens. The verification requirement is
therefore `unit`.

## Modules

| Module | Role |
| --- | --- |
| [`seal.ts`](seal.ts) | Seals and opens one submission, and decides whether its time limit has passed |
| [`held-submission.ts`](held-submission.ts) | The entry point. Compares the person signed in, the operation and its target with what was sealed, and answers what the screen may do |

## How to Hold an Operation

1. Declare the operation in [`model/held-submission/operations.ts`](../../../model/held-submission/operations.ts), with who may send it and whether it has a target.
2. Leave the checks of the operation where they are. **An opened submission is checked again by the Server Action that sends it**: a seal proves who
   sealed the content, not that the content passed any check.

## What to Keep

- **The name of an operation is part of the key a screen keeps it under.** Renaming it makes the submissions already in browsers unreadable
- **When a submission does not open, the answer gives no reason.** Whether the person, the operation, the target or the seal differed is not told
- **Only the time decides what may be removed.** A submission that does not open is never answered as removable
- **The time limit assumes that servers disagree by far less than an hour.** The time is written by the server that seals and compared by the server
  that answers, so a difference moves the 23-hour limit by the same amount. The hour left before the backend forgets the key absorbs a slow clock

## Related ADRs

- [0083](../../../../docs/adr/0083-submission-record.md) — The time limit shared with the submission record
- [0037](../../../../docs/adr/0037-bff-api-integration.md) — The idempotency key a held submission is sent again with
- [0056](../../../../docs/adr/0056-data-classification-cache-boundary.md) — What may be kept where
