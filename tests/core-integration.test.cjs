"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { OrbitService } = require("../core/service.cjs");

async function setup(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "orbit-integration-"));
  const terminals = [];
  const launches = [];
  const ptyProvider = {
    spawn() {
      const events = new EventEmitter();
      const pty = {
        onData: (cb) => events.on("data", cb),
        onExit: (cb) => events.on("exit", cb),
        write: () => {},
        resize: () => {},
        kill: () => events.emit("exit", { exitCode: 0 }),
      };
      terminals.push({ pty, events });
      return pty;
    },
  };
  const spawnImpl = (_command, _args, options) => {
    launches.push(options);
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.stdin.on("finish", () =>
      setImmediate(() => {
        child.stdout.write("finished");
        child.emit("close", 0);
      }),
    );
    return child;
  };
  const config = {
    dataDir: path.join(root, "data"),
    workspacePath: path.join(root, "project"),
    ptyProvider,
    spawnImpl,
  };
  const s = new OrbitService(config);
  await s.initialize();
  t.after(async () => {
    await s.close();
    const resolved = fs.realpathSync(root),
      rel = path.relative(parent, resolved);
    assert.ok(
      rel &&
        !rel.startsWith("..") &&
        !path.isAbsolute(rel) &&
        path.basename(resolved).startsWith("orbit-integration-"),
    );
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return { s, config, root, terminals, launches };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(fn) { const end = Date.now() + 3000; while (!fn()) { if (Date.now() > end) throw new Error("İşlem tamamlanmadı."); await tick(); } }

test("interactive sessions and background jobs share agent and capacity locks", async (t) => {
  const { s, launches } = await setup(t);
  s.saveSettings({ maxParallel: 1 });
  const {
    projects: [project],
    agents: [agent],
    tasks,
  } = s.snapshot();
  const task = tasks.find((x) => x.agentId === agent.id);
  const session = s.createSession({ agentId: agent.id, projectId: project.id });
  assert.equal(
    s.snapshot().agents.find((a) => a.id === agent.id).status,
    "running",
  );
  assert.throws(
    () => s.updateAgent({ id: agent.id, name: "Changed" }),
    /aktif/,
  );
  assert.equal(s.runTask({ id: task.id }).queued, true);
  assert.equal(launches.length, 0);
  await s.closeSession({ id: session.id });
  await until(() => s.getTask(task.id).status === "review");
  assert.equal(launches.length, 1);
  assert.equal(
    s.snapshot().tasks.find((x) => x.id === task.id).status,
    "review",
  );
});

test("terminal work needs explicit review and task edits cannot race an open session", async (t) => {
  const { s } = await setup(t);
  const task = s.snapshot().tasks[0];
  const session = s.createSession({
    agentId: task.agentId,
    projectId: task.projectId,
    taskId: task.id,
  });
  assert.throws(
    () => s.updateTask({ id: task.id, title: "Changed" }),
    /durdurun/,
  );
  assert.throws(() => s.runTask({ id: task.id }), /terminal/);
  await s.closeSession({ id: session.id });
  assert.equal(s.getTask(task.id).status, "backlog");
  assert.equal(
    s.updateTask({ id: task.id, status: "review" }).status,
    "review",
  );
  assert.equal(s.updateTask({ id: task.id, status: "done" }).status, "done");
});

test("service persists isolated worktrees and launches jobs in the isolated directory", async (t) => {
  const { s, root, launches } = await setup(t);
  const dir = path.join(root, "git-project");
  fs.mkdirSync(dir);
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  git("init");
  fs.writeFileSync(path.join(dir, "a.txt"), "base\n");
  git("add", "a.txt");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "initial",
  );
  const project = s.createProject({ name: "Git", path: dir }),
    agent = s.snapshot().agents[0];
  const task = s.createTask({
    title: "Isolated work",
    projectId: project.id,
    agentId: agent.id,
  });
  const [one, two] = await Promise.all([
    s.prepareWorktree({ taskId: task.id }),
    s.prepareWorktree({ taskId: task.id }),
  ]);
  assert.equal(one.worktreePath, two.worktreePath);
  assert.notEqual(one.worktreePath, dir);
  s.runTask({ id: task.id });
  await tick();
  assert.equal(launches[0].cwd, one.worktreePath);
  fs.writeFileSync(path.join(one.worktreePath, "new.txt"), "new content");
  assert.match((await s.getTaskDiff({ taskId: task.id })).patch, /new content/);
  assert.equal(fs.existsSync(path.join(dir, "new.txt")), false);
});

test("legacy task migration retains data and makes a consistent pre-upgrade backup", async (t) => {
  const { s, config } = await setup(t);
  const task = s.snapshot().tasks[0];
  await s.close();
  const file = path.join(config.dataDir, "orbitdesk.db");
  const old = new DatabaseSync(file);
  old.exec(
    "ALTER TABLE tasks DROP COLUMN worktreePath; ALTER TABLE tasks DROP COLUMN branch; PRAGMA user_version=0",
  );
  old.close();
  const migrated = new OrbitService(config);
  await migrated.initialize();
  try {
    assert.equal(migrated.getTask(task.id).title, task.title);
    assert.equal(migrated.getTask(task.id).worktreePath, null);
    assert.ok(fs.existsSync(file + ".before-v2.bak"));
    const backup = new DatabaseSync(file + ".before-v2.bak", {
      readOnly: true,
    });
    assert.ok(
      !backup
        .prepare("PRAGMA table_info(tasks)")
        .all()
        .some((c) => c.name === "worktreePath"),
    );
    backup.close();
  } finally {
    await migrated.close();
  }
});
