"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { OrbitService } = require("../core/service.cjs");
const { spawn } = require("node:child_process");
const { resolveEngine, launchSpec } = require("../core/engines.cjs");

async function fixture(t, opts = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbitdesk-test-"));
  const config = {
    dataDir: path.join(root, "data"),
    workspacePath: path.join(root, "project"),
    ...opts,
  };
  const service = new OrbitService(config);
  await service.initialize();
  t.after(async () => {
    await service.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { service, config, root };
}
async function waitUntil(fn, timeout = 7000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > timeout)
      throw new Error("Durum zamanında gerçekleşmedi.");
    await new Promise((r) => setTimeout(r, 30));
  }
}
function newTask(s, agentId, title = "Deneme görevi") {
  return s.createTask({
    title,
    description: "Test",
    projectId: s.snapshot().projects[0].id,
    agentId,
  });
}

test("CRUD validation, SQLite persistence, and state transitions", async (t) => {
  const { service: s, config } = await fixture(t);
  const snap = s.snapshot();
  assert.equal(snap.projects.length, 1);
  assert.equal(snap.agents.length, 3);
  assert.throws(
    () => s.createProject({ name: "Invalid", path: "./relative" }),
    /Mutlak/,
  );
  assert.throws(() => s.createAgent({ name: "bad", engine: "shell" }), /Motor/);
  assert.throws(
    () => s.createAgent({ name: "bad", engine: "codex", model: "--bad-flag" }),
    /Model/,
  );
  assert.throws(() => s.saveSettings({ maxParallel: 99 }), /1 ile 4/);
  const a = s.createAgent({ name: "Ajan ' SQL", engine: "demo" });
  const task = newTask(s, a.id, "Görev ' ; DROP TABLE tasks;");
  assert.throws(
    () => s.updateTask({ id: task.id, status: "running" }),
    /Başlat/,
  );
  assert.throws(
    () => s.updateTask({ id: task.id, status: "done" }),
    /incelemedeki/,
  );
  s.saveSettings({ maxParallel: 1 });
  await s.close();
  const restarted = new OrbitService(config);
  await restarted.initialize();
  assert.equal(restarted.snapshot().settings.maxParallel, 1);
  assert.ok(restarted.snapshot().tasks.some((x) => x.title === task.title));
  assert.equal(restarted.snapshot().projects.length, 1);
  await restarted.close();
});

test("demo streams Unicode output and successful work requires review", async (t) => {
  const { service: s } = await fixture(t);
  const task = s.snapshot().tasks[0];
  const run = s.runTask({ id: task.id });
  assert.equal(run.status, "running");
  assert.throws(() => s.runTask({ id: task.id }), /zaten/);
  assert.throws(() => s.updateTask({ id: task.id, title: "edit" }), /durdurun/);
  await waitUntil(() => s.snapshot().runs[0].output.includes("simülasyonu"));
  assert.equal(s.snapshot().runs[0].status, "running");
  await waitUntil(() => s.snapshot().runs[0].status === "completed");
  const result = s.snapshot();
  assert.equal(result.tasks.find((x) => x.id === task.id).status, "review");
  assert.ok(result.runs[0].output.includes("dil modeli tarafından üretilmedi"));
  assert.equal(s.updateTask({ id: task.id, status: "done" }).status, "done");
});

test("same-agent exclusion queues work and cancellation releases a slot after close", async (t) => {
  const { service: s } = await fixture(t);
  s.saveSettings({ maxParallel: 2 });
  const agent = s.snapshot().agents[0];
  const a = newTask(s, agent.id, "Birinci");
  const b = newTask(s, agent.id, "İkinci");
  const r = s.runTask({ id: a.id });
  assert.ok(r.id);
  assert.equal(s.runTask({ id: b.id }).queued, true);
  assert.equal(
    s.snapshot().runs.filter((x) => x.status === "running").length,
    1,
  );
  await s.stopRun({ id: r.id });
  await waitUntil(
    () => s.snapshot().tasks.find((x) => x.id === b.id).status === "running",
  );
  assert.equal(
    s.snapshot().runs.find((x) => x.id === r.id).status,
    "cancelled",
  );
  const second = s.snapshot().runs.find((x) => x.taskId === b.id);
  await s.stopRun({ id: second.id });
});

test("parallel limit and queued cancellation are consistent", async (t) => {
  const { service: s } = await fixture(t);
  s.saveSettings({ maxParallel: 1 });
  const [a, b] = s.snapshot().agents;
  const one = newTask(s, a.id);
  const two = newTask(s, b.id);
  const run = s.runTask({ id: one.id });
  assert.equal(s.runTask({ id: two.id }).queued, true);
  s.updateTask({ id: two.id, status: "cancelled" });
  await s.stopRun({ id: run.id });
  assert.equal(
    s.snapshot().tasks.find((x) => x.id === two.id).status,
    "cancelled",
  );
  assert.equal(s.snapshot().runs.length, 1);
});

test("missing CLI is reported without spawning a process", async (t) => {
  const resolver = (id) =>
    id === "demo"
      ? resolveEngine(id)
      : { id, label: id, path: null, available: false };
  const { service: s } = await fixture(t, { engineResolver: resolver });
  const a = s.createAgent({ name: "Codex test", engine: "codex" });
  assert.equal(a.status, "offline");
  const task = newTask(s, a.id);
  assert.throws(() => s.runTask({ id: task.id }), /bulunamadı/);
  assert.equal(s.snapshot().runs.length, 0);
});

test("crash recovery marks interrupted runs and cancels stale queue", async (t) => {
  const { service: s, config } = await fixture(t);
  const task = s.snapshot().tasks[0];
  const runId = "interrupted-run";
  s.store.run(
    "INSERT INTO runs (id,taskId,agentId,status,startedAt,endedAt,exitCode,error,output) VALUES (?,?,?,?,?,?,?,?,?)",
    runId,
    task.id,
    task.agentId,
    "running",
    new Date().toISOString(),
    null,
    null,
    null,
    "partially streamed",
  );
  s.store.run(
    "UPDATE tasks SET status='running',runId=? WHERE id=?",
    runId,
    task.id,
  );
  const second = s.snapshot().tasks[1];
  s.store.run("UPDATE tasks SET status='queued' WHERE id=?", second.id);
  s.store.run("INSERT INTO queue(taskId) VALUES(?)", second.id);
  // Simulate a process crash: leave SQLite records, no live process exists in this test.
  s.store.close();
  s.store = null;
  const next = new OrbitService(config);
  await next.initialize();
  const snap = next.snapshot();
  assert.equal(snap.runs[0].status, "interrupted");
  assert.equal(snap.runs[0].output, "partially streamed");
  assert.equal(snap.tasks.find((x) => x.id === task.id).status, "failed");
  assert.equal(snap.tasks.find((x) => x.id === second.id).status, "cancelled");
  await next.close();
});

test("CLI specs use stdin and fixed argument arrays without bypass flags", () => {
  const task = { title: 'A " & $ task', description: "Untrusted command text" };
  for (const id of ["codex", "claude"]) {
    const spec = launchSpec(
      { id, command: "cli", prefix: [] },
      { model: "model" },
      task,
    );
    assert.equal(spec.command, "cli");
    assert.ok(spec.input.includes(task.title));
    assert.ok(!spec.args.includes(task.title));
    assert.ok(!spec.args.some((x) => /dangerously|yolo/.test(x)));
    assert.equal(spec.env.NODE_OPTIONS, undefined);
  }
});

test("failed process launch is recorded and does not occupy an agent", async (t) => {
  const { service: s } = await fixture(t, {
    spawnImpl: (_command, _args, options) =>
      spawn(
        path.join(os.tmpdir(), "orbitdesk-not-a-real-cli.exe"),
        [],
        options,
      ),
  });
  const task = s.snapshot().tasks[0];
  const run = s.runTask({ id: task.id });
  await waitUntil(
    () => s.snapshot().runs.find((r) => r.id === run.id).status === "failed",
  );
  assert.equal(s.active.size, 0);
  assert.equal(
    s.snapshot().tasks.find((x) => x.id === task.id).status,
    "failed",
  );
  assert.ok(s.snapshot().runs[0].error.includes("ENOENT"));
});

test("nonzero exit keeps stderr, while large output remains bounded", async (t) => {
  const { service: s } = await fixture(t, {
    spawnImpl: (_command, _args, options) =>
      spawn(
        process.execPath,
        [
          "-e",
          "process.stdin.resume();process.stdout.write('ş'.repeat(300000));process.stderr.write('intentional failure');process.exitCode=2",
        ],
        options,
      ),
  });
  const task = s.snapshot().tasks[0];
  const run = s.runTask({ id: task.id });
  await waitUntil(
    () => s.snapshot().runs.find((r) => r.id === run.id).status === "failed",
  );
  const result = s.snapshot().runs.find((r) => r.id === run.id);
  assert.equal(result.exitCode, 2);
  assert.ok(result.output.length <= 256 * 1024);
  assert.ok(result.output.includes("intentional failure"));
  assert.ok(!result.output.includes("\ufffd"));
});
