# Retake CI inheritance

This tool decides whether a baseline retake can reuse CI results from the immediately preceding commit on the same pull request.
[CI](../../../.github/workflows/ci.yaml) uses its answers to schedule jobs. [CI Gate](../../ci-gate/README.md) and
[`make ci-verdict`](../ci-verdict/README.md) independently read the evidence for any inherited result.

## Eligibility

- The new commit has one parent and changes only the existing `baseline/images` gitlink. A bot push to an existing same-repository PR
  is the trigger for looking up that parent's results.
- The PR's base tip matches the event's base SHA, the previous head contains that SHA, and the previous CI run recorded it as the
  first parent of the checked-out PR merge commit. `app-build` checks out the same SHA for the bundle comparison.
- GitHub must identify one completed CI run for the same PR and previous head. Its recorded attempt must have actually passed
  `test`, `app-build`, `dast`, and `purge-verify` where that check exists. This includes every required test machine and a
  successful bundle comparison against a successful base build.
- The parent head and the recorded merge commit must have no other failed, cancelled, or unfinished checks apart from the comparisons and gates whose results the child
  will determine again. Image comparison and approval, static checks, scans, and the checks on the merge queue commit still use
  their usual inputs.

Missing evidence, changed results, a changed base tip, or a PR whose parent already skipped the requested checks all lead to the
usual scheduling. The first usable parent must have run a CI definition that recorded the base SHA.

## Measuring the change

For each of the seven days before and after deployment, collect single-parent, gitlink-only retake commits and the completed PR CI
run for each commit. Record run IDs and attempts. Keep cancelled, unfinished, missing, and ambiguous runs out of the comparison
and report how many were excluded. Use the same cohort definition on both sides.

For each eligible run, record job count, the sum of job runtimes, and the sum of each job's runtime rounded up to a whole minute.
Exclude jobs that never started and report any excluded jobs. Report median and nearest-rank P95 from the run's creation to its
last completed job, including runner wait. Prepare separate totals for the full CI workflow and for its jobs that remain after
the template's sample and upstream-only sections are removed. Rounded minutes estimate private-repository billing before any
runner pricing or allowances.

Anchor both windows at the integration time.

## Related ADRs

- [0072](../../../docs/adr/0072-ci-configuration.md) defines the required checks and the CI trust boundary.
