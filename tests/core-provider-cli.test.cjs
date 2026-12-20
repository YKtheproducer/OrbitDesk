"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { setTimeout: delay } = require("node:timers/promises");
const test = require("node:test");
const { OrbitService } = require("../core/service.cjs");
const { OrbitStore } = require("../core/store.cjs");
const { resolveEngine, launchSpec, interactiveSpec } = require("../core/engines.cjs");

function fixture(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "orbit-provider-"));
  t.after(() => {
    const resolved = fs.realpathSync(root);
    assert.equal(path.dirname(resolved), parent);
    assert.match(path.basename(resolved), /^orbit-provider-/);
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return root;
}

test("new provider CLI fixtures complete and fail through the normal task path", async (t) => {
  const root = fixture(t);
  const cli = path.join(root, "provider.cjs");
  const projectPath = path.join(root, "project with spaces");
  fs.mkdirSync(projectPath);
  fs.writeFileSync(path.join(projectPath, "fixture.txt"), "orbit-fixture-✓");
  fs.writeFileSync(cli, String.raw`
    const fs = require('node:fs');
    const path = require('node:path');
    const [id, ...args] = process.argv.slice(2);
    const input = id === 'kimi' ? args[args.indexOf('--prompt') + 1] : fs.readFileSync(0, 'utf8');
    if (id === 'deepseek' && (!args.includes('--approval-policy') || !args.includes('never'))) process.exit(98);
    if (id === 'qwen' && (!args.includes('plan') || !input.startsWith('Task: '))) process.exit(98);
    const project = id === 'kimi' ? args[args.indexOf('--add-dir') + 1] : process.cwd();
    if (id === 'kimi' && (!args.includes('--agent-file') || !input.startsWith('Task: ') ||
        !input.includes('Project directory: ' + project) || !project || project === process.cwd() ||
        fs.existsSync(path.join(process.cwd(), '.kimi-code')))) process.exit(98);
    if (input.includes('denial fixture')) {
      console.log(JSON.stringify({type:'error',message:'Authentication required'}));
      process.exitCode = 1;
      return;
    }
    const content = fs.readFileSync(path.join(project, 'fixture.txt'), 'utf8');
    const frames = id === 'deepseek' ? [{type:'final',reason:{kind:'completed'},sessionId:'session-fake',text:content}] :
      id === 'qwen' ? [{type:'result',subtype:'success',is_error:false,terminal_reason:'completed',result:content}] :
      [{role:'assistant',content}, {role:'meta',type:'session.resume_hint',session_id:'fake'}];
    const output = frames.map(value => JSON.stringify(value)).join('\n') + '\n';
    process.stdout.write(output.slice(0, 12));
    process.stderr.write('Provider progress\n');
    setTimeout(() => process.stdout.write(output.slice(12)), 20);
  `);
  const service = new OrbitService({
    dataDir: path.join(root, "data"),
    workspacePath: path.join(root, "workspace"),
    engineResolver(id, options) {
      const engine = resolveEngine(id, options);
      return ["deepseek", "qwen", "kimi"].includes(id)
        ? { ...engine, available: true, command: process.execPath, prefix: [cli, id], node: false, runtimeVersion: "0.30.0" }
        : engine;
    },
  });
  await service.initialize();
  try {
    const project = service.createProject({ name: "Fixture", path: projectPath });
    for (const id of ["deepseek", "qwen", "kimi"]) {
      const agent = service.createAgent({ name: id, engine: id });
      for (const failed of [false, true]) {
        const task = service.createTask({ title: failed ? "denial fixture" : "Inspect fixture", projectId: project.id, agentId: agent.id });
        const run = service.runTask({ id: task.id });
        let completed;
        for (let i = 0; i < 200; i++) {
          completed = service.store.get("SELECT * FROM runs WHERE id=?", run.id);
          if (completed.status !== "running") break;
          await delay(20);
        }
        assert.equal(completed.status, failed ? "failed" : "completed", `${id}: ${completed.error}`);
        assert.equal(completed.outcome, failed ? "provider-error" : "success");
        assert.equal(completed.resultText, failed ? null : "orbit-fixture-✓");
        assert.equal(service.getTask(task.id).status, failed ? "failed" : "review");
      }
    }
  } finally {
    await service.close();
  }
});

test("provider launch specifications enforce their configured access modes", () => {
  const task = { title: "/goal must be treated as text" };
  const kimi = resolveEngine("kimi");
  assert.throws(() => launchSpec(kimi, { accessMode: "workspace-write" }, task), /Kimi Code/);
  assert.match(interactiveSpec(kimi, { accessMode: "read-only" }).args.find((value) => value.endsWith(".md")), /kimi-read-only\.md$/);
  const qwen = { ...resolveEngine("qwen"), runtimeVersion: "0.30.0" };
  assert.match(launchSpec(qwen, {}, task).input, /^Task: \/goal/);
  assert.throws(() => launchSpec(qwen, { accessMode: "workspace-write" }, task), /Qwen Code/);
  const deepseek = resolveEngine("deepseek");
  assert.throws(() => interactiveSpec(deepseek, {}), /etkileşimli terminali/);
  assert.throws(() => launchSpec(deepseek, { model: "override" }, task), /CLI yapılandırmasında seçin/);
});

test("v4 upgrades v3 agents and preserves session, run, and task relationships", (t) => {
  const file = path.join(fixture(t), "orbitdesk.db");
  const previous = new DatabaseSync(file);
  previous.exec(`
    PRAGMA foreign_keys=OFF;
    CREATE TABLE projects (id TEXT PRIMARY KEY,name TEXT NOT NULL,path TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT;
    CREATE TABLE agents (id TEXT PRIMARY KEY,name TEXT NOT NULL,engine TEXT NOT NULL CHECK(engine IN ('codex','claude','antigravity','deepseek','demo')),model TEXT NOT NULL,color TEXT NOT NULL,createdAt TEXT NOT NULL,accessMode TEXT NOT NULL) STRICT;
    CREATE TABLE tasks (id TEXT PRIMARY KEY,name TEXT,agentId TEXT REFERENCES agents(id),runId TEXT REFERENCES runs(id),worktreePath TEXT,branch TEXT) STRICT;
    CREATE TABLE runs (id TEXT PRIMARY KEY,taskId TEXT REFERENCES tasks(id),agentId TEXT REFERENCES agents(id),status TEXT,output TEXT,resultText TEXT,outcome TEXT) STRICT;
    CREATE TABLE sessions (id TEXT PRIMARY KEY,agentId TEXT REFERENCES agents(id),taskId TEXT REFERENCES tasks(id),output TEXT) STRICT;
    INSERT INTO agents VALUES ('a','Legacy','claude','','#123456','2020','workspace-write');
    INSERT INTO tasks VALUES ('t','Task','a','r','worktree','branch');
    INSERT INTO runs VALUES ('r','t','a','completed','old output','old response','success');
    INSERT INTO sessions VALUES ('s','a','t','old session');
    PRAGMA user_version=3;
  `);
  previous.close();
  const store = new OrbitStore(file);
  try {
    assert.equal(store.get("PRAGMA user_version").user_version, 4);
    assert.equal(store.get("PRAGMA foreign_keys").foreign_keys, 1);
    assert.deepEqual(store.all("PRAGMA foreign_key_check"), []);
    assert.equal(store.get("SELECT accessMode FROM agents WHERE id='a'").accessMode, "workspace-write");
    assert.equal(store.get("SELECT resultText FROM runs WHERE id='r'").resultText, "old response");
    assert.equal(store.get("SELECT output FROM sessions WHERE id='s'").output, "old session");
    for (const id of ["qwen", "kimi"])
      store.run("INSERT INTO agents (id,name,engine,model,color,createdAt) VALUES (?, 'New', ?, '', '#123456', '2020')", id, id);
    const saved = new DatabaseSync(`${file}.before-v4.bak`, { readOnly: true });
    try {
      assert.equal(saved.prepare("PRAGMA user_version").get().user_version, 3);
      assert.equal(saved.prepare("SELECT agentId FROM sessions WHERE id='s'").get().agentId, "a");
      assert.deepEqual(saved.prepare("PRAGMA foreign_key_check").all(), []);
    } finally {
      saved.close();
    }
  } finally {
    store.close();
  }
});
