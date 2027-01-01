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

## Intake and confirmation

Check that the config kernel and the reader's purpose module exist before planning a config-backed
value. Send renames, removal, a new purpose or a value that needs to change without redeployment
through its owning workflow. Read [ADR 0017](../../../docs/adr/0017-environment-variable-management.md)
and [ADR 0015](../../../docs/adr/0015-naming-convention.md). Use the established name for an external
SDK or platform variable when that external reader requires the name.

Collect the unanswered details in one batch.

1. Ask for the name and actual reader. Derive the purpose from the reader. Show the existing module
   it maps to and clarify the choice when several modules fit.
2. Confirm whether the app reads it through the config kernel or an external tool reads it from
   env. On the external path, scope edits to the owned environment files and their documentation.
3. For a config-backed setting, confirm server or client, type, validation and required or default.
   Follow the explicit `NEXT_PUBLIC_` contract. If a client value would contain a secret, stop and
   identify the server-side boundary needed before continuing.
4. Confirm the secret label and supplier, the English description and optional notes. If the user
   supplied Japanese, show the proposed English in the plan. For secrets use only placeholders.
5. Confirm the per-environment values, the env file form that denotes their supplier, and a suitable
   test fixture value when the setting is config-backed.

Present the proposed name, source, purpose, visibility, type, validation, default, env values or
placeholders, fixture and exact files in Japanese. Obtain approval for this plan before writing.

## Apply and check the agreed paths

Apply the schema and aggregate validation, the immutable server getter or client constant, the
complete fixture and the owning tests, then the env files and the documentation. Discover module
and fixture placement from the reader and its test imports. The shared fixture carries both raw
and parsed values. Follow the existing stub and regenerate pattern for tests, covering present,
absent and invalid input as applicable.

For a public client variable use the literal access pattern, for example `process.env["NEXT_PUBLIC_ANALYTICS_SITE_ID"]`. Check
that the chosen server module has its `server-only` boundary before adding a server value. Check
that the already-wired build and server-start validators reach the new schema. If either path is
missing, report the missing wiring before broadening the plan.

Derive file order and line forms from the environment guide. Update the env variable table for
every approved setting, and the config README when its existing scope covers this value. Show
where the entry is read and how validation fails or defaults. Sync the approved mirrors after
English. Build once through the documented entry point, report the result and name the checks
delegated to CI.
