# `/admin/coupons/bulk-issue` Bulk Coupon Issuance (Screen Requirements)

> Functional requirements: [`page.function.md`](page.function.md).

The page presents one form with discount, scope and required expiry, followed by a confirmation and a result report. It says that the recipients are all users who have not withdrawn and offers no recipient control.

## Form and Confirmation

The discount and scope controls reuse the management forms. No discount, scope or expiry is selected by default. Errors appear after a field is touched; opening confirmation exposes all remaining errors. The confirmation repeats the entered terms and gives the three irreversible distribution warnings in the functional requirements. Canceling confirmation sends nothing. While sending, the confirmation cannot be closed, the fields cannot be changed, and the send control cannot be pressed, including when the issuance was sent with 「それでも発行する」. While an earlier issuance is being checked or ended, a new one cannot be sent.

While a response is uncertain, the form is disabled and the confirmation remains available for retry with unchanged content. The heading of its message then says that the result could not be confirmed, not that the issuance failed. A settled field rejection closes confirmation and leaves the fields editable.

A notice appears above the form when an earlier issuance is not settled or an issuance was stopped, and stays when the categories cannot be read. While the confirmation is open, the notice is shown inside it instead. When another tab completed an issuance, the notice takes the place of the confirmation's own actions and offers stopping or issuing anyway, which says that everyone receives one more coupon. If yet another tab has completed an issuance since, it is stopped again. When checking an earlier issuance was stopped, issuing anyway is offered only while that issuance can still be checked. If the administrator has moved to another screen before the issuance was stopped, the confirmation is open when they come back, with that notice below the restated terms. Ending an earlier issuance from inside the confirmation closes it and unlocks the fields.

While the result of an earlier issuance is unknown, the notice shows its terms: the discount, the scope, and the expiry in Japan time. This stays so after the period for checking has passed. The terms are also shown when checking the earlier issuance was stopped because another tab completed one, so issuing anyway is always chosen next to the terms. The name of the scope is the one shown on the screen when it was sent; when it is no longer kept, the notice says that the name is unknown and shows the ID. When the terms cannot be read, the notice says so and offers only starting over, not checking. When issuances from two tabs are both unknown, no terms are shown.

## Result and Navigation

The result reports recipient and issued coupon counts and the issue time. Zero counts are shown as a successful issuance with no coupons. It says that the result disappears on reload and offers a new issuance and a link to the campaign list. Leaving with unsaved input asks for confirmation.

The breadcrumb is **販促 > クーポン一括発行**. The page has a skeleton while category options load. Narrow screens stack the fields and actions.

## Catalog and Browser Checks

Storybook covers empty, mobile, confirming, submitting, success, zero recipients, recipient limit, missing scope, invalid expiry, unavailable service, a conflict on a retry, an issuance stopped after leaving, and the notice with the terms of an earlier issuance, including an unknown name, unreadable terms, and an expired one. The browser journey checks navigation to this route, confirmation, submission and result counts.

## Related

- [`../../campaigns/page.screen.md`](../../campaigns/page.screen.md) — management navigation
