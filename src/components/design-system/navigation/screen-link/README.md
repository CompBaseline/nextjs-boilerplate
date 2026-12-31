# ScreenLink

## Purpose

Leads to a screen. Pressing it opens the destination from the start, even when that screen is already open, so that the same link always lands in the same place.

## Role and Public Components

| Component | Role |
| --- | --- |
| `ScreenLink` | A `next/link` for navigation between screens. Pressing it tells the destination to start over. When the destination is the screen already open, it also closes the open surfaces and returns to the top. |
| `useScreenRestarts` | Counts how many times the screen was told to start over. A component uses it as the `key` of the part whose state should go. |
| `restartScreen` | Tells the screen at a path to start over. `ScreenLink` calls it. |
| `restartOnNextRender` | Tells the screen at a path to start over when it is next rendered, without changing what is on screen now. A screen calls it when it is done with its input and moves elsewhere. |
| `restartsOf` | Returns how many times the screen has been told to start over so far. A component about to be discarded uses it to avoid writing an old value to the URL. |

## Use Cases

- Navigation that stays in place while screens change: the shells' menus and headers.
- Links inside a surface opened over the page. The surface closes on a change of screen, so a link to the screen already open would leave it open.
- A list that reads on as the user scrolls passes `useScreenRestarts(path)` as its `key`, and goes back to its first items.
- A form that has been saved and moves to another screen calls `restartOnNextRender(path)` for itself, so that opening it again shows an empty form.

Use `next/link` as it is for a link that can never point to the screen it is on, and a plain `a` for a skip link or an external site.

## Design

- **It decides on the press, not on arrival.** A navigation to the same screen and a refresh after a Server Action look the same once they arrive. Closing there would close a drawer when a value in it is changed.
- **A screen is the path and the search conditions the router knows.** A screen passes `useScreenRestarts` the names of the conditions it writes to the URL by itself, such as how far a list was read. A difference in those does not make it another screen.
- **It adds no history entry.** The URL is put back to the destination first, and the router replaces the entry when the URL is already the same.
- **A hidden screen starts over when it is next shown.** Only a screen that was told to start over does this. A screen reached by the back action comes back as it was left, unless it was told since.
- **Input is kept unless the screen says otherwise.** Only the parts that use `useScreenRestarts` start over, and a form that should come back empty puts its input inside such a part. The screen's data is fetched again by the navigation itself.

## Responsibility Boundaries

It has no look; the caller passes `className`. It does not know what a screen holds, and what is discarded is decided by the component that holds it.

## Storybook and Tests

It has no story because it has no look of its own; the components that use it have theirs. The tests check that pressing a link to the screen already open closes the surface, tells the screen and returns to the top after the surface has closed, that no history entry is added, that the current screen does not change for another path or other conditions, that only the destination is told, that a hidden screen counts it when it is next shown, and the automated a11y check. Opening in another tab is left to `next/link`.
