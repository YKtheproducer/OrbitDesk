"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { OrbitStore } = require("../core/store.cjs");
const { SessionManager } = require("../core/sessions.cjs");
function setup(options = {}) {
  const store = new OrbitStore(":memory:");
  const children = [];
  const provider = { spawn(command, args, config) {
    if (options.spawnFailure) throw new Error("spawn failed");
    const p = { command, args, config, writes: [], sizes: [], killed: false,
      onData(fn) { this.data = fn; }, onExit(fn) { this.exit = fn; },
      write(data) { this.writes.push(data); }, resize(c, r) { this.sizes.push([c, r]); }, kill() { this.killed = true; } };
    children.push(p); return p;
  } };
  const agent = { id: "a", name: "Atlas", engine: "codex", model: "safe-model" };
  const manager = new SessionManager({ store, resolveAgent: () => agent, resolveProject: () => ({ id: "p", path: process.cwd() }), resolveTask: () => ({ id: "t", projectId: "p", agentId: "a", title: "Task" }), engineResolver: () => ({ available: true, command: "codex", prefix: [] }), ptyProvider: provider, maxParallel: () => options.max || 2, activeRunCount: () => options.runs || 0, isAgentBusy: () => !!options.busy });
  manager.initialize();
  return { manager, store, children, agent };
}
test("terminal streams, persists bounded history, resizes and closes only on exit", async () => {
  const { manager, store, children } = setup();
  const changes = [], data = [];
  manager.on("change", () => changes.push(true)); manager.on("data", e => data.push(e));
  const s = manager.createSession({ agentId: "a", projectId: "p", taskId: "t", cols: 90, rows: 30 });
  const p = children[0];
  assert.deepEqual(p.args, ["--sandbox", "read-only", "--model", "safe-model"]);
  assert.equal(p.config.cwd, require("node:fs").realpathSync(process.cwd()));
  assert.equal(p.config.env.NODE_OPTIONS, undefined);
  assert.equal(p.config.env.ELECTRON_RUN_AS_NODE, undefined);
  manager.writeSession({ id: s.id, data: "hello\r" });
  manager.resizeSession({ id: s.id, cols: 100, rows: 40 });
  assert.deepEqual(p.writes, ["hello\r"]); assert.deepEqual(p.sizes, [[100, 40]]);
  assert.throws(() => manager.writeSession({ id: s.id, data: "x".repeat(65537) }));
  assert.throws(() => manager.resizeSession({ id: s.id, cols: 19, rows: 40 }));
  p.data("🙂".repeat(70000));
  assert.equal(data.length, 1);
  const closing = manager.closeSession({ id: s.id });
  assert.equal(p.killed, true); assert.equal(manager.activeCount, 1);
  p.exit({ exitCode: 0 }); await closing; p.exit({ exitCode: 1 });
  const row = manager.snapshot()[0];
  assert.equal(manager.activeCount, 0); assert.equal(row.status, "exited");
  assert.ok(Buffer.byteLength(row.output) <= 256 * 1024); assert.equal(row.cols, 100);
  assert.ok(changes.length >= 3); store.close();
});
test("restart recovery, busy limits and readiness errors", () => {
  const { manager, store, children } = setup();
  const s = manager.createSession({ agentId: "a", projectId: "p" });
  assert.throws(() => manager.createSession({ agentId: "a", projectId: "p" }), /zaten/);
  const next = new SessionManager({ store }); next.initialize();
  assert.equal(next.snapshot().find(x => x.id === s.id).status, "interrupted");
  children[0].exit({ exitCode: 0 }); store.close();
  const busy = setup({ busy: true }); assert.throws(() => busy.manager.createSession({ agentId: "a", projectId: "p" }), /zaten/); busy.store.close();
  const full = setup({ max: 1, runs: 1 }); assert.throws(() => full.manager.createSession({ agentId: "a", projectId: "p" }), /sınır/); full.store.close();
  const unavailable = setup(); unavailable.manager.ptyProvider = {}; assert.equal(unavailable.manager.availability().available, false); assert.throws(() => unavailable.manager.createSession({ agentId: "a", projectId: "p" }), /kullanılamıyor/); unavailable.store.close();
});
test("spawn failure persists failed session; demo launches only the fixed script", async () => {
  const failed = setup({ spawnFailure: true });
  let notifications = 0; failed.manager.on("change", () => notifications++);
  assert.throws(() => failed.manager.createSession({ agentId: "a", projectId: "p" }), /spawn failed/);
  const row = failed.manager.snapshot()[0];
  assert.equal(row.status, "failed"); assert.equal(row.error, "spawn failed"); assert.ok(row.endedAt);
  assert.equal(notifications, 1); assert.equal(failed.manager.activeCount, 0); failed.store.close();
  const demo = setup(); demo.agent.engine = "demo"; demo.agent.model = "";
  const s = demo.manager.createSession({ agentId: "a", projectId: "p" }); const p = demo.children[0];
  assert.match(p.args[0], /demo-shell\.cjs$/); assert.equal(p.config.env.ELECTRON_RUN_AS_NODE, undefined);
  const closing = demo.manager.close(); p.exit({ exitCode: 0 }); await closing;
  assert.equal(demo.manager.snapshot().find(x => x.id === s.id).status, "exited"); demo.store.close();
});

test("shutdown rejects further use and frees slots only after PTY exit", async () => {
  const { manager, store, children } = setup();
  const s = manager.createSession({ agentId: "a", projectId: "p" });
  const shutdown = manager.close();
  assert.equal(manager.activeCount, 1);
  assert.throws(() => manager.writeSession({ id: s.id, data: "x" }), /çalışmıyor/);
  assert.throws(() => manager.resizeSession({ id: s.id, cols: 80, rows: 24 }), /çalışmıyor/);
  assert.throws(() => manager.createSession({ agentId: "a", projectId: "p" }), /Geçersiz/);
  children[0].exit({ exitCode: 0 }); await shutdown;
  assert.throws(() => manager.writeSession({ id: s.id, data: "x" }), /çalışmıyor/);
  assert.throws(() => manager.resizeSession({ id: s.id, cols: 80, rows: 24 }), /çalışmıyor/);
  assert.equal(manager.activeCount, 0); store.close();
});
test("failed kill and close timeout keep the PTY slot until actual exit", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, store, children } = setup({ max: 1 });
  const s = manager.createSession({ agentId: "a", projectId: "p" });
  const p = children[0], kill = p.kill;
  p.kill = () => { throw new Error("kill failed"); };
  await assert.rejects(manager.closeSession({ id: s.id }), /kill failed/);
  assert.equal(manager.activeCount, 1); assert.equal(manager.hasActiveAgent("a"), true);
  p.kill = kill;
  const closing = manager.closeSession({ id: s.id });
  const rejected = assert.rejects(closing, /henüz kapanmadı/);
  t.mock.timers.tick(8000); await rejected;
  assert.equal(manager.activeCount, 1); assert.equal(manager.snapshot()[0].status, "running");
  assert.throws(() => manager.createSession({ agentId: "other", projectId: "p" }), /sınır/);
  p.exit({ exitCode: 0 });
  assert.equal(manager.activeCount, 0); assert.equal(manager.snapshot()[0].status, "exited");
  store.close();
});
test("Unicode history stays within the byte limit and preserves complete characters", () => {
  const { manager, store, children } = setup();
  manager.createSession({ agentId: "a", projectId: "p" });
  children[0].data("ö界🙂".repeat(40000));
  children[0].exit({ exitCode: 0 });
  const output = manager.snapshot()[0].output;
  assert.ok(Buffer.byteLength(output) <= 256 * 1024);
  assert.equal(output.includes("�"), false);
  assert.ok(output.endsWith("ö界🙂")); store.close();
});


test("event offsets and live snapshots support replay across Unicode tail truncation", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, store, children } = setup();
  const events = []; manager.on("data", event => events.push(event));
  const s = manager.createSession({ agentId: "a", projectId: "p" });
  const p = children[0];
  p.data("hello🙂");
  const snapshot = manager.snapshot()[0];
  assert.equal(snapshot.output, "hello🙂"); assert.equal(snapshot.outputOffset, 7);
  assert.equal(store.get("SELECT outputOffset FROM sessions WHERE id=?", s.id).outputOffset, 0);
  p.data("界"); p.data("🙂".repeat(70000));
  assert.deepEqual(events.map(e => e.offset), [0, 7, 8]);
  const tailSnapshot = manager.snapshot()[0];
  assert.equal(tailSnapshot.outputOffset, 140008);
  assert.ok(Buffer.byteLength(tailSnapshot.output) <= 256 * 1024);
  const source = events.map(e => e.data).join("");
  assert.equal(tailSnapshot.output, source.slice(tailSnapshot.outputOffset - tailSnapshot.output.length));
  t.mock.timers.tick(100);
  assert.equal(store.get("SELECT outputOffset FROM sessions WHERE id=?", s.id).outputOffset, 140008);
  p.data("end"); p.exit({ exitCode: 0 });
  const finished = manager.snapshot()[0];
  assert.equal(events.at(-1).offset, 140008);
  assert.equal(finished.outputOffset, 140011); assert.ok(finished.output.endsWith("end"));
  assert.equal(store.get("SELECT outputOffset FROM sessions WHERE id=?", s.id).outputOffset, 140011);
  store.close();
});
test("legacy session table migrates with UTF-16 offsets and preserves history", () => {
  const store = new OrbitStore(":memory:");
  store.run(`CREATE TABLE sessions (id TEXT PRIMARY KEY, agentId TEXT NOT NULL, projectId TEXT NOT NULL, taskId TEXT, title TEXT NOT NULL, engine TEXT NOT NULL, cwd TEXT NOT NULL, status TEXT NOT NULL, startedAt TEXT NOT NULL, endedAt TEXT, exitCode INTEGER, output TEXT NOT NULL, cols INTEGER NOT NULL, rows INTEGER NOT NULL, error TEXT) STRICT`);
  store.run("INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", "old", "a", "p", null, "old", "demo", process.cwd(), "running", "2026-01-01", null, null, "a🙂", 80, 24, null);
  const manager = new SessionManager({ store }); manager.initialize();
  const row = manager.snapshot()[0];
  assert.equal(row.output, "a🙂"); assert.equal(row.outputOffset, 3);
  assert.equal(row.status, "interrupted");
  manager.initialize(); assert.equal(manager.snapshot()[0].outputOffset, 3);
  store.close();
});
