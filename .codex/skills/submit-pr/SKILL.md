---
name: submit-pr
description: "Prepare, confirm and publish a Japanese pull request."
---

# Submit Pr

## Preflight and base

1. Check `sh .codex/scripts/gh-read.sh auth-status`, branch, HEAD, worktree status, upstream,
   unpushed commits and existing PR. Require a clean worktree for publication. Stop on a protected
   branch or if authentication or PR lookup fails. Use [commit](../commit/SKILL.md) for pending edits.
2. For an open PR, use its `baseRefName`. If its only pending operation is an issue link, confirm
   it and follow [Link the issue](#link-the-issue). For a new PR, use the live release resolver
   and confirm the base. Ask before replacing a closed or merged PR or selecting a hotfix base.
3. Fetch the actual base. Apply the base-sync decision in [Workflow and Agents](../../../docs/rules.md#workflow-and-agents)
   and use the documented [base-merge](../../../scripts/base-merge/README.md) when the base must
   be incorporated. Preserve a conflicted merge and follow [resolve-merge](../resolve-merge/SKILL.md).
   Recompute the outgoing commits after synchronization. If the remote already has the intended
   HEAD, skip the push. An existing PR without a requested update needs only a status report.

## Review and approval

1. Verify the implementation's required comment pass. Offer [impl-review](../impl-review/SKILL.md)
   and [test-review](../test-review/SKILL.md) separately before publication, with an estimate from
   the actual diff. If a review is selected, return to a fresh publication preflight after review
   and any resulting commits so the approval covers the final HEAD.
2. Read the full diff and commit messages. Draft the title and body in Japanese from
   [the PR template](../../../.github/pull_request_template.md). Include actual verification and
   pending checks. Read each originating issue by its exact URL and use its acceptance criteria
   to decide whether a Development link is ready. Check the actual default branch to explain
   whether the link can close the issue on merge.
3. Present the base, head, outgoing commits, push destination, full title and body, draft or ready
   state, and any link or closure effect. Get approval for the intended outward actions.
   For an existing PR respect the exact confirmation required by AGENTS.md whenever applicable.
   A link-only approval covers the exact PR and issue URLs and the proposed linking action.

## Push and publish

1. Immediately before pushing, verify the current HEAD and branch are the approved publication
   source, the status is clean and the exact remote feature ref is expected. Get fresh approval on
   any change to the approved diff or destination. For an approved existing PR, follow
   [the update sequence](../../../docs/adr/0069-git-workflow.md) and obtain approval for
   the fix comment and reviewer re-request. Use
   `git push -u origin <branch>` when establishing the upstream and `git push origin <branch>`
   otherwise. Keep the hooks enabled and follow
   [Do not pre-run the gates](../../../docs/playbook.md#do-not-pre-run-the-gates).
2. On failure, record the full diagnostic with sensitive values redacted. Recheck local HEAD,
   worktree and the same remote ref. If the intended commit arrived and hook requirements were
   satisfied, check for an existing PR and resume publication. If the remote is unchanged, resolve
   the cause and retry the same authorized push once for a transient transport failure. Recheck the
   remote after another failure. Diagnose hook failures through [repo-ops](../repo-ops/SKILL.md).
   An unexpected remote SHA or uncertain destination must be resolved before another push.
3. Create the approved PR, or verify the existing PR now points to the normal push and re-request
   review from the existing reviewers when the push dismissed approvals. Edit its title
   or body only when approved. Read the actual URL, base and head. After creation run
   `CLOSED_LOOP_CODEX=1 .agents/closed-loop/marks.sh prOpenedAt`.

## Link the issue

Use the approved **Development** link for a complete originating issue. Check the exact issue URL
with `gh pr view <pr> --json closingIssuesReferences --jq '.closingIssuesReferences[].url'`.
Apply the approved sidebar action only if the URL is absent and verify it again. If evidence is
pending, return here after CI. Recheck the PR head, base and default branch before applying the
deferred link, and get updated approval if the scope or closure effect changed. If the link or its
verification is unavailable, report both URLs and the pending link.

## Check CI before reporting

1. Read load with `sh .codex/scripts/make-ai.sh load-status`. Read the PR with
   `gh pr view <pr> --json state,headRefOid,baseRefName,mergeable,mergeStateStatus,statusCheckRollup`
   and use `git ls-remote --heads origin "refs/heads/<base>"` for the live base tip. Record the
   head and base tip. Report a closed or merged PR. Reread transient failures and unknown
   mergeability. Route conflicts through [resolve-merge](../resolve-merge/SKILL.md) on the actual base,
   then recheck the pushed result.
2. If expected checks are missing, allow for scheduling and inspect the
   [workflow triggers](../../../.github/workflows/README.md#trigger-strategy) and
   `gh run list --commit <head-sha>`. Report absent expected checks as pending or unverified.
   Use `gh pr checks <pr> --watch` for queued or running checks. Reread the PR and live base
   when it returns or after 20 minutes without a state change. Restart verification on a changed
   head or base.
3. Read failures with `gh run view <run-id> --log-failed`. Follow an existing later attempt.
   Retry only a first attempt whose failed jobs all show a transient external error before a
   verdict. Verify the run tested the recorded PR head and base, including the tested merge tree
   where applicable, and that failed and dependent jobs can safely run again. After authorization,
   use `gh run rerun <run-id> --failed --repo <owner/repo>`. Reread the attempt after an ambiguous
   submission. Wait for the retry and record both results. Test and lint findings stay on the
   diagnosis path.
4. Read bot findings and the complete output of
   [`make ci-verdict PR=<n>`](../../../.makefiles/README.md#ci-verdict) for reported checks,
   code scanning and unresolved conversations. Verify the checked head and live base. Resolve or
   explain newly introduced findings before reporting acceptance. Start again after an approved fix
   is pushed. Return to [Link the issue](#link-the-issue) when the acceptance evidence is complete.

## Report and follow up

Report the actual URL, base, title, count of published commits, CI result or reason it remains
unverified, and verified or pending issue links. Indicate checks delegated to CI. After publishing,
offer a review of the PR separately from the pre-push review when an applicable reviewer is available.
Use the appropriate review skill and obtain separate approval for external comments.
Run `make ai-dev-tools-network-clean` as the final local action in the PR worktree after successful
publication. Skip cleanup for link-only operations and failed publication. Report cleanup failure
with the published URL.
