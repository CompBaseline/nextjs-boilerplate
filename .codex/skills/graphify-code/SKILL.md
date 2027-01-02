---
name: graphify-code
description: Use NJBP's Graphify graph to locate callers, references and change impact, or generate, refresh and validate its local AST graph and JSON exports.
---

# Graphify Code

## Select a graph and check freshness

Compare `graphify --version` with the `pipx:graphifyy` pin in `mise.toml`. If the binary is
missing or differs, report the observed error or versions and search current sources directly.
Use `graphify-out/graph.json` for a local snapshot. For a shared snapshot, run
`sh .codex/scripts/make-ai.sh ai-graphify-fetch` and read `tmp/ai-logs/graphify-fetch.txt`
for the publishing branch and graph path. Verify the branch matches the task's base. If the
resolver cannot select that branch, pass the known base as `GRAPHIFY_BRANCH` with the required
approval. Use the path printed by the fetch for all queries.

Compare `source_attributes.built_at_commit` in the neighboring `metadata.json` with
`git rev-parse HEAD`. Compare ancestry in both directions with `git merge-base --is-ancestor`
to distinguish an older, newer or diverged snapshot. Report unknown provenance when the source
commit is unavailable. For shared document results also check
`source_attributes.semantic_built_at_commit`. Report the graph path, relevant source commits,
HEAD, and coverage of uncommitted edits. Verify anything outside the snapshot directly.

## Query and verify

Set `GRAPHIFY_NO_AUTO_REFRESH=1` and pass `--graph <path>` explicitly for each lookup.

| Question | Command |
| --- | --- |
| Callers or transitive impact | `graphify affected "<symbol>"` |
| Related code or documents | `graphify query "<question>"` |
| Path between nodes | `graphify path "<from>" "<to>"` |
| Details and neighbors | `graphify explain "<node>"` |

Check the starting nodes and narrow a truncated query. Use node IDs for ambiguous names.
For method callers, check the interface and concrete implementation. If a directed path is
absent, use `--undirected` to check the opposite direction. Open and cite the sources it identifies.
Use `rg` for exact text and absence claims, and report the paths searched. For a missing graph or
document layer open the canonical sources and report any part of the search still uncovered.

## Generate and validate a local graph

Use the requested worktree and check HEAD and status before extraction. Run
`make ai-graphify-update` for pinned, local AST extraction, `make ai-graphify-export` to write
the split JSON, and `make ai-graphify-check` to verify it. Report extraction warnings, metadata
counts and source commit, and whether the graph included worktree edits. Keep the generated
files local. Semantic extraction, labeling, external services and installer changes require a
separate request.

See [the Make reference](../../../.makefiles/README.md#graphify) for the output files.

## Procedure for a lookup

1. Decide whether the question is about local code structure, shared release structure or shared
   document semantics. Resolve the live PR base for a shared lookup and pass the exact downloaded
   artifact path to each command. Establish how the installed binary relates to the repository pin
   before trusting its answer. Report the installed and pinned versions when they disagree.
2. Record the graph path and both the build commit and the inspected commit. Classify the result as
   matching, older, ahead, diverged or unknown. For an older graph inspect relevant changes since
   its build. For an ahead, diverged or unverifiable graph state the limit and trace the missing
   scope directly. Apply the same check to the semantic commit for document questions.
3. For a broad query start with two to four concrete names or terms. Narrow the terms or use node
   IDs when the starting nodes are wrong or ambiguous. For reachability, query callers, then follow
   directions across an interface or a registration. Inspect the actual matched call site before
   treating it as proof.
4. Report the selected scope, freshness, unresolved edges and the primary sources checked. If a
   graph lookup cannot cover the question, record the search path and verify with `rg`, source and
   history. Use [repo-truth](../repo-truth/SKILL.md) for the complete factual answer.
