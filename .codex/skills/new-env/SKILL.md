---
name: new-env
description: "Introduce a typed environment setting in the configuration kernel."
---

# New Env

## Resolve the setting

Confirm its name, readers, server or browser visibility, type, default, validation, per-environment
values and who supplies secrets. Read [the environment guide](../../../env/README.md) and
[the config kernel](../../../src/config/README.md). Find the existing purpose schema, typed
accessors, environment fixtures and tests. Show the edit plan before creating a new setting.

## Wire the production and test paths

1. Add the validator in the owning purpose schema, then wire aggregate validation and the
   typed accessor where applicable. Keep server config immutable. Expose a value to a client only
   when it is explicitly public and safe to expose. Keep secrets with their supplier and use
   placeholders in the repository.
2. Update the supported environment files according to their value ownership and exceptions in the
   environment guide. Add the setting to the canonical table and synchronize its mirror through
   [canonicalize-doc](../canonicalize-doc/SKILL.md).
3. Update the shared complete environment fixture as applicable and the affected schema, accessor
   and validation tests together. Cover present, missing and invalid values according to the
   actual required/default/optional contract. For mutable values, check independence when the
   accessor promises it. Put test-specific input in the existing fixture or mock seam.
4. Follow the documented build procedure once to verify the configured entry point. When it
   fails, fix the cause within scope or report the blocker and preserve the edits. Leave lint,
   type checks, tests and coverage to CI under
   [Do not pre-run the gates](../../../docs/playbook.md#do-not-pre-run-the-gates).
   Report the setting, files, verified build result and deferred checks.
