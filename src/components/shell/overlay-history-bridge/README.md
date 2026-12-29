# OverlayHistoryBridge

## Purpose

Connects the history that the surfaces opened over the page keep for the back action with the router's navigation. It renders nothing.

## Role and Public Components

| Component | Role |
| --- | --- |
| `OverlayHistoryBridge` | Mounted once in the root layout. Starts listening for the back action, closes the open surfaces when the screen changes, and closes them when the document is left. |
| `OverlayHistoryListener` | The part of it that does not need the router. For the root error screen, which replaces the root layout. |

## Use Cases

- The root layout places `OverlayHistoryBridge` first in `body`.
- `global-error.tsx` places `OverlayHistoryListener`.

No other screen places them. A surface (`Dialog` / `Sheet` / `Drawer` / `AlertDialog`) works without knowing about them.

## Design

- **It is outside every `Suspense`.** The listener has to be registered before the router's, so that a back action that only closes a
  surface never reaches the router. A `Suspense` boundary would hydrate it later than the router.
- **Only the part that reads the screen waits.** `useSearchParams` suspends on a statically rendered page, so it sits in a `Suspense`
  of its own.
- **A screen is the path and the search conditions.** When either changes, everything the previous screen had open closes. The hash does
  not count.
- **Surfaces are closed synchronously when the document is left.** The browser can keep the page as it was at that moment and bring it
  back, and a surface still open then would come back open.

## Responsibility Boundaries

It holds no history logic. Pushing, returning and closing belong to
[`overlay-history-store`](../../design-system/overlay/overlay-history-store.ts), and what the back action must do is decided by
[0028](../../../../docs/adr/0028-ui-component-interaction-seam.md).

## Storybook and Tests

It has no story because it renders nothing. The tests check that a change of path or search conditions closes an open surface, that a
re-render on the same screen does not, and that leaving the document closes it.
