# `/mypage/coupons` Coupons (Functional Requirements)

> Screen requirements are in [`page.screen.md`](page.screen.md).

## Actor and Ownership

The user's own coupons. **Which coupons are held, and whether a code yields one, are the backend's judgments**; this screen does not
decide either.

**The status of each coupon is decided here, by comparing its times with "now".** The contract returns no status and asks for the comparison
on every judgment (`CouponResponse` in `openapi/api.gen.yaml`). When several hold at once, the one that can no longer change is said first:
used, then expired, then not yet usable. "Now" is read by the route and passed down, so it can be fixed in verification
([`config/clock`](../../../../../../src/config/README.md)).

## Fetching

One stream: `GET /v1/users/me/coupons`, in the order the contract returns (newest issued first), without paging. Nothing is cached; each
render fetches again.

## Submission

`<form action>` + `useActionState` + `useFormStatus` ([0033](../../../../../adr/0033-form-mutation-ux.md)), to
`POST /v1/campaigns/claims`.

- **The code is sent without its surrounding whitespace, otherwise as typed.** The contract ignores that whitespace and letter case. Two codes
  are stopped before sending: an empty (or whitespace-only) one, because it is always rejected, and one too long to be recorded (more
  than about 450 half-width or 150 full-width characters). Format is not checked here, and neither is a length the contract would refuse: the contract declares neither
- **An idempotency key goes with every claim.** A claim cannot be undone, and a claim sent again under another key yields another coupon
  within the limit. The key is renewed once a response settles the claim: a success, a rejected code, or a request the contract could
  not read (`400`). After a conflict (a claim still being processed under the same key), an unavailable service or a network failure,
  sending again reuses the same key, so a claim that did go through is not claimed twice. Until the outcome is known the code
  cannot be edited: the receiver refuses a different code under the key of a claim that went through, so a changed code
  would turn a resend that could have settled the outcome into a refusal
- On success the list is fetched again and the screen stays where it is

**Every claim is recorded in the browser before it is sent** ([0083](../../../../../adr/0083-submission-record.md)), so one whose
response never arrived can still be settled after the screen was reopened. While its outcome is unknown, or it went through and has not been
shown, no new claim is sent. The user either checks the result, which sends the same code again under the same key and claims it now if it
had not gone through (for less than 23 hours), or starts over after checking the list.

**A claim made after another tab completed one and showed it is not stopped.** It yields another coupon within the limit.

## Failures

| Where | What happens |
| --- | --- |
| Fetching the list | The error takes the place of the content, with a retry; the heading and the notice of an earlier claim stay ([0046](../../../../../adr/0046-error-handling.md)) |
| Claim: the code is not accepted (`422`) | **One message, whatever the reason.** The contract does not distinguish them, because distinguishing would be a clue for guessing valid codes |
| Claim: the code is too long to be recorded | Nothing is sent. A message on the field |
| Claim: an earlier claim is not settled, or the claim was stopped | Nothing is sent. A notice above the content says why and offers what the user can do |
| Claim: a conflict (`409`) | Wait, then send again with the same key. The contract declares only a generic conflict; this follows the IETF Idempotency-Key draft (`draft-ietf-httpapi-idempotency-key-header` §2.7), which assigns `409` to a concurrent request with the same key and lets it be resent unchanged |
| Claim: the request could not be read (`400`, or the key is missing) | Reload the screen. Fixing the code would not help |
| Claim: unavailable or failed (`5xx`, network) | Shown beside the form; the input and the key are kept |
| Claim: the session expired (`401`) | Sent to login, returning to this screen |

## Authorization

Same as my page ([`../page.function.md`](../page.function.md#authorization)). An unauthenticated actor is sent to login, and
an unregistered actor to registration (`/onboarding`), both with an instruction to return to this screen.

## Related

- Implementation `src/features/coupons/` — [README](../../../../../../src/features/coupons/README.md)
- Entry point [`/mypage`](../page.function.md)
- The contract `GetUsersMeCoupons` / `PostCampaignsClaims` in `openapi/api.gen.yaml`
