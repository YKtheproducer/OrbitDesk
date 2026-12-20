"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { DatabaseSync } = require("node:sqlite");
const { OrbitService } = require("../core/service.cjs");
const { OrbitStore } = require("../core/store.cjs");

const resolver = (id) => ({ id, label: id, available: true, command: "fake-provider", prefix: [], capabilities: { batch: true, interactive: true } });
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(fn) {
  const end = Date.now() + 3000;
  while (!fn()) { if (Date.now() > end) throw new Error("Run did not finish"); await tick(); }
}
function fixture(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "orbit-v3-"));
  const dataDir = path.join(root, "data"), workspacePath = path.join(root, "workspace");
  fs.mkdirSync(dataDir); fs.mkdirSync(workspacePath);
  let service;
  t.after(async () => {
    if (service) await service.close();
    const resolved = fs.realpathSync(root), rel = path.relative(parent, resolved);
    assert.ok(rel && !rel.startsWith("..") && !path.isAbsolute(rel) && path.basename(resolved).startsWith("orbit-v3-"));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return { root, dataDir, workspacePath, setService: (s) => { service = s; } };
}

test("v2 database migrates with relationships and a restorable backup", async (t) => {
  const f = fixture(t), dbFile = path.join(f.dataDir, "orbitdesk.db");
  const old = new DatabaseSync(dbFile);
  old.exec(`PRAGMA foreign_keys=OFF;
    CREATE TABLE projects (id TEXT PRIMARY KEY,name TEXT NOT NULL,path TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT;
    CREATE TABLE agents (id TEXT PRIMARY KEY,name TEXT NOT NULL,engine TEXT NOT NULL CHECK(engine IN ('codex','claude','demo')),model TEXT NOT NULL,color TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT;
    CREATE TABLE tasks (id TEXT PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL,projectId TEXT NOT NULL REFERENCES projects(id),agentId TEXT NOT NULL REFERENCES agents(id),status TEXT NOT NULL,priority TEXT NOT NULL,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL,runId TEXT REFERENCES runs(id),worktreePath TEXT,branch TEXT) STRICT;
    CREATE TABLE runs (id TEXT PRIMARY KEY,taskId TEXT NOT NULL REFERENCES tasks(id),agentId TEXT NOT NULL REFERENCES agents(id),status TEXT NOT NULL,startedAt TEXT NOT NULL,endedAt TEXT,exitCode INTEGER,error TEXT,output TEXT NOT NULL DEFAULT '') STRICT;
    PRAGMA user_version=2;`);
  old.prepare("INSERT INTO projects VALUES ('p','Old project',?,'2020')").run(f.workspacePath);
  old.exec(`INSERT INTO agents VALUES ('a','Old agent','codex','','#123456','2020');
    INSERT INTO tasks VALUES ('t','Old task','kept','p','a','review','medium','2020','2020','r',NULL,NULL);
    INSERT INTO runs VALUES ('r','t','a','completed','2020','2020',0,NULL,'old output');`);
  old.close();
  const s = new OrbitService({ ...f, engineResolver: resolver }); f.setService(s); await s.initialize();
  assert.equal(s.getAgent("a").accessMode, "read-only");
  assert.equal(s.getTask("t").agentId, "a"); assert.equal(s.getTask("t").runId, "r");
  assert.equal(s.store.get("SELECT output FROM runs WHERE id='r'").output, "old output");
  assert.deepEqual(s.store.all("PRAGMA foreign_key_check"), []);
  assert.equal(s.store.get("PRAGMA user_version").user_version, 4);
  const backupFile = dbFile + ".before-v3.bak"; assert.ok(fs.existsSync(backupFile));
  const backup = new DatabaseSync(backupFile, { readOnly: true });
  try {
    assert.equal(backup.prepare("PRAGMA user_version").get().user_version, 2);
    assert.equal(backup.prepare("SELECT agentId FROM tasks WHERE id='t'").get().agentId, "a");
    assert.ok(!backup.prepare("PRAGMA table_info(agents)").all().some((c) => c.name === "accessMode"));
    assert.deepEqual(backup.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { backup.close(); }
  const agent = s.createAgent({ name: "New", engine: "antigravity", color: "#abcdef" });
  assert.equal(agent.engine, "antigravity");
  s.updateAgent({ id: agent.id, accessMode: "workspace-write" });
  await s.close();
  const reopened = new OrbitService({ ...f, engineResolver: resolver }); f.setService(reopened); await reopened.initialize();
  assert.equal(reopened.getAgent(agent.id).accessMode, "workspace-write");
  assert.equal(reopened.getTask("t").agentId, "a");
});

test("migration preserves an older backup and creates a restorable current backup", (t) => {
  const f = fixture(t), dbFile = path.join(f.dataDir, "orbitdesk.db");
  const old = new DatabaseSync(dbFile);
  old.exec(`CREATE TABLE agents (id TEXT PRIMARY KEY,name TEXT NOT NULL,engine TEXT NOT NULL CHECK(engine IN ('codex','claude','demo')),model TEXT NOT NULL,color TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT;
    INSERT INTO agents VALUES ('current','Current agent','codex','','#123456','2020');
    PRAGMA user_version=2;`);
  old.close();
  const stale = dbFile + ".before-v3.bak";
  fs.writeFileSync(stale, "older backup");
  const store = new OrbitStore(dbFile);
  try {
    assert.equal(fs.readFileSync(stale, "utf8"), "older backup");
    const v3Backups = store.backupPaths.filter((name) => path.basename(name).startsWith("orbitdesk.db.before-v3"));
    assert.equal(v3Backups.length, 1);
    const fresh = v3Backups[0];
    assert.notEqual(fresh, stale);
    const backup = new DatabaseSync(fresh, { readOnly: true });
    try {
      assert.equal(backup.prepare("PRAGMA user_version").get().user_version, 2);
      assert.equal(backup.prepare("SELECT name FROM agents WHERE id='current'").get().name, "Current agent");
      assert.ok(!backup.prepare("PRAGMA table_info(agents)").all().some((c) => c.name === "accessMode"));
      assert.deepEqual(backup.prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal(backup.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    } finally { backup.close(); }
    assert.equal(store.get("PRAGMA user_version").user_version, 4);
  } finally { store.close(); }
});

test("background Codex outcome follows provider protocol rather than exit code", async (t) => {
  const f = fixture(t); let nextOutput = "";
  const spawnImpl = () => {
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
    const output = nextOutput;
    child.stdin.on("finish", () => setImmediate(() => { child.stdout.write(output); child.stdout.end(); child.stderr.end(); child.emit("close", 0); }));
    return child;
  };
  const s = new OrbitService({ ...f, engineResolver: resolver, spawnImpl }); f.setService(s); await s.initialize();
  const projectId = s.snapshot().projects[0].id;
  const agent = s.createAgent({ name: "Codex", engine: "codex", color: "#123456" });
  const cases = [
    { output: JSON.stringify({ type: "turn.failed", error: { message: "provider failed" } }) + "\n", run: "failed", task: "failed", outcome: "provider-error", text: null },
    { output: [JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Partial result" } }), JSON.stringify({ type: "turn.completed" }), "Error: authentication required"].join("\n") + "\n", run: "failed", task: "failed", outcome: "provider-error", text: null },
    { output: [JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Completed result" } }), JSON.stringify({ type: "turn.completed" })].join("\n") + "\n", run: "completed", task: "review", outcome: "success", text: "Completed result" },
    { output: "", run: "failed", task: "failed", outcome: "unknown", text: null },
  ];
  for (const c of cases) {
    nextOutput = c.output;
    const task = s.createTask({ title: "Protocol test", projectId, agentId: agent.id });
    const started = s.runTask({ id: task.id });
    await until(() => s.getTask(task.id).status !== "running");
    const run = s.store.get("SELECT * FROM runs WHERE id=?", started.id);
    assert.equal(run.status, c.run); assert.equal(run.outcome, c.outcome); assert.equal(run.exitCode, 0); assert.equal(run.resultText, c.text);
    assert.equal(s.getTask(task.id).status, c.task);
  }
});
