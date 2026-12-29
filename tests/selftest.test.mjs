// Self-tests for pi-diagram: flow parsing, Mermaid generation, git change maps, HTML, CLI.
// No network, no LLM, no browser. Run: node --test tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "bin", "pi-diagram");

const core = await import(pathToFileURL(path.join(ROOT, "src", "core.mjs")).href);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-diagram-selftest-"));

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function makeRepo(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "commit.gpgsign", "false");
  return dir;
}

// ---------- flow parsing ----------
test("parseFlow parses markers, chains, branches and merges repeated labels", () => {
  const flow = core.parseFlow(["+ POST /export -> ~ ExportService -> orders db; ~ ExportService -> ! queue; ✓ tests"]);
  assert.deepEqual(
    flow.nodes.map((n) => `${n.label}:${n.status}`),
    ["POST /export:added", "ExportService:changed", "orders db:plain", "queue:risk", "tests:verified"],
  );
  assert.deepEqual(
    flow.edges.map((e) => [flow.nodes.find((n) => n.id === e.from).label, flow.nodes.find((n) => n.id === e.to).label]),
    [
      ["POST /export", "ExportService"],
      ["ExportService", "orders db"],
      ["ExportService", "queue"],
    ],
  );
});

test("parseFlow handles unicode arrow, empty specs and duplicate edges", () => {
  const flow = core.parseFlow(["a → b → a", "", "a -> b", "   "]);
  assert.equal(flow.nodes.length, 2);
  assert.equal(flow.edges.length, 2);
});

test("flow mermaid applies semantic classes and sanitizes labels", () => {
  const flow = core.parseFlow(['+ "quoted" <b>label</b> -> ~ svc']);
  const mermaid = core.flowToMermaid(flow);
  assert.match(mermaid, /^flowchart LR\n/);
  assert.match(mermaid, /classDef s-added fill:/);
  assert.match(mermaid, /n1\["'quoted' label"\]:::s-added/);
  assert.match(mermaid, /n1 --> n2/);
  assert.match(mermaid, /n2\["svc"\]:::s-changed/);
});

test("cleanLabel strips newlines, quotes and caps length", () => {
  assert.equal(core.cleanLabel("a\n\tb"), "a b");
  assert.equal(core.cleanLabel('say "hi"'), "say 'hi'");
  assert.equal(core.cleanLabel("x".repeat(120)).length, 90);
});

// ---------- git change maps ----------
test("collectGitChanges reads working tree statuses, stats, groups and import edges", () => {
  const dir = makeRepo("worktree-repo");
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "lib.ts"), "export const x = 1;\n");
  fs.writeFileSync(path.join(dir, "src", "old.ts"), "export const old = 1;\n");
  fs.writeFileSync(path.join(dir, "README.md"), "# hi\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");

  // working tree changes
  fs.writeFileSync(path.join(dir, "src", "lib.ts"), "export const x = 2;\n");
  fs.writeFileSync(path.join(dir, "src", "new.ts"), 'import { x } from "./lib";\nexport const y = x;\n');
  git(dir, "add", "src/new.ts");
  fs.rmSync(path.join(dir, "src", "old.ts"));
  fs.rmSync(path.join(dir, "README.md"));
  fs.writeFileSync(path.join(dir, "tests", "new.test.ts"), "import '../src/new';\n");

  const changes = core.collectGitChanges(dir);
  assert.equal(changes.source, "working tree");
  assert.equal(changes.name, "worktree-repo");
  const byRel = new Map(changes.files.map((f) => [f.rel, f]));
  assert.equal(byRel.get("src/lib.ts").status, "changed");
  assert.equal(byRel.get("src/new.ts").status, "added");
  assert.equal(byRel.get("src/old.ts").status, "removed");
  assert.equal(byRel.get("README.md").status, "removed");
  assert.equal(byRel.get("tests/new.test.ts").status, "added");
  assert.equal(byRel.get("tests/new.test.ts").isTest, true);
  assert.equal(byRel.get("src/new.ts").isTest, false);
  assert.equal(changes.counts.total, 5);
  assert.equal(changes.aggregated, false);

  // group labels
  assert.deepEqual(changes.groups.map((g) => g.label).sort(), ["root", "src", "tests"].sort());

  // import edge: src/new.ts -> src/lib.ts
  const nodeByRel = new Map(changes.nodes.filter((n) => n.rel).map((n) => [n.rel, n.id]));
  assert.ok(
    changes.edges.some((e) => e.from === nodeByRel.get("src/new.ts") && e.to === nodeByRel.get("src/lib.ts")),
    "expected import edge new.ts -> lib.ts",
  );

  const mermaid = core.changesToMermaid(changes);
  assert.match(mermaid, /^flowchart TB\n/);
  assert.match(mermaid, /subgraph g\d+\["src"\]/);
  assert.match(mermaid, /\["lib\.ts"\]:::s-changed/);
  assert.match(mermaid, /\["old\.ts"\]:::s-removed/);
});

test("collectGitChanges aggregates large changes by directory", () => {
  const dir = makeRepo("big-repo");
  fs.mkdirSync(path.join(dir, "src", "a"), { recursive: true });
  fs.mkdirSync(path.join(dir, "src", "b"), { recursive: true });
  for (let i = 0; i < 26; i++) {
    const sub = i % 2 === 0 ? "a" : "b";
    fs.writeFileSync(path.join(dir, "src", sub, `f${i}.ts`), `export const n = ${i};\n`);
  }
  const changes = core.collectGitChanges(dir);
  assert.equal(changes.files.length, 26);
  assert.equal(changes.aggregated, true);
  assert.equal(changes.nodes.length, 2);
  assert.match(changes.nodes[0].label, /\(1[0-9]|\(1[0-9]|\(\d+\)/);
  assert.match(core.changesToMermaid(changes), /:::s-added/);
});

test("collectGitChanges returns null outside git and uses a fresh last commit when clean", () => {
  assert.equal(core.collectGitChanges(tmp), null);
  const dir = makeRepo("clean-repo");
  fs.writeFileSync(path.join(dir, "a.txt"), "hello\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "recent work");
  const changes = core.collectGitChanges(dir);
  assert.equal(changes.source, "last commit");
  assert.equal(changes.commitSubject, "recent work");
  assert.deepEqual(changes.files.map((f) => f.rel), ["a.txt"]);
});

// ---------- HTML ----------
test("buildReportHtml renders cards, legend, notes, tests and escapes user text", () => {
  const flow = core.parseFlow(["+ new route -> ~ service"]);
  const html = core.buildReportHtml({
    title: 'Title <script>alert(1)</script>',
    createdAt: new Date().toISOString(),
    flow,
    changes: null,
    notes: ["Did <b>stuff</b>"],
    tests: ["unit tests"],
    mermaidJs: "window.mermaid={};",
  });
  assert.match(html, /<h1>Title &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/h1>/);
  assert.match(html, /Did &lt;b&gt;stuff&lt;\/b&gt;/);
  assert.match(html, /<pre class="mermaid">flowchart LR/);
  assert.match(html, /class="chip"/);
  assert.match(html, /✓<\/span> unit tests/);
  assert.match(html, /window\.mermaid=\{\};/);
  assert.match(html, /mermaid\.initialize\(/);
  assert.ok(!html.includes('<script>alert(1)</script>'));
});

// ---------- CLI ----------
test("CLI produces a combined report and JSON result", () => {
  const dir = makeRepo("cli-repo");
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "lib.ts"), "export const x = 1;\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
  fs.writeFileSync(path.join(dir, "src", "lib.ts"), "export const x = 2;\n");

  const reportsDir = path.join(tmp, "reports");
  const run = spawnSync(
    process.execPath,
    [CLI, "report", "-t", "Export CSV", "-n", "Added CSV export", "--test", "pnpm test", "--flow", "+ route -> ~ svc", "--cwd", dir, "--json"],
    { encoding: "utf8", env: { ...process.env, PI_DIAGRAM_DIR: reportsDir } },
  );
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout);
  assert.match(out.file, /export-csv\.html$/);
  assert.ok(fs.existsSync(out.file));
  assert.equal(out.changes.source, "working tree");
  assert.equal(out.changes.files[0].path, "src/lib.ts");
  assert.match(out.flowMermaid, /n1\["route"\]:::s-added/);
  assert.match(out.flowMermaid, /n2\["svc"\]:::s-changed/);
  assert.match(out.changesMermaid, /\["lib\.ts"\]:::s-changed/);
  assert.equal(out.opened, false);

  const html = fs.readFileSync(out.file, "utf8");
  assert.match(html, /Export CSV/);
  assert.match(html, /src\/lib\.ts/);
  assert.match(html, /mermaid\.initialize\(/);
  assert.match(html, /class="mermaid"/);
});

test("CLI --mermaid prints only Mermaid and errors when nothing to report", () => {
  const run = spawnSync(process.execPath, [CLI, "report", "-t", "Flow only", "--flow", "+ a -> b", "--no-changes", "--mermaid"], {
    encoding: "utf8",
    cwd: tmp,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^flowchart LR\n/);
  assert.match(run.stdout, /n1\["a"\]:::s-added/);

  const empty = spawnSync(process.execPath, [CLI, "report", "-t", "Nothing", "--cwd", tmp], { encoding: "utf8" });
  assert.equal(empty.status, 2);
  assert.match(empty.stderr, /nothing to report/);

  const bad = spawnSync(process.execPath, [CLI, "report", "--bogus"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown option/);
});

test("CLI --out writes to an explicit path", () => {
  const outFile = path.join(tmp, "custom", "report.html");
  const run = spawnSync(
    process.execPath,
    [CLI, "report", "-t", "Explicit", "-n", "point", "--no-changes", "--no-open", "--out", outFile],
    { encoding: "utf8", cwd: tmp },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.ok(fs.existsSync(outFile));
  assert.match(run.stdout, /Report: /);
  assert.match(fs.readFileSync(outFile, "utf8"), /Explicit/);
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});
