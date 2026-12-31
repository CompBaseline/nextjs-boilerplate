---
test-requirement: [feature, component, unit]
---

# admin/shipments

The screen slice that handles paid but not yet shipped orders per shipment group — the units that may be
shipped together (`/admin/shipments`).

**This README does not declare the import ceiling.** Boundaries are declared at an element's root, and the root of the element containing this directory is [`admin/`](../README.md) ([0008](../../../../docs/adr/0008-frontend-responsibility.md)).

## What Belongs Here

- Orchestrating the fetch of orders awaiting shipment, and the per-group display
- Assembling shipment submissions (one at a time / a whole group at once) and showing their results

## What Does Not Belong Here

- How groups are divided and ordered (the contract decides)
- Checking the role (held by the app layer, which is the receiving endpoint of the submission)
- Displaying a purchase’s full detail (the purchaser’s detail screen owns it)

## Routes and Contracts

| Route | Specification | Authentication |
| --- | --- | --- |
| `/admin/shipments` | [`screen`](../../../../docs/spec/route/admin/shipments/page.screen.md) / [`function`](../../../../docs/spec/route/admin/shipments/page.function.md) | Role: admin |

The parent's ([`admin`](../README.md)) Authorization section applies to this screen as is.

operationIds used.

| operationId | Purpose | Caller |
| --- | --- | --- |
| `GetPurchasesShippable` | Groups awaiting shipment | feature |
| `GetPurchases` | Shipped orders awaiting delivery confirmation, read to the end up to a limit | feature |
| `PatchPurchasesShip` | Shipping. Called once per purchase even when a group is shipped together | An app-layer Action |
| `PatchPurchasesDeliver` | Confirming delivery | An app-layer Action |

## States and Design References

| Screen | State | story |
| --- | --- | --- |
| Shipments | success | `Page/Admin/Shipments/Default` |
| | empty (both sections empty) | `Page/Admin/Shipments/Empty` |
| | Nothing awaiting shipment | `Page/Admin/Shipments/ShippedOnly` |
| | loading | `Features/Admin/Shipments/Skeleton/Default` |
| One group | Not shipped / shipped / partially succeeded / refused | `Features/Admin/Shipments/DispatchGroupCard/{Default,Shipped,PartiallyShipped,Refused}` |
| Shipments that have left the list | Stopped midway / result not known / two or more | `Page/Admin/Shipments/{DepartedStopped,DepartedUnknown,DepartedSeveral}` |

**A partially succeeded submission has a dedicated story.** The crux of a screen that ships in bulk is
"not folding into a single success or failure", so that form must exist as a real artifact. error is taken by
the parent's `Features/Admin/ErrorState` (States and Design References in [`admin`](../README.md)).

## Structure

| File | Role |
| --- | --- |
| `form-names.ts` | The field names the submission carries. Orders to ship are listed repeatedly |
| `form-state.ts` | The container for submission results (for shipping, the number of orders for each result; for delivery, the confirmed order) and the wording when refused |
| `use-purchase-submission.ts` | Drops orders already in flight from a submission, so one order is sent once until the response arrives |
| `use-departed-results.ts` | Keeps the latest result of each shipment, even after it has left the list |
| `shipments.fixture.ts` | Fixed groups and orders awaiting delivery used by stories and tests |
| `page-content.tsx` | Assembling the loading boundary |
| `results.tsx` | Fetching what awaits shipment and what has shipped. Holds no appearance |
| `view.tsx` | Stacks the groups vertically and lists the shipped orders below |
| `ui/shipment-results/` | Holds those results outside the list's loading boundary and hands them down |
| `ui/shipment-queue/` | The results of shipments that have left and the current shipments; recording results as they arrive and moving focus |
| `ui/departed-group/` | One shipment that has left. Recipient and result |
| `ui/shipment-notice/` and `ui/recipient-title/` | The result notice and the recipient heading, shared by shipments in the list and those that have left |
| `ui/dispatch-group/` | One group. Destination, list of orders, shipping operation, result |
| `ui/delivery-list/` | The list of shipped orders. The operation to confirm delivery, and its result |
| `ui/empty/` | The display when both sections are empty |
| `ui/skeleton/` | The groups' loading UI |

## Kernel Dependencies

| Kernel | Purpose |
| --- | --- |
| `adapters` | Fetching what awaits shipment and what has shipped |
| `model` | Display models (groups, purchases, statuses) and `ActionState` |
| `components` | The containers screens are built from (cards, tables, submit controls) |
| `observability` | Putting rendering on spans |

## Action Return Contract

**The Server Actions live in the app layer** (the reason is under the parent's Action Return Contract).

| Action | Location | Return value | After success | On failure |
| --- | --- | --- | --- | --- |
| `shipPurchasesAction` | `src/app/admin/shipments/actions.ts` | `ShipmentState` | Refetches the list if even one goes through or the result of any order is not known, and returns the number of orders for each result | If none goes through, returns it as a failure. Anything other than a conflict stops on the spot and returns the classification together with the counts |
| `deliverPurchaseAction` | Same as above | `DeliveryState` | Refetches the list and returns the confirmed order | Tells conflicts apart from everything else and shows it next to that operation |

**A stopped submission carries the counts too.** The reason alone would read as if the shipments that went
through up to then never happened.

## Test Perspectives

- [ ] The bulk operation sends the orders lined up in the same submission
- [ ] Even when a submission stops midway, the shipments that went through up to then are reflected in the list
- [ ] If even one goes through, or the result of any order is not known, the list is refetched
- [ ] If a shipment leaves the list with orders that have not gone through, its result appears above the list; it does not for one that fully shipped
- [ ] Delivery confirmations cannot be bulked
- [ ] The screen does not reorder groups or the order within a group

## Design

- **Delivery confirmations are not bulked.** Whether something arrived differs per order, so a shape that
  confirms in bulk creates a path to marking unchecked items as confirmed
- **Groups are not reordered.** How groups are divided, the order within a group and the order between groups are all
  decided by the contract. If the screen reordered them, the screen's judgment would overlay the contract's
  judgment of "the unit that may be shipped together". Shipped orders are listed oldest first
- **The bulk operation just lines the orders up in the same submission.** The contract ships one purchase at a
  time and has no endpoint for bulk instructions. Expressing the bulk unit as a different submission shape
  would give the receiving side two forms to handle
- **Conflicts are counted and the remaining purchases are still attempted.** The result of each
  order is returned as one of four: shipped, could not go through, result not known, and not sent. Other errors stop the submission
- **If even one goes through, the list is refetched.** A shipped order no longer awaits shipment, so leaving it
  would keep an operation listed that always conflicts when pressed. The same holds when stopped midway:
  reporting why it stopped and reflecting the shipments that succeeded up to then are separate matters. It is also
  refetched when the result of any order is not known: if it was shipped, it disappears from the list
- **The result of a shipment that has left the list is held outside the shipment.** A shipment's card disappears when
  the list is refetched, so a result held only there would leave a failed shipment untold. The submission state stays
  per shipment, because sharing it would treat this shipment as sending while another shipment's response is awaited
- **No confirmation step.** Shipping is assembly-line work, and a confirmation for each one builds a habit of
  pressing without reading it. The targets are on screen before pressing
- **Purchasers are shown by identifier.** The contract carries no display name. The purpose is to tell groups
  apart, so the identifier suffices

## Related ADRs

- [0008](../../../../docs/adr/0008-frontend-responsibility.md) — Layer responsibilities and import boundaries. What is lent to other features goes out through `facade/`
- [0012](../../../../docs/adr/0012-app-layer-elements.md) — The elements of the app layer. The submission's receiving endpoint holds the role check
- [0019](../../../../docs/adr/0019-routing-rendering-strategy.md) — Rendering strategy. The boundary between fetching and client islands
- [0033](../../../../docs/adr/0033-form-mutation-ux.md) — The canonical `<form action>` + Server Action mechanism
- [0036](../../../../docs/adr/0036-backend-role-separation.md) — The responsibility line with the backend. The contract decides how groups are divided and ordered
- [0039](../../../../docs/adr/0039-pagination-fetch-boundary.md) — The pagination / incremental fetch boundary. When a list gets pagination
