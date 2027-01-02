---
name: research
description: "Evaluate options for an open design question."
---

# Research

1. Read the owning ADR and design index first to establish whether the question is open.
   If an accepted decision governs it, give its source and what would reopen it. Use
   [repo-truth](../repo-truth/SKILL.md) for factual questions about current behavior.
2. Look for an equivalent mechanism and explicit constraints before comparing alternatives.
   For structural precedents use [graphify-code](../graphify-code/SKILL.md), read the candidate
   implementations, and report the frontier for absence claims and any missing graph coverage.
3. Agree on the evaluation axes and hold them fixed while comparing feasible options. Use primary
   sources for criteria and evidence. Distinguish observed behavior, assumptions, and open checks.
4. Give the recommendation, tradeoffs, conditions that would reverse it and the decision a
   human must make. Research changes no repository policy.

## Inputs and the stopping point

`--stage=dissolve` stops after checking for a governing decision and a structurally equivalent
mechanism. The default `--stage=full` continues only for an open choice. With `--sources=repo`,
use repository evidence and name external claims left unverified. Otherwise verify external
claims using primary, current sources. Use supplied `--axes` as the criteria and explain their
relevance. If current behavior is unsettled, route the factual question to repo-truth first.

## Search for equivalent structure

Read the relevant README chain and the design and ADR indexes. Check the owning layer and
siblings for equivalent placement, construction and call sites, regardless of terminology.
Use the structural lookup when a keyword search cannot cover the question. Confirm candidate
edges in source and record the frontier and freshness. A prior decision or equivalent structure
can settle the question without a comparison. Explain which premise or mechanism settles it
and which evidence would reopen it.

For an operation that can run more than once, record its trigger, caller, scheduler, owner of the
effect, repeat or failure conditions, and the key or scope that enforces the invariant. Verify
with code, configuration and a relevant test where available. Put unverified parts in the
evidence gaps before making a recommendation.

## Compare and hand off the decision

Publish the axes before enumerating options. Record excluded axes and distinguish irrelevance
from lack of evidence. Include every genuinely different feasible option. For each, give
observable benefits and drawbacks, failure and migration risks, compatibility with the owning
layer and rules, and measured cost where it can be verified. Read the template from the
downstream consumer's point of view. Give one recommendation tied to the frozen criteria, with
falsifiable reversal conditions. Approval to decide or implement belongs to its own workflow.

Report in Japanese with `問題`, `前提`, `評価軸`, `選択肢`, `推奨`, `推奨が変わる条件`,
`未確認`, `決めるべきこと` and `出典`. Cite primary sources near claims. Include repository
paths with symbols or sections, and external links with the relevant published version or date.
