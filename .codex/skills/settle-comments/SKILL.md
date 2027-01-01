---
name: settle-comments
description: "Decide which comments and TSDoc a change requires."
---

# Settle Comments

## Scope and mode

At implementation close, use the touched declarations as scope. For a standalone run, confirm
the paths or base comparison and whether it is report-only. Read
[Comments and Documentation](../../../docs/rules.md#comments-and-documentation),
the nearest owning README and the design index before judging comments. Exclude generated
artifacts. Read each comment in full alongside the named declaration, including nested functions
and the tests in scope.

## Audit and aggregate

1. Check each claim for an existing evaluator or a contradiction with current behavior.
   Verify TSDoc tags against the actual signature. Check a test explanation against the case
   name and observable assertion.
2. Decide where the claim belongs. For a move, identify the canonical destination and draft
   the complete destination text. Keep only a necessary reference at the declaration.
3. Compare comment blocks within and across files for repeated or fragmented rationale and
   excessive total prose. Use exact-text search to seed the comparison. Resolve the owner of
   each repeated claim before proposing consolidation.

If delegating, pass the exact files and authorities to [comment-reviewer](../../agents/comment-reviewer.toml).
Reviews are read-only. The coordinator collects findings, checks cross-file duplicates and owns
approval and writes. Use the same criteria inline when independence is optional; report an
unavailable independent reviewer when required.

## Approve, apply and verify

Report the audited scope and counts by keep, shorten, remove, already enforced, move and
consolidate. Give each proposed change its source, reason and complete replacement or destination
text. In report-only mode stop after reporting. Otherwise obtain approval before any comment write.
Apply only approved changes, including the destination and mirror for a move.

Reread the edited comments with their declarations, confirm tags, links and destination placement,
and check whether each remaining comment is understandable without following links. Follow
[Do not pre-run the gates](../../../docs/playbook.md#do-not-pre-run-the-gates), using the smallest
local check once when needed. Report what changed, what was deferred and any verification gap.
