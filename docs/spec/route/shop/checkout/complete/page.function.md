# `/checkout/complete` Purchase Complete (Functional Requirements)

> Screen requirements are in [`page.screen.md`](page.screen.md).

## Actor and Ownership

**It sits inside authentication.** It shows only one purchase of the user's own; the contract does not distinguish someone else's purchase from a nonexistent one
and makes both "not found." Even if the target is rewritten, this screen never shows someone else's purchase.

## The URL points to the purchase shown

The completion screen refetches and renders the purchase. Reloading uses the purchase code in the URL to fetch the same purchase
for its owner. The separate URL lets the browser show the receipt without submitting the order again.

What the URL carries is the purchase code, **the same value shown to the user as the order number**. Its shape is checked before it is passed
to fetching (it is a value that can be rewritten by hand, and passing it unchecked would send a string the contract does not accept straight
out). A URL whose target cannot be read is made "not found." It was opened without placing an order, and there is no purchase
to show.

**It also carries a sealed proof that this order went through.** Once the success notice has been in view, the screen uses the proof to report
that the user has seen it, and the record of the order ends ([0083](../../../../../adr/0083-submission-record.md)). If the user
leaves before that, the next purchase confirmation says that the order went through. Without the proof, with one older than 10 minutes, or with that of another purchase, the
receipt is shown and nothing is reported.

## Amounts

Subtotal, coupon discount, tax, shipping and total are all **the charged amounts as confirmed**, shown exactly as the backend decided them.
The confirmation screen could show only up to the subtotal.

A line item's unit price is **the value at the time of purchase** and does not move even if the product's current price changes. Only the product name
arrives resolved to the current name, so the name and the unit price refer to different points in time.

The reference converted amount in the display currency is added only to the total. The screen holds up even if it cannot be read.

## How Waiting Works

The heading and introduction wait together with the receipt, because they say that an order went through and are shown only to the person who placed it. The title of the browser tab does not wait.

**Even a URL with no target returns 200.** The response streams from the static shell, so by the time `notFound()` is reached the
headers have already gone out with 200. This cannot be solved by how it is written (under Cache Components a dynamic route streams from the static shell; ADR 0020 / ADR 0046). That it was not found is
conveyed by the not-found screen and `noindex`.
