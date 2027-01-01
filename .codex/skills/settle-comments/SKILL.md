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

## Audit stages and modes

For standalone work, offer explicit paths, base diff, owning layer or cancel. A caller-provided
scope can proceed. Resolve confirmation or report-only before opening targets. Treat a request
for automatic application as a request to group eligible proposed edits for approval under the
shared confirmation rule. If modes conflict, resolve them before auditing.
Report-only lists findings and their exact landing forms without writing.

Enumerate eligible files, exclude generated output and group declarations by owning directory.
Rank groups by number of comment lines to decide reading order. Include tests and compare their
comments with case names and assertions. Read each reviewer's scope and the applicable standard.
For independent groups, delegate read-only to the named comment reviewer when available and
aggregate before making approvals. Otherwise perform the complete passes sequentially.

1. For each comment, identify a mechanism that checks the fact if one exists. A public contract
   can still need its required TSDoc. Report the exact evaluator, declaration and any missing
   required tags. A statement contradicted by the source is an individual finding.
2. Decide jurisdiction for what survives. Read the nearest README and the ADR and design indexes
   before calling a destination canonical. A required move names both the owner and exact landing
   text. A statement already held at its destination can leave a shorter reference.
3. Inspect each owning group as a whole. Scan for repeated long comment text across files, then
   read each cluster in full to distinguish duplication, split rationale and excess volume.
   Report clusters across directories even when each comment passes by itself. A consolidation
   has one owner, a list of all call sites, retained facts and the replacement at every site.

## Present decisions and apply in order

Show audit counts per group, including keep, shorten, remove, already enforced, move, consolidate
and required TSDoc. Include scope size, cross-directory clusters and verification gaps. Show the
complete text and evidence for every change proposed. Present a consolidation as one decision
with all its members. Highlight contradictions, moves to other documents and policy decisions
separately from straightforward shortens. Ask before applying. Before a decision involving an
ADR, follow the governing documentation workflow and preserve protected content.

Write an approved destination before shortening or removing its source. If the destination already
contains the rationale, verify the existing text before editing the source. Update approved
mirrors from their canonicals. Reopen all members of a consolidation in full and compare the
retained facts and links. Verify the remaining comment can be understood when the link is not
followed. Report each applied or deferred group and the checks actually run.
