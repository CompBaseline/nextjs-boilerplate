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

## Select the authority

For a command, follow the Make registry or package script to the implementation. For a hook,
start with [.lefthook.yaml](../../../.lefthook.yaml) and trace the matching stage. For CI, start
with the job and its workflow, then the failed command. A setup question starts at the development
guide and the worktree's pinned tools. Search English canonical sources, excluding generated
outputs, dependency directories and unrelated worktrees. For a symptom with no established
recovery, give the diagnostic and route procedure discovery to [how-to](../how-to/SKILL.md)
or authority lookup to [repo-truth](../repo-truth/SKILL.md).

## Follow the matched recovery

| Symptom | Evidence and recovery |
| --- | --- |
| `mise` missing or pinned command resolves elsewhere | Inspect `command -v`, the tool's version, `mise.toml` and the launching environment. Fix command resolution before retrying. Installation needs its own authorization. |
| Frozen dependency install fails or a workspace manifest changes during install | Compare the actual pnpm, the package and lockfile in that worktree, the install options and the first error. Keep a frozen failure intact for diagnosis. Use the pinned installer after the offending state or dependency change is established. |
| A dry run appears to do nothing | Read the target's declared dry-run interface and recipe. Use only the option that target supports. Verify the preview before executing any outward action. |
| Local lint is green but CI lint fails | Read the complete CI diagnostic and match the job to the head. Biome, ESLint and architecture checks have different inputs. Run only the failing rule or file check locally when needed. |
| Commit or push hook refuses | Find the failing hook stage and commit range. Check executable resolution, changed paths, and the base before calling a failure unrelated. For secret detection report checked locations and the disposition, omitting values. Repair only the cause and retry with hooks enabled. |
| Pin or generated-output drift | Locate the lock and the owning generator. Read the cooldown or resolver verdict before altering a pin. Fix the source, run the authorized resolver or generator, and verify the resulting artifacts. |
| Mise upgrade requires repair | Check the pin, digest and cache-key alignment in the repository setup action. Route the version decision through the tool-upgrade workflow and keep the digest verification on the same change. |
| Worktree, port or Docker Compose mismatch | Locate the server or Compose project by its worktree. Verify the port and which task owns the process. Use an unused explicit port for the new task. Before an authorized removal, stop owned services and run the worktree's network cleanup. |
| Conflict markers or unrelated host load | Confirm the PR base and merge state before routing to [resolve-merge](../resolve-merge/SKILL.md). Check load and compare the same gate in CI before attributing an unrelated timeout to the diff. |

Use the repository's ignored `tmp/` for diagnostic files. If the evidence contains private paths
or values, keep them local and state the failure at the level needed to select the recovery.
Report the failed command and its actual result, the controlling source, what the caller can
verify next, and any unfinished or unavailable check.
