---
test-requirement: [unit, integration]
---

# http

The handling of responses and bodies shared by the request boundary in `server/`, and the per-target connection points.

**This directory does not declare the import ceiling.** Boundaries are declared at an element's root, and the root of the element containing this directory is [`adapters/`](../../README.md) ([0008](../../../../docs/adr/0008-frontend-responsibility.md)).

## Differences from the Parent

**The verification requirement differs from the parent's.** `adapters` declares `integration`, but it applies to **modules that make round trips
with the outside** ([README](../../README.md#operations)). Two kinds are placed here. Those that only map values between request and
response hold neither `fetch` nor an injected `fetchImpl`; imposing a boundary test on something without a boundary
leaves nothing to check against, so they are `unit`. The client that calls the external API, and the connection points that hold one per
target, go outside, so they are `integration`.

**The decision is made by "does the module go outside", not by its directory location.** If more modules that go outside
are added here, only those modules go back to `integration`.

| Module | Verification | Reason |
| --- | --- | --- |
| [`data-scope.ts`](data-scope.ts) | `unit` | The fetch endpoint's classification, and the gate on caching and credential headers |
| [`error-status.ts`](error-status.ts) | `unit` | The table from classification to status |
| [`error-response.ts`](error-response.ts) | `unit` | Builds a response from a classification |
| [`path-redirect.ts`](path-redirect.ts) | `unit` | Builds a redirect that carries only a path, for destinations inside this app |
| [`json-request.ts`](json-request.ts) | `unit` | Checks the type and size of a received request |
| [`public-client.ts`](public-client.ts) | `integration` | The connection point for what can be fetched without naming a principal |
| [`request.ts`](request.ts) | `integration` | Calls the external API. Also holds the header name that carries the idempotency key |
| [`user-scoped-client.ts`](user-scoped-client.ts) | `integration` | The connection points for what is tied to a principal, one for reading and one for writing over the same client. The only place the credential getter and the check of who opened the screen are passed |
| [`retry-policy.ts`](retry-policy.ts) | `unit` | Decides from the status whether to retry, how an attempt is counted, and whether it left the outcome open |
| [`submission-tally.ts`](submission-tally.ts) | `unit` | Concludes from the attempts of one submission whether it was sent, refused, completed, or left open |
| [`unsent-failure.ts`](unsent-failure.ts) | `unit` | The result for a failure before a keyed request was sent: the message without a `kind`, with the cause logged |
| [`search-params.ts`](search-params.ts) | `unit` | Maps a query to raw values |
| [`circuit-breaker.ts`](circuit-breaker.ts) | `unit` | Cuts off a target by failure rate. The caller passes the clock |
| [`retry-budget.ts`](retry-budget.ts) | `unit` | The retry budget. No retries once it is used up |
| [`resilience-profile.ts`](resilience-profile.ts) | `unit` | Defaults for attempts, retries and circuit breaking (where the values in the table below live) |
| [`patch-payload.ts`](patch-payload.ts) | `unit` | Separates "leave untouched" from "clear" in partial updates by type, and drops keys whose value is `undefined` |

## What Belongs Here

- The rules for responses and bodies shared by the request boundary in `server/`

- Resilience settings replaced per target (because how much degradation is tolerable varies with the target's nature; `ResilienceProfile`)

- One connection point per pair of target and classification (the circuit breaker and retry budget live inside the client as state, so splitting clients toward the same target splits the judgment of degradation)

## How an Attempt Is Counted

Each attempt is counted by the status it received, on every connection point, the sign-in one included. A 2xx counts once its body has arrived in full.

| Result of the attempt | Circuit breaker | Retry budget |
| --- | --- | --- |
| 2xx, 3xx, and 4xx other than 429 | Success | Success |
| 429 | Not counted | Failure |
| 5xx, no response, or a 2xx whose body was cut off | Failure | Failure |
| Called off by Next.js | Not counted | Not counted |

- **A rejection is an answer.** The breaker asks whether the target can respond, and a 4xx shows that it can. Counting it as
  a failure would let one user's requests for something that does not exist cut off everyone who shares the breaker
- **A 429 does not say whose limit was reached.** The status alone cannot tell a limit on one user from one on the whole
  target, so it neither cuts everyone off nor counts as evidence of recovery while half-open. The budget still falls, so
  retries stop when throttling continues. If the target's contract defines 429 as overload of the whole target, count it as a
  failure of the breaker too
- **A request that Next.js called off says nothing about the target.** While Next.js prerenders a static shell, it holds back a
  `fetch` that is not cached, and rejects it with an error of its own once the shell is complete. The request was never sent.
  Counting it would let a burst of shell rebuilds, such as repeated cart updates, cut off a healthy target. The error is told
  apart with `unstable_rethrow` and thrown as is, without a retry
- **While half-open, only `halfOpenProbes` attempts go out at a time.** The breaker hands out one permit per attempt, and a
  request that gets none fails at once as `unavailable`. An attempt that is not counted gives its permit back, and a result
  from before the break counts for nothing. An attempt that has returned nothing for `openMs` can be replaced: its
  result still counts until another attempt takes its place, and for nothing after that
- **A retry is decided again after the wait.** The breaker may have opened, or the budget may have run out, while the request
  was waiting. It then stops there and reports the failure it already has
- **What is reported to the caller does not change the count.** This holds when `classifyRejectedResponse` turns a
  response into an error of its own, and when a resend that received 409 is reported as the open outcome of an earlier attempt

## What Does Not Belong Here

- Business logic, contracts specific to one particular endpoint

- Rate limiting and global cut-offs (the responsibility of the edge / WAF; `json-request.ts` checks only the declared type and the body size)

## What to Change When Adopting

**The time and number of attempts allowed for outbound round trips are held by code, not environment variables** (`DEFAULT_PROFILE` in
`resilience-profile.ts`). They are values set by the counterpart's nature, so they are what to re-measure when the target is replaced.

| What | Default | Where to change it |
| --- | --- | --- |
| Per-attempt and overall limits | `perAttemptTimeoutMs` 3 s / `overallTimeoutMs` 10 s | `resilience-profile.ts`. Take the limits from the distribution of the counterpart's response times |
| Number of attempts and retry budget | `maxAttempts` 3 / `retryBudgetRatio` 0.1 | Same as above. The overall limit is slightly more than three times the per-attempt one, so raising only the count is blocked by overall |
| Circuit-breaking conditions | `failureRate` 0.5 / `sampleSize` 20 / `openMs` 5 s / `halfOpenProbes` 3 | Same as above |

**Each target can be given different values** (by replacing the `ResilienceProfile`). This is because how much degradation is tolerable
varies with the target's nature; when one default is not enough, add profiles.

The basis for choosing the values is held by [0037](../../../../docs/adr/0037-bff-api-integration.md).

## Related ADRs

The decisions this compartment's code depends on. **Comments do not point at ADRs directly; they follow this section**
([docs/rules.md](../../../../docs/rules.md#comments)). The list for the whole layer is held by the
[parent README](../../README.md).

- [0046](../../../../docs/adr/0046-error-handling.md) — The failure classification, its mapping to status, and the text shown in responses
- [0037](../../../../docs/adr/0037-bff-api-integration.md) — The fetch wrapper's responsibilities, and the timeout / retry / breaker values
- [0056](../../../../docs/adr/0056-data-classification-cache-boundary.md) — The fetch endpoint's classification (`public` / `user-scoped`), and the checkpoint for caching and credentials
- [0045](../../../../docs/adr/0045-auth-frontend-seam.md) — Only the request boundary builds credentials
- [0043](../../../../docs/adr/0043-bff-abuse-protection-boundary.md) — The minimal defence (type and size) for an endpoint that requires no authentication
- [0041](../../../../docs/adr/0041-file-upload-seam.md) — Handling requests whose body is a byte sequence
- [0049](../../../../docs/adr/0049-testing-strategy.md) — Per-layer verification responsibilities (the range the `integration` declaration covers)
