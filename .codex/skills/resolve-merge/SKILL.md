---
name: resolve-merge
description: "Resolve a base merge using each file type's owning procedure."
---

# Resolve Merge

## Resolve scope and base

1. Resolve dry-run mode, any class restriction, the actual PR base, the local state and
   `MERGE_HEAD`. The existing PR base is authoritative. Ask for a hotfix base. Verify that
   a base passed by another workflow still matches the PR.
2. In dry-run, inventory an existing merge without changing files or index. If no merge
   has begun, report the commands that would run and that the unresolved paths are unknown.
   In apply mode, use [base-merge](../../../scripts/base-merge/README.md) if needed. If it
   fails without an unmerged path, diagnose it before starting conflict resolution.

## Classify and resolve

List all unmerged paths using `git diff --name-only --diff-filter=U` before resolving any.

| Class | Source and resolution |
| --- | --- |
| Generated OpenAPI and adapters | Resolve the contract source first. Use the generator from [the OpenAPI guide](../../../openapi/README.md). |
| Generated tokens | Resolve primitive and theme inputs first. Regenerate with the owning [token workflow](../../../tokens/README.md). |
| pnpm lockfile | Resolve manifests first. Regenerate using the repository's pinned pnpm and authorized install procedure. |
| Action and image pins | Use the resolver and apply targets for [actions](../../../.makefiles/README.md#github-actions-sha-pins) and [images](../../../.makefiles/README.md#container-image-digest-pins). |
| Baseline gitlink | Inspect both referenced commits locally. Preview new images if needed. Obtain separate approval before a target publishes to the baseline repository. |
| Append-only registries | Combine distinct keys. Return duplicate keys to a human for a semantic decision. |
| Japanese mirrors | Resolve the English canonical file first, then use [canonicalize-doc](../canonicalize-doc/SKILL.md). |
| Other paths | Preserve the conflict for a human semantic decision. |

Resolve editable sources before generated output, stage only explicit paths, and respect a
requested class restriction. Report excluded unresolved paths. Reconcile applicable derivations
even after a clean merge when their inputs changed. Follow each resolver's deterministic check
and report its full result. Search for remaining uses of renamed or removed symbols. Leave
general lint and tests to CI under [Do not pre-run the gates](../../../docs/playbook.md#do-not-pre-run-the-gates).

## Confirm the resulting state

Read `git status`, the entire unmerged list and `git diff --cached --check`. If an unresolved
path or resolver failure remains, report the resolved classes, remaining paths and verification
results. Preserve the current state for the unresolved decision.

If mechanically clean and `MERGE_HEAD` remains, obtain approval before making the merge
commit. Use `git commit --no-edit` with hooks enabled. For a completed merge that has ordinary
follow-up edits, use [commit](../commit/SKILL.md). Route publication through
[submit-pr](../submit-pr/SKILL.md) with its separate approval. Record the final HEAD and status.

## Execute by dependency order

Record the branch, HEAD, actual base ref and tip, status and any `MERGE_HEAD`. In dry-run mode
list the affected commands and known paths. For a merge already in progress compare its actual
other parent with the requested base before editing. Check generated attributes on ambiguous
paths and distinguish source inputs from the generated artifacts.

1. Resolve source inputs and authorized registry unions first. Preserve conflicts over shared keys
   and unapproved implementation choices. Where source input remains unresolved, list each
   dependent artifact as waiting on that input.
2. Use the relevant generator. For API output run the [OpenAPI workflow](../../../openapi/README.md).
   For token output use [the token workflow](../../../tokens/README.md). For dependency conflicts
   resolve the manifests first and update the lockfile through the pinned pnpm with the required
   install authorization. For pins use their resolvers and application targets, not a manual
   union of resolved hashes.
3. Inspect both sides of a baseline pointer and consult
   [the VRT design](../../../docs/design/vrt.md) before publishing any replacement. Keep baseline
   publication separate from the PR push. Resolve the canonical document before applying its
   translation inside the approved pair.
4. Reconcile changed inputs even where the generated output did not conflict. Check the API
   contract and generated clients, token output, pins, version stamp, marker baseline and baseline
   pointer as applicable. Read the exact targets in [the Make registry](../../../.makefiles/README.md).
   Record the applicable checks and the reason when an artifact needs no regeneration. Verify
   provenance and run each owning resolver's check before reporting the merge ready.

## Verify and choose the ending state

Check the unmerged list, staged and unstaged whitespace, tracked status and the resolved diff.
Report known open decisions with the blocked inputs and their dependent outputs. Leave the merge
in progress while a decision or resolver failure remains. Report the scope, checks and proposed
commit only after the index is clean of conflicts. Compare the merged tree with the actual PR base
to identify the outgoing change. Obtain approval for the merge commit if still needed, then verify
the parents and tree. Use a separate approval for external publication through submit-pr.
