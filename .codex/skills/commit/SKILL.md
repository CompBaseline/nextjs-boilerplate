---
name: commit
description: "Group local changes into scoped commits with Japanese subjects."
---

# Commit

1. Resolve `--dry-run` and `--scope=staged` before any writes. Inspect the current branch, HEAD, index, unstaged and untracked files, unfinished Git operations and the branch's PR status. Use read-only Git inspection, such as `git --no-optional-locks status`. Stop on a protected branch or unfinished Git operation.
2. In dry-run, report the proposed grouping and stop before formatting, staging or committing. Use only the cached diff if staged-only was also requested.
3. In staged-only mode, review the cached diff and get approval for the entire current index as one commit. If it contains another group's changes, stop until the index contains only the approved group. Leave the working tree and index as-is before committing. Check the cached diff again before committing and pass no pathspec to `git commit`.
4. Otherwise, propose groups by intent and get approval. Apply any necessary formatting only to approved paths. For each group, stage its approved paths or hunks explicitly. For partially staged files, preserve unselected hunks unless the approval covers the entire file. Before committing, verify that the entire index contains only the changes approved for that group.
5. Use an allowed commitlint prefix and Japanese subject. When Codex contributed to the change, include `Co-authored-by: Codex <noreply@openai.com>` in the final trailer block after a blank line. Keep existing co-authors and include the Codex trailer once.
6. Commit with `CLOSED_LOOP_CODEX=1 git commit`, through the commit-msg hook. If it rejects the subject, correct the subject. Then verify the resulting commits and remaining changes. Only post-commit records `commitAt`.
7. Leave the push to $submit-pr.
