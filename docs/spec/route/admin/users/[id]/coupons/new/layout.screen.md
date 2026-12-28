# `/admin/users/[id]/coupons/new` Outer Frame (Screen Requirements)

> It has no functional requirements. What an earlier issuance allows is held by [`page.function.md`](page.function.md).

The frame around issuing a coupon to one user. It wraps [the screen](page.screen.md) and its not-found surface.

## What It Shows

**The heading and one line under it**, saying that this issues one coupon to one user and cannot be undone.

**Below them, the notice of an earlier issuance, when there is one, and then the content.** The heading and the notice stay when the
content gives way to the not-found surface, because an issuance to a user who no longer exists still has to be ended there.

## Loading

**The heading is shown at once.** Until the record of an earlier issuance is read, the content shows only frames in the shape of the
screen.

## Related

- [`page.screen.md`](page.screen.md) — the content this frame wraps
- [`../../../../layout.screen.md`](../../../../layout.screen.md) — the outer frame of the admin screens
