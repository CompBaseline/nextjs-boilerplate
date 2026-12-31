# SubmissionNotice

## Purpose

Tells the user about an earlier submission that is not settled, or about one that was stopped, together with what they can do next.

## Role and Public Components

| Component | Role |
| --- | --- |
| `SubmissionNotice` | The notice. Renders nothing when there is nothing to tell. |
| `CompletionHeading` | The text of a heading that reports a success. Once it is in view, it reports that the success was shown. |

## Use Cases

Use it for an operation recorded under [0083](../../../../docs/adr/0083-submission-record.md). Place it inside `SubmissionRecordProvider` ([Operations](../../README.md#operations)) and outside the content that can fail or be replaced, so that it stays when the content does not.

When the operation is sent from a confirmation dialog, place a second one inside the dialog with `inDialog`. While that one is mounted, the one outside is not shown: what lies behind an open dialog does not reach assistive technology.

For the result of the submission just made, use [`form-feedback`](../../app-starter/form-feedback/README.md) or a toast. This notice is not a place for it.

## Wording

The caller passes `words`: the noun of the operation, where to check when it cannot be settled here, and the sentences only that operation needs. The sentences common to every operation are held by `notice-content.ts`, so that the same situation reads the same on every screen.

When the user has to see what was sent before settling it, give the provider `readTerms`, which turns the recorded content into rows. The notice then lists them under a heading of its own. When `readTerms` returns null, the notice says that the terms could not be read and offers neither checking nor going on.

**Every situation that stops a submission says so and shows a way out.** When you add a reason to stop, add its sentence and its actions there; the type check fails until every reason has one.

## How It Reaches Assistive Technology

It is an `Alert`, so its appearance is announced. When a submission is stopped, focus moves to the notice if it was on a button or on nothing. It is not taken from a field the user is typing in. When the action the user pressed disappears and focus would be lost, it moves to the notice, or to the heading of the screen given by `headingId` when the notice is gone too. A notice inside a dialog does not do this.

## Responsibility Boundaries

It does not own what is recorded, when it ends, or the sending. It reads the state from the provider and calls the operations the provider gives it.

It is a client island: it needs the state of the provider, focus and the viewport.

## Storybook and Tests

Storybook covers an unknown outcome, one that can no longer be checked, a success not yet seen, two unknown outcomes side by side, what was sent, content that cannot be read, and a narrow screen. The sentences of each operation are covered by the stories of the feature. The tests cover the sentence and the actions of every reason, moving focus, the switch to the dialog, reporting once in view, and the automated a11y check.
