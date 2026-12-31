# `/checkout` Purchase Confirmation (Functional Requirements)

> Screen requirements are in [`page.screen.md`](page.screen.md).

## Actor and Ownership

**It sits inside the registered-user area.** Opened unauthenticated, it sends the user to login with an instruction to return to this screen.
An actor that is authenticated but not registered as a user is sent to registration (`/onboarding`) with an instruction to return to this
screen. The decision is made before rendering the actor's information (the outer frame does not protect; [0045](../../../../adr/0045-auth-frontend-seam.md)).

**The backend owns both the line items and the amounts.** What this screen owns is having the user confirm whether to place the order, and
sending the confirmation exactly once.

## The content shown is refetched on this screen

The content as of viewing the cart is not carried along. **Every refetch re-evaluates each line item**, so line items that became
unbuyable or whose values changed may first appear here.

The shipping address is taken from the registered information. **It is not edited on this screen** — purchase creation receives only products and
quantities, and the backend decides the shipping address at purchase time. Placing an editing endpoint would have the user edit a value that is never
sent.

## Line Items Included in the Purchase

**Only line items with an unbuyable condition are excluded.** Line items whose value merely changed are included. Excluding them would silently drop
what the user meant to buy.

**When an amount has changed since the line item was last shown, the confirm operation checks it first.** The flag marking the change
disappears once the cart has been fetched, so it is not what stops an order.

**An order goes through only when its content is what the screen showed.** Every submission carries the products, quantities and unit
prices shown. When any of them differs from the cart at that moment, no order is sent: the content is fetched again and the user confirms
it anew. A submission that does not carry them is refused. A change between that comparison and the purchase cannot be caught, because the
contract takes no price.

**If no line item is buyable, the order cannot be placed.**

## Amounts

The subtotal is shown exactly as the backend returned it. **It is a reference value summing only line items with no condition**, and
this screen does not re-add it.

**Tax, shipping and total cannot be shown until the order is placed.** They are decided only in the response that creates the purchase. What is unknown is not
listed as 0; when it will be decided is noted instead.

The reference converted amount in the display currency **does not stop the purchase even if it cannot be read**. What is charged is the amount in the base currency,
and the converted amount is an accompaniment that helps the reader grasp the magnitude.

## Coupons

**The backend decides which coupons can be used and how much each discounts.** This screen lists what it returned and computes neither.
Used, expired and zero-discount coupons are not in the list. A cart with no usable coupon, or no cart at all, is an empty list rather than an error.

**The candidates are not locked.** The discount is decided again when the order is placed, and it can differ from what was listed.
A coupon that would discount nothing at that moment refuses the order rather than being dropped from it.

**At most one coupon goes with an order.** When none is chosen, the submission carries no coupon at all.

**The candidates do not stop the purchase even if they cannot be read.** A coupon is not a required part of buying.

## Submitting the Order

**The line items sent are rebuilt from the cart at the moment of submission.** What the screen showed is
submitted only to be compared with that cart; neither what is purchased nor what is charged is taken from it.

**One idempotency key is created each time the screen is opened.** Pressing twice or resending after a failure whose outcome is
unknown still leaves one purchase. Reopening the screen with the intent to buy again gives a different key. **Once the order is refused — a coupon that cannot be used, or a
conflict in stock or price — the next submission takes a new key**, since it may carry different content. A failure whose outcome is unknown
(the backend unavailable, an internal error) keeps the key so the same submission can be resent. **A conflict returned to such a resend is not
read as a refusal**: the backend returns the same conflict while the first submission is still being processed, so the key stays, and the
message says that either may be the case and points to the purchase history for an order that went through. **While that outcome is open, the
submission's content does not change**: the backend refuses different content under the key of a purchase that went through, so a different
coupon would turn a resend that could have settled the outcome into a refusal. This holds even when the candidates were fetched again
meanwhile and no longer list the chosen coupon: it is still sent.

**A coupon refused at confirmation refetches the candidates.** Every reason the backend refuses one for (expired, used, not held, zero
discount) is a coupon the next fetch no longer lists, so the user chooses again from what is current. The next submission takes a new
idempotency key, as above.

If stock runs short at the moment of placing the order, it comes back as a failure. This margin remains even after passing the cart's
re-evaluation.

## An Earlier Order Whose Result Is Not Known

**Every order is recorded in the browser before it is sent** ([0083](../../../../adr/0083-submission-record.md)), so an earlier order
can still be settled after the screen was reopened or the user signed in again. While the user has an order whose outcome is unknown, or
one that went through and has not been shown to them, no new order is sent.

| What the user can do | What happens |
| --- | --- |
| Check the result of the earlier order | It is sent again under its own key. If it had not gone through, it goes through now. Possible for less than 23 hours, and only while the products, quantities and unit prices in the cart are those of the earlier order; otherwise nothing is sent |
| Start over after checking the purchase history | The earlier order is given up, and the next one is a new order. If the earlier one had gone through, there are two orders |

**When another tab completed an order after this screen was opened, the next order is stopped once.** Nothing is sent until the user chooses to
go on.

**When the person signed in is no longer the one the screen was opened for, nothing is sent**, and the earlier person's order is not shown.

## After It Succeeds

**Send the user to the completion screen.** Showing completion on the same screen would make completion vanish on reload, and the back operation would
return to the pre-confirmation screen.

**Remove the purchased line items from the cart.** A purchase does not empty the cart. Even if they cannot be removed, completion is
still shown (the purchase has already succeeded, and hiding completion because of a cleanup failure would make it look as if the purchase failed).
The cart shown in the outer frame is refetched too.

## Failure Semantics

| Failure | How it is shown |
| --- | --- |
| The content cannot be fetched | The failure and a retry operation take the place of the content; the heading stays. Retrying fetches again, and cannot be pressed again while it waits |
| The content cannot be fetched again after an order was not sent | As above, and the reason the order was not sent stays above it. It asks to retry and check the content, or, when an earlier outcome is open, to look at the purchase history. The idempotency key and an open earlier outcome are kept, so a confirmation after the retry does not make a second purchase |
| The reference converted amount cannot be fetched | Only the converted amount row is absent. Placing the order still works |
| The usable coupons cannot be fetched | The coupon field says so in one sentence. Placing the order without a coupon still works |
| The chosen coupon is refused at confirmation | The reason is shown next to the confirm operation and on the coupon field. The candidates are fetched again and nothing is chosen |
| The content differs from what the screen showed, so no order is sent | The content is fetched again, and the reason and each difference are shown next to the confirm operation. The idempotency key is kept; when an earlier outcome is open, it stays open and the reason says so |
| A confirmation resends an earlier order whose outcome is open. The content is what the screen showed, but not what the earlier order carried | Nothing is sent, and the content is fetched again. The notice above the content takes this over: it says that the earlier order can no longer be checked from here, and offers the purchase history and starting over. The differences are not listed. The idempotency key and the open outcome are kept |
| Stock or price changed at the moment of placing the order, so the order is refused | The content is fetched again, and the reason and each difference are shown next to the confirm operation. The next submission takes a new idempotency key |
| The same refusal comes back to a resend while an earlier outcome is open | The content is fetched again. The reason says that the earlier order may have gone through and points to the purchase history; when the content changed, each difference is shown too. The idempotency key and the open outcome are kept |
| The chosen coupon is no longer usable when the candidates are fetched again | It is dropped, and a notice next to the confirm operation says that the order would go without a coupon. While an earlier outcome is open, it is kept and sent |
| The cart cannot be read while submitting, so no order is sent | The reason is shown next to the confirm operation. The screen and the idempotency key are kept; when an earlier outcome is open, it stays open |
| The session has ended when the order is submitted | Sent to login, returning to this screen |
| An earlier order is not settled, or the order was stopped | Nothing is sent. A notice above the content says why and offers what the user can do |
| The order does not go through | The reason is shown next to the confirm operation. The screen is kept |
