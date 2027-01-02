---
name: repo-truth
description: "Answer factual questions about the current repository from primary sources."
---

# Repo Truth

1. Classify the question as behavior, rule, rationale, procedure, vocabulary or history.
   Resolve the applicable revision, scope and environment. Route an undecided proposal to
   [research](../research/SKILL.md).
2. Start with the index that owns the concern. Record packages, paths, names and environments
   searched before concluding absence. Follow the index to source code, an accepted ADR, documented
   workflow, deterministic check or Git history. For callers, reachability and impact, follow
   [graphify-code](../graphify-code/SKILL.md), verify the files it identifies, and directly search
   any scope its graph does not cover.
3. Distinguish the declared contract from observed behavior and claims from verified results.
   Check currency against the requested revision and show any conflict between authorities.
   Use the relevant deterministic result as reported.
4. Answer with the result, primary source locations and any inference. Report gaps, search
   coverage and what remains unverified. Say undefined only after exhausting the owning sources.

## Depth and routing

Use `--depth=quick` by default. A quick search can establish a fact, or report `確認できず`.
Use `--depth=full` when the answer turns on absence. Say when you expand the search, read the
complete concern-owning indexes and walk the applicable README chain before reporting `未定義`.
Take an explicit `--kind` as the caller's classification. Resolve material ambiguity in Japanese.
Route failures to [repo-ops](../repo-ops/SKILL.md), operations to [how-to](../how-to/SKILL.md) and
open choices to [research](../research/SKILL.md).

## Locate and read primary sources

| Question | Start at |
| --- | --- |
| Behavior | Normal entry point, owning layer and deterministic test |
| Rule or reason | Shared rules, the ADR log and design index, then the owning entry |
| Procedure | Make registry, workflow or hook, then the recipe or implementation |
| Vocabulary | The spec glossary or the owning spec |
| History | File history and the relevant commits or PR |

Record consulted indexes, searched directories and globs, the applicable revision, and any
relevant search you could not run. Use English canonical sources. For a structural claim, open
the Graphify hits and inspect the reverse edges, interfaces and registrations. Check the graph's
provenance and verify uncovered revisions and working edits directly. A file name or search hit
becomes evidence only after you read the file. Check recent history when freshness could change
the conclusion. If primary sources disagree, report both and preserve the discrepancy for its
owner. Do not repair drift during this read-only procedure.

## Report the search and confidence

Keep the Japanese opening answer to one to three sentences. Include `根拠` with primary source
paths and stable symbols, `推論` with derived conclusions, and `矛盾 / 欠落` with the verified
search extent and any remaining gaps. Add `確度` with the limiting evidence. Distinguish an
unlocated answer from a verified absence and a rule from behavior observed in a particular
environment. Give the relevant handoff when a gap blocks the answer, leaving that task separate.
