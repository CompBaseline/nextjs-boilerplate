---
name: resolve-merge
description: "Resolve a base merge using each file type's owning procedure."
---

# Resolve Merge

1. Resolve dry-run mode, the original PR base, local changes and the merge state. In dry-run, classify any already unmerged paths and stop. If a merge has not begun, report that the unmerged paths are still unknown. Do not start a merge or change the index or working tree.
2. Use the documented base-merge target if the merge has not begun.
3. Enumerate every unmerged path.
4. For a baseline gitlink conflict inspect both referenced commits locally. If the resolution needs new images, preview locally and request separate approval for the baseline repository and destination before invoking any target that publishes. Restore other generated outputs through their owning generators, reconcile lockfiles from manifests and resolve mechanical metadata using its source.
5. Ask on competing semantic edits, history rewrites or unclear ownership.
6. Recheck derived artifacts even after a clean merge; inspect git status and the complete unresolved list before handing off.
