# HeldNotice

## Purpose

Tells the user what became of an earlier submission that the tab kept, and how the latest submission failed.

## Role and Public Components

| Component | Role |
| --- | --- |
| `HeldNotice` | The notice. Shows nothing when there is nothing to tell, and keeps an empty status region in place. |

## Use Cases

Use it in a form that sends through [`use-held-submission`](../../README.md#operations). Pass what the hook returned as `held`. When the operation is sent from a confirmation dialog, place it next to the fields and pass `isCovered` while the dialog is open: the dialog shows the failure itself.

For an operation recorded under [0083](../../../../docs/adr/0083-submission-record.md), use [`submission-notice`](../../patterns/submission-notice/README.md).

## Wording

The caller passes one heading, `failureTitle`, for a submission that did not go through. For one that may have, [`submission-title.ts`](../../../model/submission-title.ts) supplies the heading, the same on every screen. **A submission whose outcome is unknown never gets the heading of a failure**: it may have gone through. The sentences about the earlier submission are the same on every screen, so this component holds them.

## How It Reaches Assistive Technology

Checking an earlier submission, and learning that it went through, are announced as a status. The region that announces a state stays in the document while it is empty, because a status that appears together with its text may not be read out. A failure is an alert. When the earlier submission cannot be checked, the button that checks again is inside the alert.

## Responsibility Boundaries

It does not decide the outcome, keep the submission or send it. It is a client island, because it calls the operation the hook gives it.

## Storybook and Tests

Storybook covers checking, an earlier submission that cannot be checked, one that went through, a failure, a submission that was not sent because the content was hidden, and an unknown outcome. The tests cover the heading of each, checking again, and the automated a11y check.
