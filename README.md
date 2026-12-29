# pi-diagram

Minimal-token Mermaid work reports for Pi agents. Instead of dumping a long description of what it did, the agent runs one tiny CLI command; the CLI handles everything visual (layout, theme, colors, escaping, Mermaid syntax, validation-by-construction, rendering, browser opening) and produces a clean HTML report with:

- an optional diagram from a compact semantic spec: layered/branching **flow** (groups, edge labels, node shapes), **sequence** diagrams, or **state** machines
- an automatic **changed-components diagram** from git (added/changed/removed, grouped by directory, import edges between changed files, diff stats)
- a short **summary/verification panel** (notes + ✓ checks)

The agent supplies only semantics — no Mermaid, no styles, no layout choices.

## Why it stays cheap

- The diagram artifact lives in a file/browser, not in the conversation: no SVG/image tokens in context.
- Mermaid source is generated programmatically from sanitized labels and fixed class names, so the model can't produce broken Mermaid or fiddly styling.
- Git status, diff stats, grouping and import edges are collected by the CLI, not narrated by the model.
- A skill (`skill/SKILL.md`, loaded by Pi as `visual-report`) tells the agent to spend ~30–80 tokens calling it and reply with just the report path + 2–4 short bullets.

## Install

Install as a Pi package (loads the `visual-report` skill automatically) and link the CLI:

```sh
pi install git:github.com/Kirill-Katz/pi-diagram
ln -sf ~/dev/pi-diagram/bin/pi-diagram ~/.pi/agent/bin/pi-diagram
ln -sf ~/dev/pi-diagram/bin/pi-diagram ~/.local/bin/pi-diagram
```

For a local checkout, add `"../../dev/pi-diagram"` to `packages` in `~/.pi/agent/settings.json` and symlink the CLI as above.

Reload Pi (or start a new session) to pick up the `visual-report` skill.

## Usage

```sh
pi-diagram report -t "Add CSV export" \
  -n "New /api/export route streams orders" \
  -n "ExportService handles paging" \
  --test "pnpm test" \
  --flow "+ POST /api/export -> ~ ExportService -> orders db"
```

Options:

| Flag | Purpose |
|---|---|
| `-t, --title TEXT` | Report title |
| `-n, --note TEXT` | Summary bullet (repeatable) |
| `--test TEXT` | Verification check, shown with ✓ (repeatable) |
| `--flow SPEC` | Compact diagram spec (repeatable) |
| `-k, --diagram KIND` | `flow` (default), `sequence`, or `state` |
| `-D, --direction DIR` | Flow direction `LR` (default), `RL`, `TB`, `BT` |
| `--cwd DIR` | Repository for the auto change map (default: cwd) |
| `--no-changes` | Skip the automatic git change map |
| `-o, --out FILE` | Explicit output path (default `~/.pi/reports/<timestamp>-<slug>.html`) |
| `--no-open` | Don't open the browser |
| `--json` | Print result JSON (implies `--no-open`) |
| `--mermaid` | Print generated Mermaid source only (debugging) |

### Diagram syntax

Statements are separated by `;` or newlines. Arrows are `->` or `→`. A node may start with a status marker and a type:

| Marker | Meaning | Type | Shape |
|---|---|---|---|
| `+` | new | `@api` | subroutine |
| `~` | changed | `@db` / `@store` | cylinder |
| `-` | removed | `@decision` | diamond |
| `!` | risk / blocked | `@queue` | hexagon |
| `✓` | verified | `@actor` | stadium |
| | | `@note` | rounded |

- **Groups/layers**: prefix a statement with `[Group Name]` → Mermaid subgraph with alternating tint.
- **Edge labels**: `A -> B : calls`; multiple edges between the same nodes with different labels are kept.
- **Chains**: `A -> B -> C` (unlabeled, or labels attach to the incoming edge).
- **Sequence mode** (`--diagram sequence`): `A -> B : request`, `B --> A : response`, `note over B : ...`
- **State mode** (`--diagram state`): `[*] -> Idle : boot`, `Idle -> Running : start`, `Running -> [*] : done`
- **Direction** (`-D/--direction LR|RL|TB|BT`, flow only; default `LR`, `TB` reads better for layered groups).
- Repeating a node label reuses the node. Long plain unlabeled chains (≥8 nodes) trigger a stderr warning suggesting groups/labels/other diagram kinds. No Mermaid, styles or classDefs from the caller — the CLI owns those.

### Automatic change map

- Working tree changes via `git status` (untracked → new, modified → changed, deleted → removed).
- If the tree is clean and the latest commit is ≤ 6 hours old, falls back to the last commit.
- ≤ 24 changed files: one node per file grouped by directory; larger changes aggregate by directory.
- Relative imports between changed JS/TS files become edges (`new.ts -> lib.ts`).
- File details, `+/-` line stats and a copyable Mermaid source panel are included in the report.

### Report output

A single self-contained HTML file (Mermaid 11 bundled from `assets/mermaid.min.js`, no network needed) with a flow card, changed-components card, summary/verification card and semantic legend. Uses Mermaid's base theme with fixed colors for the six semantic statuses.

## Tests

```sh
node --test tests/
```

Covers flow parsing/markers/merging, label sanitization, Mermaid generation, git working-tree + last-commit change maps, import edges, large-change aggregation, HTML escaping, and CLI end-to-end runs in temp git repos.

## Files

- `bin/pi-diagram` — CLI entry point
- `src/core.mjs` — parser, git collector, Mermaid generator, HTML report builder
- `assets/mermaid.min.js` — vendored Mermaid 11 (MIT) for offline rendering
- `skill/SKILL.md` — Pi skill (declared via `pi.skills` in `package.json`) describing when and how the agent calls it
- `LICENSE`, `assets/LICENSE.mermaid` — MIT licenses for this package and the vendored Mermaid build
- `tests/selftest.test.mjs` — tests
