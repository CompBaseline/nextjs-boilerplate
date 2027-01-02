# ci-verdict

Answers whether a PR may be merged as far as its checks go. It is the implementation of `make ci-verdict PR=<n>`.

It only reads. It does not look at the review record, the assignment or the approval of baseline images; those belong to
the merge procedure.

## How it answers

| Exit code | Meaning |
| --- | --- |
| 0 | Every check below passed. stdout is the SHA of the head it checked, and nothing else |
| 1 | The PR may not be merged yet. stderr lists every reason |
| 2 | GitHub's answer could not be read, so there is no verdict |

`make` turns 1 and 2 into one failure, so read the text. Merge with `gh pr merge <n> --match-head-commit <SHA>`. A head that moved after the
verdict is then refused by GitHub.

## What makes it say no

| What it reads | Says no when |
| --- | --- |
| The PR | It is closed, conflicts with its base, or is behind it. GitHub has not worked out yet whether it conflicts |
| Runs of GitHub Actions on the head, started by `pull_request` | One failed, was cancelled or has not finished. Required or not makes no difference. It cannot tell which PR a run belongs to. A run is finished in the list while one of its checks is not |
| Results inherited after a [baseline retake](../inherit/README.md) | A skipped check lacks a reason in the CI run, or the parent's results or the base SHA no longer support the claimed inheritance |
| Checks and commit statuses from outside GitHub Actions | One failed or has not finished |
| The check code scanning adds for each tool | It has an annotation, which is a new finding, even when its conclusion is success. Its result could not be processed. A job ran the scan, but the check is not there or the report was not sent |
| Review conversations | One is unresolved, an outdated one included |

It also says no when there is no run at all, and until two minutes have passed since the newest run was created. GitHub registers runs over time,
so a list read right after a push can miss some.

After reading everything it reads the PR, the runs, the checks and the conversations again. When any of them changed meanwhile, it says no.

## What to know when reading it

- **A failed or cancelled run stays counted even when a newer run of the same workflow passed.** Some workflows also start on a label and
  pass without checking anything, so the newer pass proves nothing. Rerun the old one to clear it. Only `baseline-approval` and
  `label-gate` are judged by their newest run that was not skipped, because each judges from scratch and a label starts a new run.
- **A skipped check is listed by name and does not say no.** Neither does a workflow that never started, since nothing reports it.
- **The answer holds only for the moment it was read.** A label or a rerun can start a check on the same head afterwards, and
  `--match-head-commit` does not stop that. Run it right before the merge.
- **No list of required checks is used.** Renaming a required check needs no change here.
- **`ci-gate` or `label-gate` passing is not taken as evidence.** The checks they stand for are read one by one.

## Files

| File | Owns |
| --- | --- |
| `index.ts` | Talking to GitHub, printing, the exit code |
| `verdict.ts` | What makes the answer no |
| `answers.ts` | Reading GitHub's answers that only this tool needs |
| [`../../lib/actions-runs.ts`](../../lib/actions-runs.ts) | Reading runs, jobs and PRs, shared with `ci-queue` |

A workflow that sends a report to code scanning is listed in `verdict.ts` with the step that scans, the step that sends the report and the name of its check.
[`ci-verdict.gate.test.ts`](../gates/ci-verdict.gate.test.ts) fails when a workflow and that list differ.
