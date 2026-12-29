# ScreenLink

## Purpose

Leads to a screen. When the destination is the screen already open, it starts that screen over, so that the same link always lands in the same place.

## Role and Public Components

| Component | Role |
| --- | --- |
| `ScreenLink` | A `next/link` for navigation between screens. Pressed on its own destination, it closes the open surfaces, returns to the top and tells the screen to start over. |
| `useScreenRestarts` | Counts how many times the screen was told to start over. A component uses it as the `key` of the part whose state should go. |
| `restartScreen` | Tells the visible screen to start over. `ScreenLink` calls it. |

## Use Cases

- Navigation that stays in place while screens change: the shells' menus and headers.
- Links inside a surface opened over the page. The surface closes on a change of screen, so a link to the screen already open would leave it open.
- A list that reads on as the user scrolls passes `useScreenRestarts()` as its `key`, and goes back to its first items.

Use `next/link` as it is for a link that can never point to the screen it is on, and a plain `a` for a skip link or an external site.

## Design

- **It decides on the press, not on arrival.** A navigation to the same screen and a refresh after a Server Action look the same once they arrive. Closing there would close a drawer when a value in it is changed.
- **A screen is the path and the search conditions the router knows.** Conditions a screen wrote to the URL by itself, such as how far a list was read, do not make it another screen.
- **It adds no history entry.** The URL is put back to the destination first, and the router replaces the entry when the URL is already the same.
- **Hidden screens are not told.** A screen kept for the back action comes back as it was left.
- **Input is kept.** Only the parts that use `useScreenRestarts` start over. The screen's data is fetched again by the navigation itself.

## Responsibility Boundaries

It has no look; the caller passes `className`. It does not know what a screen holds, and what is discarded is decided by the component that holds it.

## Storybook and Tests

It has no story because it has no look of its own; the components that use it have theirs. The tests check that pressing a link to the screen already open closes the surface, tells the screen and returns to the top after the surface has closed, that no history entry is added, that nothing happens for another path or other conditions, that a hidden screen is not told, and the automated a11y check. Opening in another tab is left to `next/link`.
