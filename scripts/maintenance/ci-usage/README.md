# PR CI runner usage

Compares selected PR commits using the Jobs API. It reads GitHub through an authenticated `gh` session and prints JSON.

```sh
pnpm exec tsx scripts/maintenance/ci-usage tmp/ci-usage-input.json
```

## Input

Supply comparable PR heads in the two periods. Use full SHAs and the PR number in the repository.
If GitHub no longer includes PR associations on some runs, add `verifiedRunIds` to that head only after independently verifying
that every unassociated run belongs to its PR. The report excludes heads with unresolved or conflicting run associations.

```json
{
  "repository": "owner/repository",
  "before": {
    "heads": [{ "pr": 12, "sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }],
    "templateJobs": [
      { "workflow": ".github/workflows/ci.yaml", "job": "test / test", "retained": true }
    ]
  },
  "after": {
    "heads": [{ "pr": 14, "sha": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }],
    "templateJobs": [
      { "workflow": ".github/workflows/ci.yaml", "job": "test / test", "retained": true }
    ]
  }
}
```

Use each period's stripped template to classify every observed job as retained or removed. Match each pair by the workflow path and
exact job name returned by GitHub, including any reusable workflow or matrix suffix. Omit `templateJobs` to collect an upstream-only
inventory. The report names unclassified jobs and their counts. A period's template projection stays empty until its classification
is complete. To measure a repository created from the template, use that repository and its own two cohorts.

## What the report counts

- The comparison uses PR runs with a completed, non-cancelled first attempt after their registration window. It reports excluded
  heads and their reasons separately. A completed head with no started hosted jobs contributes a zero.
- Job and elapsed times come from the [Actions Jobs API](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run).
  Skipped jobs, self-hosted jobs and cancelled jobs without a runner assignment contribute zero. An unrecognized assigned runner
  group or missing runner data excludes the head.
- Runner seconds are summed across jobs. Rounded job minutes round each job up separately. An assigned job with identical timestamps
  counts as one rounded minute because the timestamps have second precision. These minutes are an estimate based on
  [GitHub's billing rule](https://docs.github.com/en/billing/reference/actions-runner-pricing).
- Elapsed time per head spans workflow creation to completion of the last job in that scope. The report gives totals and medians for
  job count and runner usage, and the median and nearest-rank P95 for elapsed time. Template figures project the same recorded jobs
  onto the retained set. Actual billing and scheduling in another repository depend on its runs.

## Related ADRs

- [0072](../../../docs/adr/0072-ci-configuration.md) defines how CI work is scheduled.
- [0076](../../../docs/adr/0076-inspection-declaration-discipline.md) defines how to report incomplete observations.
