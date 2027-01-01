# `/admin/inquiries/[inquiryId]` Handling an Inquiry (Screen Requirements)

> Functional requirements: [`page.function.md`](page.function.md).

A screen for reading one exchange and replying to it.

## What It Shows

| Region | Content |
| --- | --- |
| Overview | The inquiry's identifier and the start of the exchange |
| Receiving status | One word saying whether updates are being received |
| Exchange | Date separators, and messages split left and right by sender |
| Reply field | Body input and submission |

**The start of the exchange is the time of its first message, even while that message is not shown.** The button for reading older messages looks
and works as on the customer side.

**The message and the button for a connection that keeps being refused before it opens are the same as on the customer
side**, except that they stay after the connection opens, until a refetch the operator asked for after that is drawn. A
refetch for another reason does not remove them. While connected, the message is
「受け取れていないやり取りがあるかもしれません。」 (some messages may not have been received).

**The operator's messages sit on the right.** In the same exchange, "me" switches with who is reading. Left and right are
reversed relative to the customer-side screen.

**It cannot show whose inquiry it is.** The exchange the contract returns carries only the sender type, and only the list row
carries the customer's identifier. Instead it shows the inquiry's identifier, so it can be matched against the list row.

## How Replies Look

**No submission by `⌘Enter`.** An operator's reply is sent after it is fully written; if finishing typing becomes the
submission, a half-written reply reaches the customer.

How submitting, success and failure look is the same as the customer-side submission
([`../../../shop/mypage/inquiry/page.screen.md`](../../../shop/mypage/inquiry/page.screen.md)).

## Headings

**Not shown on screen.** The current location in the breadcrumbs carries the heading; adding one would put the same screen name
twice in a row.

**But it is placed in the document.** Leaving it out would leave assistive technology no way to learn "which screen am I on"
other than walking the breadcrumbs. The screen name is placed as an invisible heading, and the screen's appearance does not
change.

## Hierarchy

Show the one level back to the list. The current location does not show the identifier — an inquiry has no title, and the raw
identifier does not work as a name in the hierarchy.
