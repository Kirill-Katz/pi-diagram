---
name: "visual-report"
description: "Summarize completed work as a rendered Mermaid diagram report instead of a wall of text: \"diagram of what was done\", \"visual summary\", \"draw what changed\", \"work report\", \"pi-diagram\"."
version: 2
created: "2026-12-29"
updated: "2026-12-29"
---
## When to Use
Use when finishing a substantial coding task (multi-file change, new flow, refactor, bug fix spanning components) or when the user asks for a diagram/visual summary. Skip for trivial edits. Do not diagram plain lists, rankings, step enumerations, or weights as boxes-in-a-row — use text bullets or a table instead.

## Procedure
Run one command (it auto-includes a changed-files map from git, so you only add the title, 2-4 short notes, tests, and the diagram spec):

```sh
pi-diagram report -t "<short title>" \
  -n "<what changed, ≤10 words>" \
  -n "<why / impact, ≤10 words>" \
  --test "<verification command or check>" \
  --flow "[API] + @api POST /search -> ~ SearchService : calls; [Search] ~ SearchService -> @decision Identifier match? : inspects"
```

1. **Title**: ≤ 6 words.
2. **Notes** (`-n`, 2-4 max): outcomes/decisions/risks, ≤ 10 words each. Do not narrate every file — the changed-files diagram is generated automatically from git.
3. **Tests** (`--test`, optional): only checks you actually ran.
4. **Diagram kind** (`--diagram`, default `flow`):
   - **flow** — architecture / dependencies / branching logic. Statements separated by `;` or newlines:
     - Groups: prefix a statement with `[Layer Name]` → rendered as a subgraph. Group by layer or domain: `[Client]`, `[API]`, `[Search]`, `[Data]`.
     - Node markers: `+` new, `~` changed, `-` removed, `!` risk, `✓` verified
     - Node types: `@api` (subroutine), `@db`/`@store` (cylinder), `@decision` (diamond), `@queue` (hexagon), `@actor` (stadium), `@note` (rounded), default box
     - Edge labels: `A -> B : calls` / `A -> B : boost +100`; chains `A -> B -> C` allowed when unlabeled
     - Repeated node text reuses the node. Keep node labels ≤ 6 words; do not paste prose into boxes.
     - Use `-D TB` for layered architectures (groups stacked), default `LR` for process flows.
   - **sequence** — request/call flows over time (preferred over chaining boxes for user→API→service→DB flows):
     - `Client -> API : POST /search` (solid call), `API --> Client : results` (dashed response), `note over API : caches by tenant`
   - **state** — lifecycles/state machines: `[*] -> Idle : boot; Idle -> Running : start; Running -> [*] : done`
5. **Make it a real diagram, not a linear chain**: for flows/architectures use ≥2 groups, labeled edges, and at least one branch/merge or decision when the reality has one. If >8 nodes are all in a single unlabeled chain the CLI warns — regroup or pick sequence/state instead. Never draw a plain sequence of steps/priorities as `A -> B -> C -> D`; use bullets or grouped branches.
6. The CLI owns ids, escaping, layout, colors, shapes, subgraphs, theme, rendering and file naming. It prints/opens the HTML path. Do not write Mermaid, styles, classDefs, or `flowchart LR` yourself.
7. Reply to the user with the report path (or say it opened) plus at most 2-4 short bullets and any caveats. Do NOT paste the Mermaid source, HTML, or a long prose retelling.

## Examples
Layered architecture with labels, groups and node types:
```sh
pi-diagram report -t "Search ranking pipeline" -n "Added identifier boost branch" -n "Query planner emits clause weights" --test "pnpm test" -D TB --flow "[Client] @actor Shopper -> @api Search API : query; [Search] @api Search API -> @decision Identifier match? : classifies; [Search] @decision Identifier match? -> ~ Weighted ranker : boost +100; @decision Identifier match? -> ~ Full-text ranker : BM25; [Data] ~ Weighted ranker -> @db OpenSearch index : scores; [Data] ~ Full-text ranker -> @db OpenSearch index : scores; [Search] ~ Weighted ranker --> @api Search API : ranked ids"
```

Request flow as sequence:
```sh
pi-diagram report -t "Product search request" --diagram sequence --flow "Browser -> Search API : POST /search; Search API -> OpenSearch : hybrid query; OpenSearch --> Search API : hits; Search API -> Catalog DB : hydrate; Catalog DB --> Search API : products; Search API --> Browser : ranked results"
```

Lifecycle as state machine:
```sh
pi-diagram report -t "Indexing lifecycle" --diagram state --flow "[*] -> Pending : enqueue; Pending -> Indexing : worker claims; Indexing -> Indexed : docs written; Indexing -> Failed : error; Failed -> Pending : retry; Indexing -> [*] : done"
```

## Pitfalls
- Keep `--flow` quoted (shell arrows/`;`/brackets otherwise break). Do not invent extra flags.
- `--diagram sequence` and `state` ignore group/type prefixes; use plain labels there.
- For `--diagram flow`, edge labels require a statement edge (`A -> B : does`); chains with labels at the end attach to the incoming edge.
- Do not diagram bullet lists/weights; use notes. Only diagram real relationships, flows, layers, or states.
- Do not run `git` commands just to describe changes: the CLI reads git itself (working tree, or the last commit if the tree is clean and recent).
- Reports land in `~/.pi/reports/` and are not committed; use `--out` only if the user asks for a specific path.
- If there is nothing to report (no git changes and no flow/notes), say so in text instead of running the command.
- `--mermaid` prints raw Mermaid for debugging only.
