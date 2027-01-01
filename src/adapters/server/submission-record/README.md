---
test-requirement: unit
coverage-exclusions:
  - "src/adapters/server/submission-record/recorded-send.fixture.ts"
---

# submission-record

Keeps, in sealed cookies, the record of a submission that must not go through twice. Which operations these are, and why the record works
as it does, is decided by [0083](../../../../docs/adr/0083-submission-record.md).

**This directory does not declare the import ceiling.** Boundaries are declared at an element's root, and the root of the element containing this
directory is [`adapters/`](../../README.md) ([0008](../../../../docs/adr/0008-frontend-responsibility.md)).

## Differences from the Parent

`adapters` declares `integration`, but nothing here goes outside: it reads and writes cookies and hands the sending over to the endpoint of the
operation. The verification requirement is therefore `unit`.

## Modules

| Module | Role |
| --- | --- |
| [`record-state.ts`](record-state.ts) | The rules. From the records that are present, decides whether to send and which records to add and remove. Knows neither cookies nor the clock |
| [`record-cookie.ts`](record-cookie.ts) | Seals records, and the names kept with them, into cookies and reads them back |
| [`completion-proof.ts`](completion-proof.ts) | Seals and opens the proof that a submission went through, for a success shown on another page |
| [`submission-record.ts`](submission-record.ts) | The entry point. Joins the three with the person signed in, and makes the `RecordedSend` an endpoint asks for |

## How to Record an Operation

1. Declare the operation in the app layer with its name, and with whether a success in another tab stops an outdated screen (`stopsOutdated`). When the
   screen shows what was sent, also give `disclosure`: how to tell that the content can be read, and that two contents are the same.
2. Make the endpoint in `server/api` take a `RecordedSend` instead of the key, and pass its `onAttempt` to the request.
3. Write three Server Actions: one that calls `reserve` (or `reserveResend`), one that calls `sendRecorded`, and one that calls `endRecord`. Each
   checks authorization itself.
4. Read the record with `readView` in the route, and hand it to the screen's provider
   ([components](../../../components/README.md#operations)).

## What to Keep

- **The name of an operation is part of the cookie.** Renaming it makes the records already in browsers unreadable, and the submissions they
  hold can no longer be settled
- **A record holds at most 1,000 bytes, and all records together 3,500**, counted as the sealed cookies. Browsers limit one cookie to 4,096 bytes,
  and servers limit the whole header. Content that can grow is replaced by a digest. Names count toward the total but not
  toward the 1,000, and are dropped first when the total is exceeded
- **What a record holds is sealed but stays in the browser for up to 30 days.** Record no secret, and nothing the resend does not
  need except the names (`labels`) that show the content again
- **Only a reply to the person who made the record may carry it**

## Related ADRs

- [0083](../../../../docs/adr/0083-submission-record.md) — What is recorded, when it ends, and which second submissions remain
- [0037](../../../../docs/adr/0037-bff-api-integration.md) — The idempotency key and the automatic retry of one request
- [0056](../../../../docs/adr/0056-data-classification-cache-boundary.md) — What may be kept where
