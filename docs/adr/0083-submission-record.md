# Recording a Submission That Must Not Go Through Twice

A submission that must not go through twice is recorded in the browser **before it is sent**, so that a person who lost the screen can still settle it under the same key. [0037](0037-bff-api-integration.md) owns the key and the automatic retry of one request; this ADR owns what remains when the screen that held the key is gone.

## Status

Accepted

## Context

The screen creates and holds the idempotency key. Reopening the screen or signing in again therefore loses it. If the earlier submission went through and its response never arrived, the next submission goes out under a new key, and the receiver treats it as a new operation. The receiver cannot tell the two apart; only the side that sent them can.

Recording cannot wait until something goes wrong. When a response is cut off, no code on this side runs that could record it. A response can also be cut off after its headers arrived, so clearing a record in the same response that carries the result loses the record without the result being seen.

## Decision

### 1. Which operations are recorded

An operation is recorded when both hold:

- Going through twice moves money or value twice
- The receiver has no means other than the key to refuse the second one

An operation that sends an absolute value, or one whose second submission the receiver refuses by its own state, is not recorded. An operation that is not recorded but carries an idempotency key keeps its submission, sealed, in the tab until the outcome is known ([0056](0056-data-classification-cache-boundary.md)). It is lost with the tab, so it does not replace a record.

### 2. Record first, then send

A submission takes two steps. The first writes a record into a sealed cookie: the key, the content, a value that matches the person, and the time. The second sends to the receiver, and only when the record written by that first step has come back from the browser. When content is large and can be rebuilt from its source, the record holds a digest of it instead; a resend rebuilds the content and stops if the digest differs. Words that the person saw when sending, such as a name, can be kept to show the content again. They go into a cookie of their own, written once, used only while that record is there, and expiring with it. They are never sent to the receiver. When space runs out they are dropped before anything else, and whether to send is decided without them.

### 3. Records are added, never rewritten

"Sent", "went through", "shown" and "ended" are separate cookies, and the state of an operation is read from the set that is present. Every attempt to send has a cookie of its own name. A response only adds what it established and removes what it read, so responses that arrive in another order lead to the same readable state. What may differ is a leftover cookie that another one already covers. A late response can remove the record of its own attempt, never that of a later one.

While a person has an operation that was sent or went through and has not been shown or ended, a new submission of that operation is stopped. When two such operations of the same person stand side by side, neither is sent or resent, and the person can only end them: at most one of them has reached the receiver, and which one is not known. The same holds for the one that is left after the other has been shown.

### 4. An open outcome is settled under the same key and content

The resend happens only when the person asks for it, for the record that the screen shows to that person. When the record or the person has changed since, nothing is sent. It may make the operation go through now, and the screen says so. Where going through reaches every user the operation covers, the screen also shows the recorded content before the resend, and when that content cannot be read, the resend is neither offered nor sent. From 23 hours after the record was first made, 23 hours included, nothing is sent under the old key: the receiver promises to remember a key for 24 hours, and the resend has to arrive within that. The person can also end the record after checking elsewhere.

### 5. A success is cleared after the screen has shown it

The response that reports success adds "went through". The screen that showed the success, or showed that an earlier operation went through, then reports it, and that operation becomes "shown". It reports only while every line of that message's heading is in view and the person has not moved to another screen. When that cannot be told, nothing is reported, and the person is told once more the next time. The report is accepted only with proof that the operation went through: the "went through" record itself, or a sealed proof that the response carrying the success handed to the screen. The report goes to a Route Handler at a fixed URL: a Server Action called after moving to another page is forwarded, and the forwarded response drops its cookies. A refusal removes a record only when it answers the first attempt and no try within that attempt left the outcome open.

### 6. An operation can also stop an outdated screen

Decision 3 ends when the success has been shown. Where a second success reaches every user, or takes the person's money, a screen opened before that success is stopped as well. "Shown" leaves a mark for each success. A screen sends the marks that were present when it was rendered, together with those of the operations its own tab has shown or is sending at that moment. An operation whose submission ended without a success being shown is not among them, because another tab may settle it later. When the browser holds a mark that is not among them, nothing is sent, and the screen asks whether to go on. Going on is accepted for the marks the screen knew and those the stopping reply showed, for both steps of the submission; another success stops the screen again. A mark carries neither the content nor the outcome. When the browser holds no mark, or only marks of another person, the screen is not stopped.

### 7. Only the person who sent it sees it

A person is identified by the issuer and the subject verified at sign-in. When they cannot be determined for a signed-in person, nothing is sent. A record or a mark of someone else is treated as absent, and no reply or screen tells that it exists. The reply to that person carries the recorded content only while the operation is "sent", and only for an operation whose screen shows it. When another person sends the same operation, or needs the space for the record of another one, the earlier person's records are removed, and the marks are replaced once that person has seen a success. Signing out removes none of them. "Sent", "went through" and "ended" expire 30 days after the submission was first recorded, and resending does not extend that. A mark expires 30 days after the success was shown. 30 days is a chosen value with no technical ground.

## Consequences

- Every recorded submission costs one more round trip before it goes through, and one report after the success is shown
- These still go through twice: ending the record without checking, or after checking a place that does not yet show an operation still in progress; submitting again after being told that the earlier one went through; losing the cookies, by deletion, expiry or another person's submission; using another browser or device; an earlier version of the application receiving the submission during a rollout; and, for an operation outside Decision 6, submitting again from a screen opened before the success
- A sealed record can stay on a shared device for up to 30 days

## Rejected Alternatives

| Option | Reason |
| --- | --- |
| **Recording only once the outcome is known to be open** | A response that never arrives leaves no record |
| **Clearing the record in the response that carries the result** | When the body is cut off after the headers, the record is gone and the result was never seen |
| **One cookie per operation, rewritten as its state changes** | Responses can arrive in another order, and a late one restores an earlier state or removes a later attempt |
| **Stopping and explaining, without a resend** | Some operations have no screen on which the person could check |
| **Comparing times to find an outdated screen** | The clocks of the browser and the server differ, and a page can be rendered before a success and shown after it |
| **Asking the receiver for the outcome** | The contract has no such operation. If it gains one, it replaces the way Decision 4 settles an outcome |

## Prohibitions

- ❌ Sending an operation that Decision 1 covers without its record (Enforcement: the API function takes a value that only the record can create, so a call without it does not compile, and `src/adapters/server/submission-record/submission-record.test.ts` rejects a send whose record is missing. Whether an operation is covered is Prose — **not mechanizable**. It is decided by what the operation does)
- ❌ Clearing a record before the screen has shown the outcome (Enforcement: `src/app/api/submissions/shown/route.test.ts` fixes that a success is cleared only by a report with proof. When the screen sends the report is Prose — **partly mechanizable**. The test of the shared hook fixes it for screens that use the hook)
- ❌ Showing, or acting on, a record or a mark of another person (Enforcement: `src/adapters/server/submission-record/submission-record.test.ts` changes the person and expects no record in the reply and nothing sent)
- ❌ Writing a different content under a name already used, or extending the 23 hours or the 30 days on a resend (Enforcement: `src/adapters/server/submission-record/record-state.test.ts` applies the responses in every order up to a fixed number of steps and compares the readable state, and compares the times before and after)
- ❌ Stopping a submission without offering a way out (Enforcement: Prose — **partly mechanizable**. The test of the shared notice fixes the way out for each reason. Whether a screen renders the notice is not checked)

## Related ADRs

- [0022](0022-middleware-policy.md) — returning to the screen after signing in
- [0033](0033-form-mutation-ux.md) — the submission mechanism the two steps ride on
- [0037](0037-bff-api-integration.md) — the idempotency key and the automatic retry
- [0045](0045-auth-frontend-seam.md) — the session boundary that supplies the verified person
- [0056](0056-data-classification-cache-boundary.md) — keeping values bound to a person out of shared areas
