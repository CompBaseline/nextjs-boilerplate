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
