---
test-requirement: [unit, integration]
---

# stream

The surface that **opens and reads** long-lived connections. The backend holds the connection; what this directory holds is the state
machine of one subscription and the components that assemble it ([parent README](../../README.md#a-subscription-holds-only-the-opening-and-reading-side)).

**This directory does not declare the import ceiling.** Boundaries are declared at an element's root, and the root of the element containing this directory is [`adapters/`](../../README.md) ([0008](../../../../docs/adr/0008-frontend-responsibility.md)).

## Differences from the Parent

**The verification requirement differs from the parent's.** `adapters` declares `integration`, but it applies to modules that
**directly hold** an endpoint going outside ([README](../../README.md#operations)). Here only
`subscription.ts` holds one; the rest are components handling position, envelope, ordering and wait time, and what is checked is the
correctness of the values themselves.

**The decision is made by "does the module go outside", not by its directory location.**

| Module | Verification | Reason |
| --- | --- | --- |
| [`subscription.ts`](subscription.ts) | `integration` | Calls the ticket-issuing relay and opens an `EventSource` |
| [`connection.ts`](connection.ts) | `unit` | Deciding when to issue a ticket, connect, reconnect and stop. It holds no clock, network or timer |
| [`use-stream.ts`](use-stream.ts) | `unit` | Binds a subscription to a component's lifetime. A hook can only be called through a React tree, so it is checked with RTL's `render` / `act` |
| [`reading.ts`](reading.ts) | `unit` | Deciding what to pass to the screen, and when to retake the source of truth |
| [`cursor.ts`](cursor.ts) | `unit` | How positions are represented and compared |
| [`envelope.ts`](envelope.ts) | `unit` | Reading the envelope and control directives |
| [`ordering.ts`](ordering.ts) | `unit` | The window that fixes out-of-order arrival, and the memory of the position delivered |
| [`event-hold.ts`](event-hold.ts) | `unit` | Holding what arrived, in order, until the viewer is confirmed |
| [`backoff.ts`](backoff.ts) | `unit` | The wait before reconnecting |

## What Arrives Is Held Until the Viewer Is Confirmed

`useStream` does not pass on what arrives as it arrives. It holds it and asks, through the `gate` the caller passes, whether the person who opened the screen is still the one viewing it. Only what had arrived before that question was sent is passed on. A request to retake the source of truth waits in the same line.

- **The connection stays open while only one of the two holds: the content is hidden, or the tab is in the background.** The state on the screen stays true, and nothing new is shown until the next confirmation. When both hold, it closes, and it opens again when the content is shown. It also closes when the content is removed.
- **In a browser without `cookieStore`, a background tab reads the change of sign-in only when something arrives.** A connection on which nothing arrives stays open until the tab returns to the front.
- **The number held has a limit.** What arrives past it is dropped, and the gap is filled after the confirmation: a subscription with a position reconnects from the last position passed on, and one without a position retakes the source of truth. A request to retake the source of truth is kept even past the limit, and when the same answer covers it, the retake fills the gap instead of the reconnection.
- **After it closed, it opens from the last position passed on**, not the last one received, so what was held is delivered again. A subscription without a position retakes the source of truth instead, and does the same when it reconnects before anything has arrived. Until the new source of truth is drawn, it asks for it again at each confirmation. For a subscription without a position, the exception is while `isRefused` is true, as [described below](#when-the-connection-keeps-being-refused).
- **What is still held after a question got no answer is asked about again when the connection reopens and when the browser comes back online.** Otherwise it would stay off the screen, on a connection that looks open, until something else arrives or the person acts.
- **`onEvents` is told when the same answer also asks for the source of truth.** A screen that retakes the source of truth whenever something arrives leaves it to that request, so one answer causes one retake.

## When the Connection Keeps Being Refused

`useStream` returns `isRefused`. It becomes true after three failures without an intervening `open`. A ticket request that reaches its deadline and a connection that fails before opening on a fresh ticket each count toward that total. An issuance that returns an error and a drop on a reused ticket leave the count unchanged. Reconnecting goes on, and the refusals themselves do not ask for the source of truth. The screen decides how to offer it, and calls `retake` when the user asks.

Ticket issuance and waiting for `open` each start with a 30-second deadline. It doubles on each reconnect up to 120 seconds and resets when the connection opens. Expiry aborts the outstanding ticket request or closes the unopened connection.

- **A subscription with a position keeps it.** `isRefused` returns to false when the connection opens
- **A subscription without a position drops the one it held** and starts from the position the new ticket bundled. What was missed does not arrive, so `isRefused` stays true until a `retake` called after the connection opened is done. Until then, reconnecting or coming back into view does not ask for the source of truth. New arrivals, an instruction from the server and an overflow still lead to a retake, but do not turn `isRefused` off. A reconnection that was still held when the refusals began can also lead to one
- **The caller passes `isRetaking`**, whether a retake the screen started is still going on, for every reason it retakes. Without a position, only the end of one that `retake` started turns `isRefused` off. If it ends while disconnected, `isRefused` turns off when the connection resumes from where it was, and stays true when it cannot

## What Belongs Here

- The state machine of one subscription, and the components that assemble it

## What Does Not Belong Here

- The body shape. The per-resource module (`client/api/<resource>.ts`) declares it
- Holding the connection, event numbering, who gets what. The backend holds these

## Related ADRs

The decisions this compartment's code depends on. **Comments do not point at ADRs directly; they follow this section**
([docs/rules.md](../../../../docs/rules.md#comments)). The list for the whole layer is held by the
[parent README](../../README.md).

- [0040](../../../../docs/adr/0040-runtime-communication-seam.md) — The choice and rejections of the subscription seam, and the division of responsibility. The constraint that tickets do not go into UI text, logs or spans
- [0049](../../../../docs/adr/0049-testing-strategy.md) — Per-layer verification responsibilities (why `unit` and `integration` are declared separately)
