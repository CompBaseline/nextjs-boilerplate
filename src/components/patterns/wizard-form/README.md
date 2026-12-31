# WizardForm

## Purpose

A frame for input split into several steps. It divides input that would be too much to show at once — an application, a registration, a setup — into steps.

## What It Holds

**Only which step you are on now, and moving between steps.**

| Holds | Does not hold |
| --- | --- |
| Keeping the current position, moving back and forth, jumping straight to reached steps | Each step's fields |
| Showing progress (composing `Stepper`) | Validation rules |
| Each step's heading and region | Submission |
| Swapping the action on the last step | Saving partway |

The caller decides whether the user may proceed and passes the result as `blocked`. Validation itself does not enter this component.

The current position and the steps completed with "Next" are tracked by step `id`, and the steps that can be visited end at the first one not completed. If a step is inserted before the current position, **the wizard goes back to the inserted step**; if one is inserted after it, the steps beyond cannot be reached until it is completed. If the current step is removed, **the wizard starts over from the first step** and does not keep the record of completed steps. A step that is removed and comes back has to be completed again, because its contents were discarded.

The text of the forward action is one for the whole wizard (`nextLabel`), but giving a step its own `nextLabel` rephrases only the destination from that step. Give it only on steps where the destination means more than "the next step" (such as the second-to-last step proceeding to confirmation).

```tsx
<form action={submitApplication}>
  <WizardForm
    label="利用申請"
    steps={[
      { id: "applicant", title: "申請者", content: <ApplicantFields />, blocked: !isNameFilled },
      { id: "confirm", title: "確認", content: <Confirmation /> },
    ]}
    submit={<Button type="submit">申請する</Button>}
  />
</form>
```

## Only reached steps are built, and they stay in the DOM afterwards

**The contents of steps not yet reached are not built.** A step that has once been the current position is only hidden with the `hidden` attribute when left, and **is not unmounted**.

Building waits until a step is reached so that opening the wizard does not pay for every step. For a step whose contents include a `next/dynamic` component, fetching that chunk starts when it mounts (ADR [0052](../../../../docs/adr/0052-performance-budget.md)). Steps with inputs and read-only steps are treated the same. If a step was not rendered before being reached, there are no values and no bytes paid; once reached, they have already been paid.

Reached steps are not unmounted so that submitting with `<form action>` does not drop the input values of other steps. With `hidden`, the values stay in the form while the step drops out of assistive technology and layout. `display: none` is not applied through a class, because the purpose is to keep the values.

Thanks to this property, submission can happen once, on the last step, for all steps together. ADR [0033](../../../../docs/adr/0033-form-mutation-ux.md)'s `<form action>` + `useActionState` can be used as is.

**The submission has the values of every step because every step passes through the current position at least once.** "Next" advances only one step at a time, and the steps reachable from the progress indicator are limited to those already reached. If jumping to unreached steps were allowed, the values of unbuilt steps would not be sent.

## Focus moves when the step changes

Focus moves to the region of the destination step. Otherwise focus stays on the pressed button, and keyboard and screen-reader users are not told what changed.

**It does not move on first display.** Taking focus right after opening would skip over the preceding context.

A step is a set of form controls, so it is represented as a `fieldset`, with the step name given as its `legend`.

## Progress

`Stepper` is composed **horizontally**. It owns the sequence of steps, `aria-current="step"` for the current position, and distinguishing passed from unreached steps. The progress indicator's name becomes "〈label〉の進捗" ("progress of 〈label〉"). It is not stacked vertically because that would push the area above the inputs down by the number of steps, making the user scroll before starting to enter anything.

**Any step reached at least once can be visited directly from the progress indicator.** There is no reason to make the user retrace in order, and going back from the confirmation step to fix one place takes the shortest path. Steps not yet reached cannot be pressed — `blocked` owns the decision of whether the user may proceed, and being able to skip ahead would bypass that decision.

**While the current step cannot be completed, steps ahead cannot be reached from the progress indicator either.** Stopping only "Next" means nothing if the progress indicator still allows jumping. Going back is not stopped — going back does not claim the step was completed.

**`locked` keeps the user on the current step.** Neither going back nor jumping from the progress indicator is possible. Use it while what was sent must not change (a submission whose outcome is not yet known — [`use-submission-key.ts`](../../use-submission-key.ts) returns it as `outcomeOpen`). Telling the user why is the caller's job.

Whether a marker appears and whether a step can be pressed are separate conditions. **There are steps that were reached but not passed**; they can be visited but get no marker. Conversely, returning to a completed step keeps its marker even while it is the current position (`Stepper`'s `passed`).

## Responsibility Boundaries

The caller owns submission. On the last step it only places the element passed as `submit` instead of "Next"; this component does not submit.

**Before the last step, pressing Enter in an input does not submit the form.** The wizard places a disabled submit button that receives Enter in place of the form's other submit buttons. The first submit button in the form is the one that receives it, and completed steps stay in the form while hidden. So do not put any other submit button in the form, whether before the wizard or inside a step; make such buttons `type="button"`. Only the button passed as `submit` submits the form.

**Give each step an `id` that is unique in the sequence, and keep the same `id` for the same step.** Completed steps are remembered by `id`, so reusing one for a different step lets the form be submitted without showing that step.

It also does not own saving partway. If needed, the caller does it in the same place it computes `blocked`.

When leave prevention is needed, use [`unload-guard`](../../app-starter/unload-guard/README.md) and [`navigation-guard`](../../app-starter/navigation-guard/README.md) together.

## Storybook and Tests

Storybook covers a three-step application, a case with only two steps, swapped text, the caller deciding whether the user may proceed, and the current step locked. The tests cover the initial position, that steps not displayed drop out of assistive technology, that the contents of steps not yet reached are not built, the current position in the progress indicator, moving back and forth, that the first step cannot go back, swapping the action on the last step, `blocked`, that the values of hidden steps stay in the form, moving focus and not taking it on first display, swapped text and per-step `nextLabel`, jumping straight to reached steps from the progress indicator, not jumping to unreached steps or past `blocked`, not moving anywhere while `locked`, that a returned-to step keeps its marker, starting over from the first step when steps are removed and the current position falls outside the sequence, steps inserted before and after the current position, a removed step coming back, that Enter submits only on the last step, that submission belongs to the caller, and the automated a11y check.
