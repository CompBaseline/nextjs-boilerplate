---
name: repo-ops
description: "Diagnose a failed repository command, hook or local toolchain setup."
---

# Repo Ops

## Establish the failure

Capture the failing command, exit status, worktree, revision and complete diagnostic. Locate
the owning entry in [the Make reference](../../../.makefiles/README.md) and open its actual
recipe, script or hook. Distinguish an observed failure from a suspected cause. For CI, read
failed steps and match the run to the current head before acting on its result.

## Diagnose by symptom

| Symptom | Check and recovery |
| --- | --- |
| Missing executable or different version | Compare command resolution with `mise.toml` and check the launching process's PATH. Keep commands bare. Confirm any installation separately. |
| pnpm importer or dependency verification failure | Compare the worktree's manifests, lockfile and pnpm pin. Establish whether it has its own matching dependency install before proposing a restore of that install. |
| Hook failure | Read `.lefthook.yaml` and the entire failed gate log. Distinguish commit-message, secret and workflow checks. Keep hooks enabled. |
| Pin or cooldown violation | Read the gate and pin authority. Use the corresponding resolve/apply workflow to repair confirmed drift. Route cooldown and dependency decisions to the owning upgrade skill. |
| Port or network collision | Find the owning worktree or process. Select an unused explicit port. Only stop services owned by the task when authorized. |

## Resolve or report

For an apparently unrelated hook failure, check the working tree for another session's edits,
the executable or dependency state, and the relevant base evidence before calling it pre-existing.
Run the narrow check once when its result is needed. Diagnose secret-scan failures from the range
being pushed, keeping secret values out of reports. When the committed change caused the failure,
return the repair and verification steps to the caller. This skill is read-only. The caller owns
the repair, [commit](../commit/SKILL.md) and retry through the original entry point with hooks enabled.
Report the diagnosis or the specific blocker. Read [Do not pre-run the gates](../../../docs/playbook.md#do-not-pre-run-the-gates)
for ordinary CI checks.

For an authorized worktree removal, tell the caller to run its `make ai-dev-tools-network-clean`
first. It targets that worktree's unused Compose network. The review cleanup target already attempts it.
