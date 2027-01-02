# ci-gate

Gathers the checks of one pull request into one verdict, so that a ruleset can require one name for all of them.
The implementation behind the `ci-gate` job of [`ci.yaml`](../../.github/workflows/ci.yaml).

`label-gate` ([`label-gate.yaml`](../../.github/workflows/label-gate.yaml)) uses the same implementation for one question
that `ci-gate` cannot answer: whether the measurements that `run-a11y` and `run-lighthouse` started have passed.

**The two jobs in this repository do not run it and pass at once**; it runs once boilerplate-only material is stripped. <!-- boilerplate-only:line -->

## What it looks at

- **The jobs it waits for** (`needs`) — every one has to be `success`. A skipped job is red too, unless `static` passed and
  answered `false` under the name of that job. The answer means that the change cannot reach the check, and no answer leaves it red.
  For a baseline retake, the gate also verifies a claimed [inherited result](../delivery/inherit/README.md) against the parent
  and the PR's base SHA before accepting a skipped job.
- **The other workflow runs** that a `pull_request` event started on the same head commit of the same pull request

It reads the list again until nothing is unfinished and two readings in a row agree, because a run can be added while it
waits.

Before it turns green, it compares the list of runs with the list of check suites for the same commit. The list of runs
can leave a run out with a count that still matches. While a check suite has no run, or the two lists give a different
conclusion, it waits. Reading the check suites takes `checks: read`.

| What it finds | Verdict |
| --- | --- |
| `success` / `skipped` / `neutral` | Not red |
| A first attempt that was cancelled, and a later run of the same workflow that GitHub ties to the same pull request | Not red; the later run answers |
| A cancelled run, and no such later run | Red |
| A cancelled re-run | Red, whatever ran later. The list shows only the latest attempt, so an earlier failure would disappear with it. Re-running that same run clears it; the reason names it by number |
| Any other conclusion, including one it does not know | Red |

**A failure stays red even when a later run of the same workflow passes.** Some workflows run their expensive steps only
when a label is there, so the later run may have passed without checking anything. Re-running the failed run clears it.

## What it does not look at

- **Earlier runs of its own workflow.** A later run starts the same jobs again and answers for the same commit. That a
  failure stays red is about the other workflows.
- **Another workflow that did not start.** It counts what ran and cannot know what should have run.
- **A workflow re-run by hand after the verdict.** It does not change a verdict already given. Re-run the gate to have it
  counted.
- **A measurement a label starts**, when it starts after the verdict. `label-gate` waits for it. Require it separately.
- **`baseline-approval`**, because it waits for a person. Require it separately.
- **Other jobs of its own workflow that are not in `needs`.** `make actions-required-check-lint` fails on one that was
  left out.

## What `label-gate` looks at

It keeps a measurement that was asked for and failed from being merged unnoticed, and nothing more. Someone with write access can still avoid a measurement through labels and pull requests.

It starts on every push and on every label, and judges from scratch each time. A run that replaces a waiting one therefore takes over what that one was waiting for.

| What it finds | Verdict |
| --- | --- |
| No measurement label was ever attached, and no failed measurement on the commit | Green |
| A label was attached, and no measurement created since then is listed yet, or one has not finished | Waits, up to 60 minutes |
| A label was attached, and every measurement passed in two readings in a row | Green |
| A cancelled measurement that gave way to one created after the label | Not red; the later one answers |
| A re-run measurement that was cancelled | Red |
| A re-run measurement that has not finished, asked for or not | Waits, up to 60 minutes |
| A failed measurement on the commit | Red. Re-running the failed run and then `label-gate` clears it. Attaching the label again does not |

**Removing a label does not take the request back.** A measurement that was asked for is waited for, and counts, after its label is gone. A run that starts again on the same commit measures again too, whether it was re-run or started by another label or by reopening the pull request. Only a new push starts from the labels attached now.

`MEASUREMENTS` in [`measurements.ts`](measurements.ts) names the labels and the workflow each one starts. When another label starts a measurement, add it there.

## It turns red when it cannot answer

A verdict it could not reach is never green, because a green that checked nothing looks the same as a green without
violations. The log says which of these it was:

- 25 minutes have passed and something is still unfinished
- It finds a newer run of the same workflow for the pull request. It can miss one on another commit, but a required check
  is judged on the latest commit
- GitHub refuses the request, the response cannot be read, or the list is incomplete three times in a row

A failed connection, a 5xx and a rate limit are read again within the same 25 minutes. The request allowance is shared by
the whole repository, so it waits for the reset once fewer than 100 requests are left.

## Running it

| Call | What it does |
| --- | --- |
| `node scripts/ci-gate/index.ts` | Gives the verdict. Exit code 1 is red, and 2 means that an environment variable is missing |
| `node scripts/ci-gate/index.ts --labels` | Gives the verdict of `label-gate`. The exit codes are the same |
| `node scripts/ci-gate/index.ts --once` | Reads both lists and gives no verdict. It shows that the token and the response are usable |

It runs on Node alone, without installing the dependencies, so it imports nothing from `node_modules`.
