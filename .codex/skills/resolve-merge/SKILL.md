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
