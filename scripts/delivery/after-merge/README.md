# after-merge

Answers, for a push to a protected branch, whether E2E and the story comparison have to run again. `after-merge.yaml` runs it.

It only reads. It writes one line per check to `$GITHUB_OUTPUT`, `run` or `skip`, and the reason to the log.

## When it answers `skip`

All of these have to be confirmed. Otherwise, and whenever GitHub's answer cannot be read, the answer is `run`.

| What it reads | What has to hold |
| --- | --- |
| The pushed commit | It is a merge of two parents, and its git tree is the tree of the second one, the head of the pull request |
| The pull request | GitHub ties exactly one to the merge. It is not from a fork, its base is the pushed branch, and the base was never changed |
| The head | It contained the branch as it was before the merge. No other pull request has the same head |
| The newest CI run of the head | It passed, and is still the newest and unchanged after its jobs were read. The job that gives the verdict succeeded, and so did every machine that compares, in the step that only a real comparison reaches |

Whether the comparison really ran is answered for each check. A green job is not enough: the story comparison also passes when its inputs have not changed and it compares nothing.

`run` means that the workflow starts. The VRT Guard it starts still leaves the comparison out when the inputs that decide the picture are the ones the baseline images were captured with. Its daily run does not.

## What to know when changing it

- **After a merge, a run no longer says which pull request it belonged to.** That is why the head must belong to a single pull request.
- **Names of jobs and steps are read from GitHub.** They are listed in `comparisons.ts`, and [`after-merge.gate.test.ts`](../gates/after-merge.gate.test.ts) fails when they differ from the workflows.
- **It runs without installing dependencies**, so it imports only Node and files of `scripts/`, with the `.ts` extension.
