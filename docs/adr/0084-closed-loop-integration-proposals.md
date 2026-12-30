# Closed Loop Integration Proposals

Defines the issue write that the weekly Closed Loop may perform. [0080](0080-agent-environment-loop.md) continues to own the feedback cycle, and [0081](0081-development-window-as-feedback-unit.md) owns the unit of observation.

## Status

Accepted

## Context

Periodic re-measurement can find connected improvements before anyone requests a manual consolidation. Accepting a proposed change and closing the source observations both require human judgment.

## Decision

The weekly workflow performs a deterministic report and may automatically create integration proposal issues. A scheduled run may do both. Manual dispatch defaults to the report and requires `create_drafts` to request proposals. The model receives only checked material from published Feedback Issues in the current backlog. The publisher rechecks the current source issues, classification, output limits and publication filter before writing. Sources already used by a published proposal are reserved for it. An identical retry reuses that proposal.

This narrows the explicit-request requirement in [0080](0080-agent-environment-loop.md) for creating a proposal alone. Source issues stay open. Consolidation that closes source issues remains an explicit human operation. The report and application do not depend on the model's availability.

## Prohibitions

- ❌ Giving the model job issue write permission. (Enforcement: the `propose` job declares read-only GitHub permissions)
- ❌ Closing a source issue from scheduled proposal publication. (Enforcement: the `--publish-drafts` entry point and its workflow gate test)

## Related ADRs

- [0072](0072-ci-configuration.md) — Minimal workflow permissions and handling of untrusted input.
- [0080](0080-agent-environment-loop.md) — Deterministic measurement, source references and human ownership of adoption.
- [0081](0081-development-window-as-feedback-unit.md) — The development window used for measurement.
