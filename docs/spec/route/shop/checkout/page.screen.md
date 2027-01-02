# `/checkout` Purchase Confirmation (Screen Requirements)

> Functional requirements are in [`page.function.md`](page.function.md).

The screen where the user checks the shipping address and the order contents and places the order.

## What It Shows

| Area | Content |
| --- | --- |
| お届け先 (Shipping address) | Name, address and phone number, and a link to go change the registered information |
| ご注文内容 (Order contents) | The line items restated (product name, unit price, quantity, and the conditions flagged on that row), and a link back to the cart |
| クーポン (Coupon) | The coupons usable on the current cart, each with its face value, scope, discount amount and expiry, and the choice not to use one |
| Summary | Subtotal, the reference converted amount toggle, the estimated coupon discount when one is chosen, notes, and the confirm operation |

## Restating the Line Items

**No operations.** Changing quantities and removing items belong to the cart, and placing the same operations on two screens means
neither the user nor the implementation can trace on which one a change was made.

**When there are many, they are collapsed at 10.** They are not split into pages and sent to another screen — being able to check all of them before
paying is this screen's job. The count is shown in the heading even while collapsed.

**The expand / collapse operation is placed below the line items.** Where the user is right after expanding is then the same place they press to collapse.
At widths where the summary fits beside, it sticks to the bottom edge of the container so that the means of collapsing stays reachable even when the line items exceed the screen height.
At narrower widths it does not stick (the confirm band occupies the bottom edge of the screen).

**Unbuyable line items and line items whose value merely changed are written differently.** The former are excluded from the purchase; the latter are included.
Both are shown without dropping either (line items seen in the cart do not silently vanish). Conditions are worded the same as in the cart,
and the only thing this screen adds is a single sentence, "excluded" or "checked when placing the order."

**Only the product name is dimmed; the row is not faded as a whole.** Applying transparency to the row would also fade the text giving the reason it is not included,
and its contrast against the background would fall below what [0051](../../../../adr/0051-accessibility-target.md) requires.

## How Amounts Are Shown

**The amount in the base currency always stays shown.** That is the amount charged, and replacing it with the toggle would make it unreadable
which one is charged. The toggle only adds one reference row.

**When there is no reference converted amount, the toggle is not shown either.** An operation that makes nothing appear when pressed leaves the user unable to tell whether it failed
or is not supported. The rate and the reference date are added because an estimate is no use as a reference unless it says which day's
rate it is based on.

## Choosing a Coupon

**At most one is chosen, from a list.** Each candidate shows the discount amount it would give on this cart next to its face value, so candidates
can be compared without opening anything. The amount is the one the backend returned; the screen does not compute it from the face value.

**"Do not use" comes first, and nothing is chosen at the start.** A radio cannot be cleared once chosen; without an option to not use one,
a user who chose a coupon could not go back to buying without it. The choice takes effect when made — there is no separate "apply" operation.

**The summary shows the chosen coupon's discount as an estimate, and does not subtract it.** A row labelled as an estimate carries the
amount listed for the chosen candidate, in both the side summary and the bottom band, so the choice is confirmed where the amounts are read.
The subtotal stays as the backend returned it: the amount can change by the time the order is placed, and a subtracted figure would be an
amount this screen cannot promise. One sentence under the field says so, and one beside the estimate row says the discount is decided at
confirmation, so the band at narrow widths carries the reason next to the amount. The completion screen shows the amount actually applied.

**The field is placed once, at the end of the body column.** Placing it in the summary would put the same choice in both the side summary and the bottom band.

When the candidates cannot be read, the field's place holds a single sentence saying so and that the order can be placed without a coupon.
No retry operation is placed there.

## The Confirm Operation

**When no amount has changed, it is sent as is.** When one has changed, it is checked after pressing, offering three exits: **proceed, review and
fix**. Without an operation that just closes, there would be no way back from the check to the original screen.

Within the check, **every operation fits the width of its text**. The confirm in the summary is the screen's primary operation and so takes the full width, but
widening just one of the side-by-side operations would make the shorter text look larger and its weight would not match its text.

**When the content is no longer what the screen showed, no order is placed.** The screen changes to the current content. Next to the
confirm operation it says that the order is not confirmed yet and lists each difference: the earlier and the current unit price or quantity,
a product that was added, one that can no longer be bought, and one that is no longer in the cart. If the check was open, it closes, so that
the current content can be read. Confirming again orders the content now shown. When the outcome of an earlier confirmation is unknown, the
message says so, says that nothing was sent this time, and asks the user to look at the purchase history before confirming again. In that
case, confirming again sends only when the content now shown is that of the earlier order; otherwise nothing is sent, and the
[notice of the earlier order](#the-notice-of-an-earlier-order) takes over.

**The check closes whenever a failure fetches the content again**: stock or price changed at the moment of placing the order, a coupon was
refused, or a resend was refused while the outcome of an earlier confirmation is unknown. The reason is shown next to the confirm operation,
with each difference when the content changed, and receives focus. A change already checked does not have to be checked again; when the
content fetched again carries a new change in amount, confirming opens the check anew.

**Any other failure is shown inside the check while it is open**, and next to the confirm operation once it is closed, whether it was
closed while waiting or after the failure was read.

**When nothing is left that can be bought**, the same place says so instead of asking to confirm again, whatever the failure was. When the
outcome of an earlier confirmation is unknown, it says that it is still unknown and that the order cannot be confirmed again, and asks the
user to look at the purchase history. If the cart became empty, the message and the list appear above the empty state.

**Below `lg`, only the list of differences scrolls once it is long.** The band keeps its height, so the shipping address and the
current contents above it can still be read. The space left at the bottom of the body grows with the message.
When the screen is too short for the band, the band stops at the height of the screen and scrolls as a whole, so the confirm operation can
always be reached.

## The Notice of an Earlier Order

**A notice appears above the content, and stays when the content cannot be read or the cart is empty.** It appears when an earlier order is
not settled or when an order was stopped. When nothing is open, nothing is shown.

| When | What it offers |
| --- | --- |
| The outcome of an earlier order is unknown | Checking its result, which says that the order goes through now if it had not, and starting over |
| It can no longer be checked from here (23 hours have passed, or checking or confirming again found that the cart had changed), or two tabs each left an unknown outcome | The purchase history, and starting over. It says that an order still being processed may not be listed yet |
| An earlier order went through and the user has not seen it | The receipt |
| Another tab completed an order after this screen was opened | Stopping, the purchase history, and ordering anyway, which says that it becomes one more order. If yet another tab has completed an order since, it is stopped again. When checking an earlier order was stopped, ordering anyway is offered only while that order can still be checked |
| An order was stopped because the person signed in has changed | Reloading |

When an order was stopped, the notice says that this order was not sent, and receives focus when focus was on a button or on nothing.
Stopping keeps what was entered.

While the reply to checking an earlier order or to starting over is awaited, the confirm operation cannot be pressed. It can be pressed again once the reply arrives.

**When the chosen coupon is refused at confirmation**, the reason is shown next to the confirm operation and the order is not placed.
The candidates are fetched again, so the refused coupon is no longer listed and nothing is chosen. When other candidates remain,
the field also carries the error until another choice is made; when none remain, the field disappears and only the reason stays.
Choosing again also clears the reason next to the confirm operation, so a corrected choice does not look as if it fixed nothing.

**When the chosen coupon is no longer listed for any other reason**, it is dropped, and a notice says that confirming now places the order
without a coupon. The notice is next to the confirm operation, or inside the check while it is open. It goes away once a choice is made,
"do not use" included, and is not shown when nothing is left that can be bought.

**While a confirmation is in flight, and while the outcome of the last one is unknown, the coupon cannot be chosen again.** The field
stays reachable and says that the coupon cannot be chosen again until the outcome is known, and that the same order can be confirmed
again. When nothing is left that can be bought, it leaves out the latter. When the candidates are fetched again during that time and no longer list the chosen coupon, the field
shows nothing chosen and the summary drops the estimate row, but the coupon is still sent with the next confirmation; when no
candidate remains, the field keeps only its heading and that message.

**Before the page is interactive, the coupon choices are disabled.** While no price has changed, a confirmation pressed in that time is sent once, without a
coupon, when the page is interactive; until then the screen does not react to the press. When the price has changed, the first press opens the
dialog instead, and it does nothing until the page is interactive. An order cannot be placed without JavaScript.

Choosing a coupon again clears only a refusal that named the coupon. Any other reason (a change in the content, a conflict in stock) stays
until the next confirmation, since choosing a coupon does not fix it.

While sending, only the glyph is swapped and **the visible text stays put**. Lengthening the text would move the container's width, and in a stuck
summary or a fixed band even the surrounding positions would move.

## Responsive Layout

| Width | Content and summary | Where the summary goes |
| --- | --- | --- |
| `lg` and up | Two columns side by side | Stuck beside the body (bottom edge of the header + margin) |
| Below `lg` | Stacked | A band fixed to the bottom edge of the screen |

Only one of the two appears, and the content exists only once. **The switch is done with CSS**. Waiting for hydration
would make a container appear at the bottom of the screen after the user has started reading, shifting the content. Space for the band is left at the bottom of the body.
The coupon field stays at the end of the body column at every width; below `lg` it follows the line items.

## Empty State

When the cart has no products, it says there is nothing to confirm and shows only a link to browse products.

When the cart has no usable coupon, the coupon field is not shown at all. An empty choice offers nothing to decide. The one
exception is while the outcome of a confirmation is open (see The Confirm Operation).
