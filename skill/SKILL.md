---
name: "visual-report"
description: "Summarize completed work as a rendered Mermaid diagram report instead of a wall of text: \"diagram of what was done\", \"visual summary\", \"draw what changed\", \"work report\", \"pi-diagram\"."
version: 1
created: "2026-12-29"
updated: "2026-12-29"
---
## When to Use
Use when finishing a substantial coding task (multi-file change, new flow, refactor, bug fix spanning components) and the user would benefit from seeing what changed instead of reading a long description, or when the user explicitly asks for a diagram/visual summary. Skip for trivial one-file edits and never use it instead of reporting a failure or asking a question.

## Procedure
Run one command (it auto-includes a changed-files map from git, so you only add the title, 2-4 short notes, tests, and an optional flow chain):

```sh
pi-diagram report -t "<short title>" \
  -n "<what changed, ≤10 words>" \
  -n "<why / impact, ≤10 words>" \
  --test "<verification command or check>" \
  --flow "+ new thing -> ~ changed thing -> existing thing"
```

1. **Title**: ≤ 6 words.
2. **Notes** (`-n`, 2-4 max): outcomes/decisions/risks, ≤ 10 words each. Do not narrate every file — the changed-files diagram is generated automatically from git.
3. **Tests** (`--test`, optional): only checks you actually ran.
4. **Flow** (`--flow`, optional): only when behavior/flow changed. One chain per concept, `;` separates chains. Node markers: `+` new, `~` changed, `-` removed, `!` risk, `✓` verified; plain = existing. Reuse exact node text to branch/merge. 4-10 nodes max. Never write Mermaid, colors, layout, theme, classes, or `flowchart LR` — the CLI owns all of that.
5. The CLI validates nothing you must manage: ids, escaping, grouping, direction, styling, legend, rendering and file naming are automatic. It prints/opens the HTML path.
6. In your reply to the user: give the report path (or say it opened) plus at most 2-4 short bullets and any caveats. Do NOT paste the Mermaid source, the HTML, or a long prose retelling.

## Examples
Small task with flow:
```sh
pi-diagram report -t "Add CSV export" -n "New /api/export route streams orders" -n "ExportService handles paging" --test "pnpm test" --flow "+ POST /api/export -> ~ ExportService -> orders db"
```

Pure refactor (no flow needed; git map carries it):
```sh
pi-diagram report -t "Split billing module" -n "Billing split into invoice and payment files" -n "No behavior change" --test "pnpm typecheck"
```

## Pitfalls
- Keep `--flow` quoted (shell arrows/`;` otherwise break). Do not invent extra flags.
- Do not run `git` commands just to describe changes: the CLI reads git itself (working tree, or the last commit if the tree is clean and recent).
- If there is nothing to report (no git changes and no flow/notes), say so in text instead of running the command.
- `--mermaid` prints raw Mermaid for debugging only — do not use it in normal reports.
- Reports land in `~/.pi/reports/` and are not committed; use `--out` only if the user asks for a specific path.
- For a failure or unresolved blocker, explain it normally in text; a diagram is for completed work.
