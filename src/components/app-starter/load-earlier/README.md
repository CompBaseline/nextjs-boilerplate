# LoadEarlier

## Purpose

Placed at the start of a list that opens at its latest part, it loads the part before what is shown.

## Role and Public API

| Component / Type | Role |
| --- | --- |
| `LoadEarlier` | Renders the action and the state of loading. |
| `LoadEarlierState` | A discriminated union representing the state of loading. |
| `useLoadEarlier` | Reads once per press and returns the state to pass to `LoadEarlier`. |

## It loads only when pressed

Reaching the start does not load anything. The list grows above the position being read, so loading on arrival would keep adding above it for as long as the user stays there. [`LoadMore`](../load-more/README.md) is the counterpart at the end of a list, where approaching the end starts the next part.

## While loading and after a failure

While loading, the action stays in place, keeps its size and its focus, and does nothing when pressed. After a failure the text says so and the same action tries again. When everything has been read, nothing is rendered; if the focus was inside the frame, it moves to the frame passed as `frameRef`.

When the person the screen was opened for is no longer the one signed in, the state becomes `stopped`: only text is shown, and the screen does not reload itself. If the button had the focus, it moves to the frame here too.

## Responsibility Boundaries

It owns neither the fetching nor the list. `read` fetches, and `onRead` adds what arrived and answers whether anything is left. Keeping the item being read in place belongs to the frame that scrolls ([`MessageScroller`](../../design-system/container/message-scroller/README.md)).

## Storybook and Tests

Storybook checks the 5 states: idle, loading, failed, stopped and exhausted. Tests check what each state renders, that a press reads once, trying again after a failure, showing a failure while idle when the earlier part is known to be unread, where the focus goes, stopping when the person changed, telling that the sign-in ended, that leaving the screen cancels the read, and automated a11y checks.
