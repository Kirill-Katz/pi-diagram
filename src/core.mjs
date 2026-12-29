// Core for pi-diagram: semantic parsing, Mermaid generation, git change maps, HTML report.
// No dependencies; Mermaid is rendered client-side from the vendored asset.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const STATUS_CLASS = {
  added: "s-added",
  changed: "s-changed",
  removed: "s-removed",
  risk: "s-risk",
  verified: "s-verified",
  plain: "s-plain",
};

const CLASS_DEFS = [
  "classDef s-added fill:#dcfce7,stroke:#16a34a,color:#14532d",
  "classDef s-changed fill:#fef3c7,stroke:#d97706,color:#78350f",
  "classDef s-removed fill:#fee2e2,stroke:#dc2626,color:#7f1d1d",
  "classDef s-risk fill:#ffedd5,stroke:#ea580c,color:#7c2d12",
  "classDef s-verified fill:#dbeafe,stroke:#2563eb,color:#1e3a8a",
  "classDef s-plain fill:#f1f5f9,stroke:#64748b,color:#0f172a",
];

const MARKER_STATUS = {
  "+": "added",
  "~": "changed",
  "-": "removed",
  "!": "risk",
  "✓": "verified",
  "✔": "verified",
};

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function cleanLabel(text, max = 90) {
  let s = String(text ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  s = s
    .replace(/<[^>]*>/g, " ")
    .replace(/[\[\]{}|]/g, " ")
    .replace(/[<>]/g, "")
    .replace(/"/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > max) s = `${s.slice(0, max - 1).trimEnd()}…`;
  if (!s) s = "(unnamed)";
  return s;
}

export const NODE_TYPES = {
  db: { open: "[(", close: ")]" },
  store: { open: "[(", close: ")]" },
  api: { open: "[[", close: "]]" },
  decision: { open: "{", close: "}" },
  queue: { open: "{{", close: "}}" },
  actor: { open: "([", close: "])" },
  note: { open: "(", close: ")" },
  task: { open: "[", close: "]" },
};

const GROUP_STYLES = [
  "fill:#f8fafc,stroke:#cbd5e1,color:#334155",
  "fill:#eff6ff,stroke:#bfdbfe,color:#1e3a8a",
  "fill:#f5f3ff,stroke:#ddd6fe,color:#4c1d95",
  "fill:#ecfdf5,stroke:#a7f3d0,color:#064e3b",
  "fill:#fff7ed,stroke:#fed7aa,color:#7c2d12",
  "fill:#fdf2f8,stroke:#fbcfe8,color:#831843",
];

function eachStatement(specs, fn) {
  for (const spec of specs ?? []) {
    if (typeof spec !== "string") continue;
    for (const raw of spec.split(/[\n;]+/)) {
      let stmt = raw.trim();
      if (!stmt) continue;
      let group = null;
      const gm = stmt.match(/^\[(?!\*\])([^\]]+)\]\s*(.*)$/);
      if (gm) {
        group = gm[1].trim();
        stmt = gm[2].trim();
      }
      if (!stmt) continue;
      fn(stmt, group);
    }
  }
}

function peelEdgeLabel(part) {
  const m = part.match(/^(.+?)\s*:\s+(.+)$/);
  if (m) return { text: m[1].trim(), label: m[2].trim() };
  return { text: part, label: null };
}

function cleanEdgeLabel(text, max = 60) {
  let s = String(text ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[|"]/g, " ")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > max) s = `${s.slice(0, max - 1).trimEnd()}…`;
  return s;
}

function parseNodeText(raw) {
  let text = String(raw).trim();
  let status = "plain";
  let type = null;
  const sm = text.match(/^([+~\-!✓✔])\s*(.+)$/);
  if (sm) {
    status = MARKER_STATUS[sm[1]];
    text = sm[2].trim();
  }
  const tm = text.match(/^@([a-zA-Z]+)\s+(.+)$/);
  if (tm && NODE_TYPES[tm[1].toLowerCase()]) {
    type = tm[1].toLowerCase();
    text = tm[2].trim();
  }
  return { text, status, type };
}

/**
 * Parse a compact diagram spec.
 * Statements are separated by newline or ';'.
 * Optional leading "[Group]" assigns the mentioned nodes to a layer/group.
 * Flow edges: "A -> B", chains "A -> B -> C", optional edge labels "A -> B : calls".
 * Node markers: + new, ~ changed, - removed, ! risk, ✓ verified; optional @db/@api/@decision/@queue/@actor/@note.
 * Repeated labels reuse the same node.
 */
export function parseFlow(specs, opts = {}) {
  const nodes = [];
  const byKey = new Map();
  const edges = [];
  const edgeSet = new Set();
  const groups = [];
  const groupByKey = new Map();

  const getGroupId = (label) => {
    const key = cleanLabel(label, 60).toLowerCase();
    if (groupByKey.has(key)) return groupByKey.get(key);
    const id = `g${groups.length + 1}`;
    groups.push({ id, label: cleanLabel(label, 60) });
    groupByKey.set(key, id);
    return id;
  };

  const addNode = (raw, groupLabel) => {
    const { text, status, type } = parseNodeText(raw);
    if (!text) return null;
    const key = text.toLowerCase();
    const groupId = groupLabel ? getGroupId(groupLabel) : null;
    const existing = byKey.get(key);
    if (existing) {
      if (status !== "plain" && existing.status === "plain") existing.status = status;
      if (type && !existing.type) existing.type = type;
      if (groupId) existing.groupId = groupId;
      return existing;
    }
    const node = { id: `n${nodes.length + 1}`, label: cleanLabel(text), status, type, groupId };
    byKey.set(key, node);
    nodes.push(node);
    return node;
  };

  eachStatement(specs, (stmt, groupLabel) => {
    const parts = stmt
      .split(/\s*(?:-->|->|→)\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    let prev = null;
    for (let i = 0; i < parts.length; i++) {
      let text = parts[i];
      let label = null;
      if (i > 0) {
        const peeled = peelEdgeLabel(parts[i]);
        text = peeled.text;
        label = peeled.label;
      }
      const node = addNode(text, groupLabel);
      if (!node) continue;
      if (prev) {
        if (prev === node) {
          prev = node;
          continue;
        }
        const cl = label ? cleanEdgeLabel(label) : null;
        const k = `${prev.id}->${node.id}->${cl ?? ""}`;
        if (!edgeSet.has(k)) {
          edgeSet.add(k);
          edges.push({ from: prev.id, to: node.id, ...(cl ? { label: cl } : {}) });
        }
      }
      prev = node;
    }
  });

  return { kind: "flow", direction: opts.direction || "LR", nodes, edges, groups };
}

/**
 * Sequence spec: "Client -> API : POST /search", "API --> Client : results",
 * "note over API : caches by tenant". Dashed arrows are responses.
 */
export function parseSequence(specs) {
  const participants = [];
  const byKey = new Map();
  const events = [];

  const getParticipant = (raw) => {
    const { text } = parseNodeText(raw);
    if (!text) return null;
    const key = text.toLowerCase();
    let p = byKey.get(key);
    if (!p) {
      p = { id: `a${participants.length + 1}`, label: cleanLabel(text, 60) };
      byKey.set(key, p);
      participants.push(p);
    }
    return p;
  };

  eachStatement(specs, (stmt) => {
    const note = stmt.match(/^note\s+(?:over\s+)?(.+?)\s*:\s*(.+)$/i);
    if (note) {
      const who = getParticipant(note[1].trim());
      if (who) events.push({ type: "note", who: who.id, text: cleanLabel(note[2], 140) });
      return;
    }
    const m = stmt.match(/^(.+?)\s*(-->>|->>|-->|->|→)\s*(.+?)(?:\s*:\s*(.+))?$/);
    if (!m) return;
    const from = getParticipant(m[1].trim());
    const to = getParticipant(m[3].trim());
    if (!from || !to) return;
    const op = m[2];
    const dashed = op === "-->" || op === "-->>";
    const label = m[4] ? cleanLabel(m[4], 140) : "";
    events.push({ type: "message", from: from.id, to: to.id, text: label, dashed });
  });

  return { kind: "sequence", participants, events, nodes: participants, edges: [], groups: [] };
}

/** State spec: "[*] -> Idle : boot", "Idle -> Running : start", "Running -> [*] : done". */
export function parseState(specs) {
  const nodes = [];
  const byKey = new Map();
  const edges = [];
  const edgeSet = new Set();
  const START = "[*]";

  const addNode = (raw) => {
    const { text, status, type } = parseNodeText(raw);
    if (!text) return null;
    if (text === START) return { id: START, label: START, special: true };
    const key = text.toLowerCase();
    let node = byKey.get(key);
    if (!node) {
      node = { id: `s${nodes.length + 1}`, label: cleanLabel(text), status, type };
      byKey.set(key, node);
      nodes.push(node);
    }
    return node;
  };

  eachStatement(specs, (stmt) => {
    const parts = stmt
      .split(/\s*(?:-->|->|→)\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    let prev = null;
    for (let i = 0; i < parts.length; i++) {
      let text = parts[i];
      let label = null;
      if (i > 0) {
        const peeled = peelEdgeLabel(parts[i]);
        text = peeled.text;
        label = peeled.label;
      }
      const node = addNode(text);
      if (!node) continue;
      if (prev) {
        const cl = label ? cleanEdgeLabel(label, 60) : null;
        const k = `${prev.id}->${node.id}->${cl ?? ""}`;
        if (!edgeSet.has(k)) {
          edgeSet.add(k);
          edges.push({ from: prev.id, to: node.id, ...(cl ? { label: cl } : {}) });
        }
      }
      prev = node;
    }
  });

  return { kind: "state", nodes, edges, groups: [] };
}

function nodeLine(n) {
  const shape = NODE_TYPES[n.type] ?? NODE_TYPES.task;
  return `  ${n.id}${shape.open}"${n.label}"${shape.close}:::${STATUS_CLASS[n.status] ?? STATUS_CLASS.plain}`;
}

export function flowToMermaid(flow, direction) {
  const dir = direction || flow.direction || "LR";
  const lines = [`flowchart ${dir}`, ...CLASS_DEFS];
  const nodesByGroup = new Map();
  for (const g of flow.groups ?? []) nodesByGroup.set(g.id, []);
  const ungrouped = [];
  for (const n of flow.nodes) {
    if (n.groupId && nodesByGroup.has(n.groupId)) nodesByGroup.get(n.groupId).push(n);
    else ungrouped.push(n);
  }
  let gi = 0;
  for (const g of flow.groups ?? []) {
    const arr = nodesByGroup.get(g.id) ?? [];
    if (!arr.length) continue;
    gi += 1;
    lines.push(`  subgraph ${g.id}["${g.label}"]`);
    for (const n of arr) lines.push(nodeLine(n));
    lines.push("  end");
    lines.push(`  style ${g.id} ${GROUP_STYLES[(gi - 1) % GROUP_STYLES.length]}`);
  }
  for (const n of ungrouped) lines.push(nodeLine(n));
  for (const e of flow.edges) {
    lines.push(e.label ? `  ${e.from} -->|${e.label}| ${e.to}` : `  ${e.from} --> ${e.to}`);
  }
  return `${lines.join("\n")}\n`;
}

export function sequenceToMermaid(seq) {
  const lines = ["sequenceDiagram"];
  for (const p of seq.participants) lines.push(`  participant ${p.id} as ${p.label}`);
  for (const e of seq.events) {
    if (e.type === "note") lines.push(`  Note over ${e.who}: ${e.text}`);
    else lines.push(`  ${e.from}${e.dashed ? "-->>" : "->>"}${e.to}: ${e.text || " "}`);
  }
  return `${lines.join("\n")}\n`;
}

export function stateToMermaid(state) {
  const lines = ["stateDiagram-v2"];
  for (const n of state.nodes) lines.push(`  state "${n.label}" as ${n.id}`);
  for (const e of state.edges) {
    const from = e.from === "[*]" ? "[*]" : e.from;
    const to = e.to === "[*]" ? "[*]" : e.to;
    lines.push(`  ${from} --> ${to}${e.label ? ` : ${e.label}` : ""}`);
  }
  return `${lines.join("\n")}\n`;
}

export function diagramToMermaid(diagram, direction) {
  if (!diagram) return "";
  if (diagram.kind === "sequence") return sequenceToMermaid(diagram);
  if (diagram.kind === "state") return stateToMermaid(diagram);
  return flowToMermaid(diagram, direction);
}

export function hasDiagramContent(diagram) {
  if (!diagram) return false;
  if (diagram.kind === "sequence") return diagram.events.some((e) => e.type === "message");
  if (diagram.kind === "state") return diagram.nodes.length > 0 || diagram.edges.length > 0;
  return diagram.nodes.length > 0;
}

export function lintDiagram(diagram) {
  const warnings = [];
  if (!diagram || diagram.kind !== "flow") return warnings;
  const n = diagram.nodes.length;
  const e = diagram.edges.length;
  const groups = diagram.groups?.length ?? 0;
  const degree = new Map();
  for (const edge of diagram.edges) {
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }
  const maxDeg = Math.max(0, ...degree.values());
  const hasLabels = diagram.edges.some((edge) => edge.label);
  if (n >= 8 && groups === 0 && !hasLabels && e === n - 1 && maxDeg <= 2) {
    warnings.push(
      `flow has ${n} nodes in a plain chain with no groups, edge labels, or branches — add [Group] layers, labels (A -> B : does), @types (db/api/decision/queue/actor), or use --diagram sequence|state`,
    );
  }
  return warnings;
}

export function changesToMermaid(changes, direction = "TB") {
  const lines = [`flowchart ${direction}`, ...CLASS_DEFS];
  const nodeById = new Map(changes.nodes.map((n) => [n.id, n]));
  const nodeText = (n) => `  ${n.id}["${n.label}"]:::${STATUS_CLASS[n.status] ?? STATUS_CLASS.plain}`;
  if (changes.aggregated) {
    for (const n of changes.nodes) lines.push(nodeText(n));
  } else {
    let gi = 0;
    for (const g of changes.groups) {
      gi += 1;
      const gid = `g${gi}`;
      lines.push(`  subgraph ${gid}["${cleanLabel(g.label)}"]`);
      for (const nid of g.nodeIds) {
        const n = nodeById.get(nid);
        if (n) lines.push(nodeText(n));
      }
      lines.push("  end");
    }
  }
  for (const e of changes.edges) {
    if (nodeById.has(e.from) && nodeById.has(e.to)) lines.push(`  ${e.from} --> ${e.to}`);
  }
  return `${lines.join("\n")}\n`;
}

function git(cwd, args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 32 * 1024 * 1024,
  });
}

const CODE_EXT = /\.(?:mjs|cjs|js|jsx|ts|tsx|mts|cts|vue|svelte|astro)$/i;
const RESOLVE_EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"];
const TEST_PATH = /(^|\/)(__tests__|tests?|spec)(\/|$)|\.(test|spec)\.[^./]+$/i;
const MAX_DIAGRAM_FILES = 24;

function statusFromPorcelain(xy) {
  if (xy === "??" || xy.includes("A")) return "added";
  if (xy.includes("D")) return "removed";
  if (xy.includes("U")) return "risk";
  return "changed";
}

function statusFromNameStatus(code) {
  if (code.startsWith("A")) return "added";
  if (code.startsWith("D")) return "removed";
  if (code.startsWith("U")) return "risk";
  return "changed";
}

function parseNumstat(out) {
  const map = new Map();
  for (const line of out.split("\n")) {
    if (!line.trim()) continue;
    const [a, d, ...rest] = line.split("\t");
    const file = rest.join("\t");
    if (!file) continue;
    const binary = a === "-" || d === "-";
    map.set(file, { added: binary ? 0 : Number.parseInt(a, 10) || 0, deleted: binary ? 0 : Number.parseInt(d, 10) || 0, binary });
  }
  return map;
}

function countLines(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) return null;
    const buf = fs.readFileSync(file);
    if (buf.includes(0)) return null; // binary
    if (buf.length === 0) return 0;
    let lines = 1;
    for (const b of buf) if (b === 10) lines++;
    if (buf[buf.length - 1] === 10) lines--;
    return lines;
  } catch {
    return null;
  }
}

function resolveImport(fromAbs, spec, absSet) {
  if (!spec.startsWith(".")) return null;
  const base = path.resolve(path.dirname(fromAbs), spec);
  const tries = [base, ...RESOLVE_EXTS.map((e) => base + e)];
  for (const t of tries) {
    const norm = path.normalize(t);
    if (absSet.has(norm)) return norm;
  }
  return null;
}

function importSpecs(text) {
  const out = new Set();
  const re = /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s*)["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(text))) out.add(m[1]);
  return out;
}

function buildChanges(root, entries, meta) {
  const absMap = new Map();
  const fileList = entries
    .map((e) => ({
      rel: e.rel.replace(/\\/g, "/"),
      status: e.status,
      added: e.added ?? 0,
      deleted: e.deleted ?? 0,
      binary: !!e.binary,
      isTest: TEST_PATH.test(e.rel),
      abs: path.resolve(root, e.rel),
    }))
    .filter((f) => f.rel && !f.rel.startsWith("../"))
    .sort((a, b) => a.rel.localeCompare(b.rel));

  for (const f of fileList) absMap.set(f.abs, f);

  const counts = { added: 0, changed: 0, removed: 0, total: fileList.length, addedLines: 0, deletedLines: 0 };
  for (const f of fileList) {
    counts[f.status] = (counts[f.status] ?? 0) + 1;
    counts.addedLines += f.added;
    counts.deletedLines += f.deleted;
  }

  const nodes = [];
  const groups = [];
  const edges = [];
  const aggregated = fileList.length > MAX_DIAGRAM_FILES;

  if (aggregated) {
    const byDir = new Map();
    for (const f of fileList) {
      const dir = path.dirname(f.rel) === "." ? "root" : path.dirname(f.rel);
      if (!byDir.has(dir)) byDir.set(dir, []);
      byDir.get(dir).push(f);
    }
    const sortedDirs = [...byDir.keys()].sort((a, b) => a.localeCompare(b));
    sortedDirs.forEach((dir, i) => {
      const list = byDir.get(dir);
      const statuses = new Set(list.map((f) => f.status));
      const status = statuses.size === 1 ? list[0].status : "changed";
      nodes.push({ id: `c${i + 1}`, label: cleanLabel(`${dir} (${list.length})`), status, dir });
    });
  } else {
    const byDir = new Map();
    for (const f of fileList) {
      const dir = path.dirname(f.rel) === "." ? "root" : path.dirname(f.rel);
      if (!byDir.has(dir)) byDir.set(dir, []);
      byDir.get(dir).push(f);
    }
    const sortedDirs = [...byDir.keys()].sort((a, b) => a.localeCompare(b));
    const fileNode = new Map();
    let gCount = 0;
    let nCount = 0;
    for (const dir of sortedDirs) {
      gCount += 1;
      const group = { id: `g${gCount}`, label: dir, nodeIds: [] };
      for (const f of byDir.get(dir)) {
        nCount += 1;
        const node = { id: `c${nCount}`, label: cleanLabel(path.basename(f.rel)), status: f.status, dir, rel: f.rel };
        nodes.push(node);
        group.nodeIds.push(node.id);
        fileNode.set(f.abs, node.id);
      }
      groups.push(group);
    }
    // Edges: relative imports between changed code files.
    const seen = new Set();
    for (const f of fileList) {
      if (f.status === "removed" || f.binary || !CODE_EXT.test(f.rel)) continue;
      let text;
      try {
        const st = fs.statSync(f.abs);
        if (!st.isFile() || st.size > 300 * 1024) continue;
        text = fs.readFileSync(f.abs, "utf8");
      } catch {
        continue;
      }
      for (const spec of importSpecs(text)) {
        const target = resolveImport(f.abs, spec, absMap);
        if (!target || target === f.abs) continue;
        const from = fileNode.get(f.abs);
        const to = fileNode.get(target);
        if (!from || !to) continue;
        const key = `${from}->${to}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({ from, to });
      }
    }
  }

  return {
    root,
    name: path.basename(root),
    branch: meta.branch ?? "",
    source: meta.source,
    commitSubject: meta.commitSubject ?? null,
    files: fileList,
    nodes,
    groups,
    edges,
    aggregated,
    counts,
  };
}

const LAST_COMMIT_WINDOW_SEC = 6 * 60 * 60;

/**
 * Collect changed files for a report. Uses the working tree when dirty; if clean,
 * falls back to the most recent commit when it is fresh (<= 6h old).
 */
export function collectGitChanges(cwd, opts = {}) {
  if (opts.skip) return null;
  let root;
  try {
    root = git(cwd, ["rev-parse", "--show-toplevel"]).trim();
  } catch {
    return null;
  }
  let branch = "";
  try {
    branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  } catch {
    branch = "";
  }

  let entries = [];
  let source = "working tree";
  let commitSubject = null;

  let statusOut = "";
  try {
    statusOut = git(root, ["status", "--porcelain=v1", "-z", "-uall"]);
  } catch {
    statusOut = "";
  }

  const statsMap = new Map();
  let numOut = "";
  try {
    numOut = git(root, ["diff", "--numstat", "--no-renames", "HEAD", "--"]);
  } catch {
    try {
      numOut = git(root, ["diff", "--numstat", "--no-renames", "--cached"]);
    } catch {
      numOut = "";
    }
  }
  for (const [k, v] of parseNumstat(numOut)) statsMap.set(k, v);

  const parts = statusOut.split("\0");
  let i = 0;
  const seen = new Set();
  while (i < parts.length) {
    const entry = parts[i++];
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    const rel = entry.slice(3);
    if (xy[0] === "R" || xy[0] === "C") i++; // skip original path in -z output
    if (!rel || seen.has(rel)) continue;
    seen.add(rel);
    const status = statusFromPorcelain(xy);
    const st = statsMap.get(rel);
    let added = st?.added ?? 0;
    const deleted = st?.deleted ?? 0;
    let binary = st?.binary ?? false;
    if (xy === "??") {
      const lines = countLines(path.resolve(root, rel));
      if (lines == null) binary = true;
      else added = lines;
    }
    entries.push({ rel, status, added, deleted, binary });
  }

  if (entries.length === 0) {
    // Clean tree: fall back to the last commit if it is recent.
    let commitTs = 0;
    try {
      commitTs = Number.parseInt(git(root, ["log", "-1", "--format=%ct"]).trim(), 10) || 0;
    } catch {
      commitTs = 0;
    }
    const fresh = commitTs > 0 && Date.now() / 1000 - commitTs <= LAST_COMMIT_WINDOW_SEC;
    if (fresh) {
      try {
        const nsOut = git(root, ["diff-tree", "--no-commit-id", "--name-status", "-r", "--root", "--no-renames", "HEAD"]);
        const cStats = new Map();
        try {
          const showOut = git(root, ["show", "--numstat", "--format=", "--no-renames", "HEAD"]);
          for (const [k, v] of parseNumstat(showOut)) cStats.set(k, v);
        } catch {
          /* stats are optional */
        }
        const cEntries = [];
        for (const line of nsOut.split("\n")) {
          if (!line.trim()) continue;
          const [code, ...rest] = line.split("\t");
          const rel = rest.join("\t").trim();
          if (!rel) continue;
          const st = cStats.get(rel);
          cEntries.push({
            rel,
            status: statusFromNameStatus(code),
            added: st?.added ?? 0,
            deleted: st?.deleted ?? 0,
            binary: st?.binary ?? false,
          });
        }
        if (cEntries.length > 0) {
          entries = cEntries;
          source = "last commit";
          try {
            commitSubject = git(root, ["log", "-1", "--format=%s"]).trim() || null;
          } catch {
            commitSubject = null;
          }
        }
      } catch {
        /* no commits yet */
      }
    }
  }

  if (entries.length === 0) {
    return buildChanges(root, [], { branch, source, commitSubject });
  }
  return buildChanges(root, entries, { branch, source, commitSubject });
}

const LEGEND = [
  ["s-added", "new"],
  ["s-changed", "changed"],
  ["s-removed", "removed"],
  ["s-verified", "verified"],
  ["s-risk", "risk / blocked"],
  ["s-plain", "unchanged"],
];

function legendHtml() {
  return `<div class="legend">${LEGEND.map(
    ([cls, label]) => `<span class="chip"><i class="sw ${cls}"></i>${escHtml(label)}</span>`,
  ).join("")}</div>`;
}

export function buildReportHtml({ title, createdAt, flow, changes, notes, tests, mermaidJs }) {
  const diagramMermaid = flow && hasDiagramContent(flow) ? diagramToMermaid(flow) : null;
  const changesMermaid = changes && changes.nodes.length ? changesToMermaid(changes) : null;
  const diagramTitle = flow?.kind === "sequence" ? "Sequence" : flow?.kind === "state" ? "State" : "Flow";
  const diagramLegend = !flow || flow.kind === "flow" ? legendHtml() : "";

  const cards = [];
  if (diagramMermaid) {
    cards.push(`<section class="card">
  <div class="card-head"><h2>${diagramTitle}</h2>${diagramLegend}</div>
  <pre class="mermaid">${escHtml(diagramMermaid)}</pre>
  <details class="source"><summary>Mermaid source</summary><pre>${escHtml(diagramMermaid)}</pre></details>
</section>`);
  }
  if (changesMermaid) {
    const c = changes.counts;
    const statBits = [`${c.total} file${c.total === 1 ? "" : "s"}`];
    if (c.addedLines || c.deletedLines) statBits.push(`+${c.addedLines} −${c.deletedLines}`);
    if (changes.source === "last commit" && changes.commitSubject) statBits.push(`last commit: ${changes.commitSubject}`);
    const fileRows = changes.files
      .map((f) => {
        const stat = f.binary ? "binary" : `+${f.added} −${f.deleted}`;
        return `<li><span class="dot ${STATUS_CLASS[f.status] ?? STATUS_CLASS.plain}"></span><code>${escHtml(f.rel)}</code><span class="file-stat">${escHtml(stat)}</span></li>`;
      })
      .join("\n");
    cards.push(`<section class="card">
  <div class="card-head"><h2>Changed components</h2><span class="sub">${escHtml(statBits.join(" · "))}</span></div>
  ${legendHtml()}
  <pre class="mermaid">${escHtml(changesMermaid)}</pre>
  <details class="source"><summary>Changed files (${changes.files.length})</summary>
    <ul class="files">${fileRows}</ul>
  </details>
  <details class="source"><summary>Mermaid source</summary><pre>${escHtml(changesMermaid)}</pre></details>
</section>`);
  }

  const noteItems = (notes ?? []).filter((n) => String(n).trim()).map((n) => `<li>${escHtml(n)}</li>`).join("");
  const testItems = (tests ?? []).filter((t) => String(t).trim()).map((t) => `<li><span class="check">✓</span> ${escHtml(t)}</li>`).join("");
  if (noteItems || testItems) {
    cards.push(`<section class="card notes">
  <div class="card-head"><h2>Summary</h2></div>
  ${noteItems ? `<ul class="bullets">${noteItems}</ul>` : ""}
  ${testItems ? `<ul class="checks">${testItems}</ul>` : ""}
</section>`);
  }

  const metaBits = [];
  if (changes) metaBits.push(changes.name || "repo");
  if (changes?.branch) metaBits.push(changes.branch);
  metaBits.push(new Date(createdAt).toLocaleString());

  const safeMermaidJs = String(mermaidJs ?? "").replace(/<\/script/gi, "<\\/script");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f8fafc; color: #0f172a; font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; }
  main { max-width: 1040px; margin: 0 auto; padding: 36px 24px 56px; }
  header { margin-bottom: 24px; }
  .eyebrow { font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: #64748b; font-weight: 600; }
  h1 { font-size: 28px; line-height: 1.2; margin: 6px 0 8px; letter-spacing: -0.01em; }
  .meta { color: #64748b; font-size: 13px; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 20px 22px; margin-bottom: 18px; box-shadow: 0 1px 2px rgba(15,23,42,.04); }
  .card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 6px; }
  h2 { font-size: 15px; text-transform: uppercase; letter-spacing: .08em; color: #334155; margin: 0; }
  .sub { color: #64748b; font-size: 12.5px; }
  .legend { display: flex; flex-wrap: wrap; gap: 10px 16px; margin: 4px 0 14px; font-size: 12.5px; color: #475569; }
  .chip { display: inline-flex; align-items: center; gap: 6px; }
  .sw, .dot { width: 11px; height: 11px; border-radius: 3px; display: inline-block; border: 1.5px solid transparent; }
  .sw.s-added, .dot.s-added { background: #dcfce7; border-color: #16a34a; }
  .sw.s-changed, .dot.s-changed { background: #fef3c7; border-color: #d97706; }
  .sw.s-removed, .dot.s-removed { background: #fee2e2; border-color: #dc2626; }
  .sw.s-risk, .dot.s-risk { background: #ffedd5; border-color: #ea580c; }
  .sw.s-verified, .dot.s-verified { background: #dbeafe; border-color: #2563eb; }
  .sw.s-plain, .dot.s-plain { background: #f1f5f9; border-color: #64748b; }
  pre.mermaid { margin: 0; padding: 8px 4px; background: transparent; overflow-x: auto; text-align: center; }
  details.source { margin-top: 10px; border-top: 1px dashed #e2e8f0; padding-top: 8px; }
  details.source summary { cursor: pointer; color: #64748b; font-size: 12.5px; }
  details.source pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; font-size: 12px; overflow-x: auto; }
  ul.files { list-style: none; margin: 10px 0 0; padding: 0; font-size: 12.5px; }
  ul.files li { display: flex; align-items: center; gap: 8px; padding: 3px 0; }
  ul.files code { flex: 1; }
  .file-stat { color: #64748b; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .notes h2 { margin-bottom: 10px; }
  ul.bullets { margin: 0; padding-left: 20px; }
  ul.bullets li { margin: 4px 0; }
  ul.checks { list-style: none; margin: 12px 0 0; padding: 0; }
  ul.checks li { margin: 4px 0; color: #1e3a8a; }
  .check { color: #2563eb; font-weight: 700; }
  footer { color: #94a3b8; font-size: 12px; text-align: center; margin-top: 26px; }
</style>
</head>
<body>
<main>
  <header>
    <div class="eyebrow">Pi work report</div>
    <h1>${escHtml(title)}</h1>
    <div class="meta">${escHtml(metaBits.join(" · "))}</div>
  </header>
  ${cards.join("\n  ")}
  <footer>Generated by pi-diagram</footer>
</main>
<script>${safeMermaidJs}</script>
<script>
  mermaid.initialize({
    startOnLoad: true,
    theme: "base",
    securityLevel: "strict",
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif',
    flowchart: { curve: "basis", htmlLabels: true, nodeSpacing: 44, rankSpacing: 64, padding: 14 },
    sequence: { actorMargin: 46, messageMargin: 34, mirrorActors: true, wrap: true },
    state: { useMaxWidth: true },
    themeVariables: {
      edgeLabelBackground: "#ffffff",
      fontSize: "14px",
      primaryColor: "#f1f5f9",
      primaryTextColor: "#0f172a",
      primaryBorderColor: "#94a3b8",
      lineColor: "#64748b",
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif'
    }
  });
</script>
</body>
</html>
`;
}
