# biome-plugins

The home of custom biome rules, written in GritQL. A check that no built-in biome rule covers and that a
plugin can express goes here; one that biome cannot express goes to [`eslint-rules/`](../eslint-rules/README.md)
(the capability-based split of [0002](../docs/adr/0002-formatter-linter.md)). They are applied by
`plugins` in [`biome.json`](../biome.json), and run wherever biome runs, `pnpm lint` included.

**A rule holds only the check, never the convention.** What is forbidden and why is owned by a section of
`docs/rules.md` or by a layer README. The rule's leading comment names that owner, and the owner names the
rule ([0066](../docs/adr/0066-decision-enforcement-pairing.md)).

## Rules in Place

| Rule | What it checks |
| --- | --- |
| [`no-space-in-japanese-text`](no-space-in-japanese-text.grit) | In text written directly between JSX tags, a line break between two full-width characters, and a space after `、` or `。`. Either one shows as a gap inside the sentence. One report per piece of text, covering all of it (the convention is `src/components/README.md`, Line Breaks in Japanese Text) |

## Adding a Rule

- **Register it in `biome.json` with `includes`**, so that it runs only on the files it is about
- **Set `severity="error"`**, and write in the message how to fix the finding
- **Add its cases to [`scripts/development/gates/biome-plugins.gate.test.ts`](../scripts/development/gates/biome-plugins.gate.test.ts), both reported and accepted.** A plugin that is not registered, or whose node name changed in a biome upgrade, reports nothing and stays green. The gate runs biome with the real configuration, so the reported cases fail then
- A report covers a whole syntax node. A rule cannot point at one line inside a text
- To allow one piece of JSX text, write `{/* biome-ignore lint/plugin/<rule-name>: <reason> */}` inside the element, directly before the text. Outside the element it has no effect
