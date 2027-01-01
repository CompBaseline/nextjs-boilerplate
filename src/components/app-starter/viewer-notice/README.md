# ViewerNotice

## Purpose

Tells the user that the viewer of the screen changed or could not be confirmed, and offers one action.

## Role and Public Components

| Component | Role |
| --- | --- |
| `ViewerNotice` | The notice for one reason. |

## Use Cases

Place it once, at the top of the screen body, outside the content that is removed. When several parts were removed, the caller chooses the reason. For a request the server refused, use [`auth-state-feedback`](../auth-state-feedback/README.md).

## Wording

The four sentences are the same on every screen, so this component holds them. When nobody is signed in, the action leads to signing in; otherwise it reloads the screen.

## How It Reaches Assistive Technology

It is an alert, and its heading takes the focus when nothing else holds it. When the user is working in content that stays, the focus does not move. When the reason changes, only the sentence and the action change. `onAppear` hands the heading to the caller once, so that the caller can close a menu that covers the notice and move the focus there.

## Responsibility Boundaries

It does not decide whether the viewer changed, reload, or build the address of the sign-in screen. The link is a document navigation, not a prefetched one. It is a client island, because it moves the focus.

## Storybook and Tests

Storybook covers the four reasons. The tests cover the sentence and the action of each, the focus, and the automated a11y check.
