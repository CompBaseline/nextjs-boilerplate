# ci-queue

Shows how many of the assigned PRs are running CI, stops the CI of one PR, and starts it again. The implementation behind
`make ci-queue`, `make ci-hold` and `make ci-resume`.

Nothing here runs by itself, and nothing here decides which PR to stop. The rules for using it are held by
[`local-merge.md`](../../.claude/skills/cluster-lead/references/local-merge.md).

## What a slot is

One assigned PR whose CI is running or waiting. A finished PR frees its slot, green or red. The number of slots is `WORKERS`
rounded into 3 to 5, or `SLOTS` as it is. Every call counts again from what GitHub answers; no count is kept.

A slot counts PRs, not jobs. One PR can still fill every runner.

When more PRs run than there are slots, the list names the ones whose CI started last. Starting again does not change that order,
so a PR that was just resumed is not the first to be stopped. A PR that `ci-hold` would refuse is not named, only counted.

## Reading the list

- **Failed, cancelled and unfinished must all be 0 before a merge**, checks that are not required included.
- **Checks that are not GitHub Actions runs are not in the list**, such as the ones an external analysis service posts.
  Read `gh pr checks` for those.
- **A list read right after a push can miss runs.** GitHub registers them over time. `一覧は未確定` stays for two minutes after the newest
  run was created; read the list again once it is gone.
- **A failed run stays counted even when a newer run of the same workflow passed.** Some workflows also start on a label and pass without
  checking anything, so the newer pass does not show that the failure is gone. Rerun the failed run to clear it.
- A run that `ci-hold` stopped stays counted as cancelled until it is started again, for the same reason. It is read on its own when the
  list misses it.
- Other results count the newest run of each workflow. A run that was skipped as a whole does not replace an older one.
- `判定不能` means that a run on that head cannot be tied to one PR, such as when two PRs share a commit, or that
  a run does not match the record of a stop. No numbers are shown, and neither the free slots nor the PRs to stop are named.
- `残り` is the number of jobs that run even when their run is cancelled. A run with nothing else left takes no slot.
- An answer that cannot be read, such as a count that does not match or an unknown state, ends with no list. When only the PRs outside the
  assignments cannot be read, the list of the assigned ones is still shown.

## What it touches

Only runs of the PR given by number, on its current head, started by `pull_request`. It refuses a PR that is closed, comes from a fork,
has another author, has auto-merge on, or does not target `release/*`, and it refuses when it cannot tell whose run it is. It does not know
the assignments, so check the number before you type it.

`deploy-docs` is never stopped or restarted. It shares one concurrency group with the live delivery, and a rerun could push out
a delivery that is waiting.

## Stopping and starting again

| | `ci-hold` | `ci-resume` |
| --- | --- | --- |
| Acts on | Unfinished runs | Runs in the record that are still cancelled at the recorded attempt |
| Before starting | Reads the record of an earlier stop, if there is one | Refuses when the head or the base branch differs from the record, or when the PR conflicts |
| Before each run | Reads every run it looks at again, and decides up to ten runs to send from that single read. Reads the PR again right before each one, and stops when the head or the base moved | The same |
| Record | Adds the run to `tmp/ci-queue/<PR>.json` just before cancelling it | Only read |
| Ends when | Two reads in a row find nothing to stop and the same runs | Every run in the record has left the recorded attempt, or ended without being cancelled |

- **When one answer does not settle, nothing more is sent.** `判定不能` means that a run cannot be tied to this PR, that a run went back to
  an older state than the one read before, or that a run does not match the record. An answer that cannot be read ends the command too.
  Only a list whose count does not match its total is read again, within the 18 times given below and with nothing sent, because
  GitHub returns such a list while many runs change at once.
- **A run is read one by one, not only from the list**, because GitHub's list can miss a run that is going. A run seen once is read every
  time all runs are read again, even after it has ended or when the list no longer shows it.
- **A run can still appear after a stop has ended.** Read the list again after a stop that followed a push.
- **Only what this tool sent a cancel for is started again.** A failure stays red, and a run cancelled by something else is only shown. When
  the answer to a cancel was lost, the run stays in the record, because it may have been cancelled.
- A newer run of the same workflow does not take the place of a stopped one, because it may have checked nothing. While another
  run of that workflow is going, on an earlier head of the PR too, the command waits, since a rerun would cancel it. It does not
  wait for a run that belongs only to another PR from the same branch, which has its own concurrency group.
- When the same workflow was stopped twice on one head, both runs are started again, one after the other. The command reads again up to 18
  times, ten seconds apart; when it ends with a run left, run it again after the first one has finished.
- A resumed check sees the merge commit of its first run. When the base moved after the stop, the command says so and goes on; whether
  that result still means anything is for the caller to judge.
- The record belongs to the worktree that made the stop. Without it, `ci-resume` refuses.
- When a command ends early, run it again. It decides what is left from GitHub's answers at that moment, so a rerun that was just sent and
  does not show yet can be sent again.

### What can change after the last read

GitHub offers no way to send only when nothing has changed. Do not push to the PR, add a label to it, or run a second command on it while one
is running. When something moved in between:

| What moved | Harm | How to put it back |
| --- | --- | --- |
| `ci-hold`: the run ended | None. GitHub refuses the cancel | Nothing |
| `ci-hold`: the head moved | None. The run was on the old head | Stop the new head again, if it still has to wait |
| `ci-resume`: another run of the same workflow started | One of the two is cancelled | Read the list. Once the other one has ended, start the cancelled one: `ci-resume` when it is in the record and still at the recorded attempt, `gh run rerun <ID>` when it is not |
| `ci-resume`: the head moved | The rerun of the old head can cancel the run of the new one | `gh run rerun <ID>` for the cancelled run of the new head |

## Exit codes

0 is done, or there was nothing to do. 1 is refused, or something is left. 2 is that GitHub or the arguments could not be read. `make`
turns every failure into 2, so read the message there.

## When a workflow changes

The jobs that outlive a cancel and the workflows it never touches are lists in [`runs.ts`](runs.ts).
[`ci-queue.gate.test.ts`](../ci-queue.gate.test.ts) compares them with the workflow definitions and fails when they differ.

## Related ADRs

- [0069](../../docs/adr/0069-git-workflow.md) — PRs target a release line
- [0076](../../docs/adr/0076-inspection-declaration-discipline.md) — a state that cannot be read is not shown as zero
- [0078](../../docs/adr/0078-script-structure.md) — separating the entry point from the decision
