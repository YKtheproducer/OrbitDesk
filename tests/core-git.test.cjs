"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const exec = promisify(execFile);
const { managedPath, prepareTaskWorktree, verifyWorktree, taskDiff } = require("../core/git.cjs");

async function git(cwd, ...args) {
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_TERMINAL_PROMPT: "0" };
  return (await exec("git", args, { cwd, env, windowsHide: true, encoding: "utf8" })).stdout.trim();
}
async function fixture(t, { commit = true, init = true } = {}) {
  const tempRoot = await fs.promises.realpath(os.tmpdir());
  const root = await fs.promises.mkdtemp(path.join(tempRoot, "orbit-git-test-"));
  const realRoot = await fs.promises.realpath(root);
  t.after(async () => {
    const current = await fs.promises.realpath(root).catch(() => null);
    const rel = path.relative(tempRoot, realRoot);
    if (current !== realRoot || !rel || rel.startsWith("..") || path.isAbsolute(rel) || !path.basename(realRoot).startsWith("orbit-git-test-")) throw new Error("Unsafe temporary directory cleanup");
    await fs.promises.rm(realRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const projectPath = path.join(root, "project"), dataDir = path.join(root, "data");
  await fs.promises.mkdir(projectPath); await fs.promises.mkdir(dataDir);
  if (init) {
    await git(projectPath, "init");
    await git(projectPath, "config", "--local", "core.autocrlf", "false");
    if (commit) {
      await fs.promises.writeFile(path.join(projectPath, "tracked.txt"), "original\n");
      await git(projectPath, "add", "tracked.txt");
      await git(projectPath, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "initial");
    }
  }
  return { root, dataDir, project: { id: "project-1", path: projectPath }, task: { id: "task-1", worktreePath: null, branch: null } };
}
async function prepared(f) {
  const result = await prepareTaskWorktree(f);
  f.task.worktreePath = result.path; f.task.branch = result.branch;
  return result;
}

test("creates isolated worktree on clean source and safely reuses recorded branch", async t => {
  const f = await fixture(t);
  const result = await prepared(f);
  assert.equal(result.path, managedPath(f.dataDir, f.project.id, f.task.id).target);
  assert.equal(result.branch, "orbit/task-task-1");
  assert.equal(await fs.promises.readFile(path.join(result.path, "tracked.txt"), "utf8"), "original\n");
  assert.equal(await git(f.project.path, "status", "--porcelain"), "");
  assert.deepEqual(await prepareTaskWorktree(f), await verifyWorktree(f));
  await fs.promises.writeFile(path.join(result.path, "tracked.txt"), "changed in worktree\n");
  assert.equal(await fs.promises.readFile(path.join(f.project.path, "tracked.txt"), "utf8"), "original\n");
  assert.equal((await prepareTaskWorktree(f)).branch, result.branch);
});
test("rejects dirty source, non-Git source and repository without HEAD", async t => {
  const dirty = await fixture(t); await fs.promises.writeFile(path.join(dirty.project.path, "untracked.txt"), "x");
  await assert.rejects(prepareTaskWorktree(dirty), /commit|temizleyin/);
  const noGit = await fixture(t, { init: false }); await assert.rejects(prepareTaskWorktree(noGit));
  const noHead = await fixture(t, { commit: false }); await assert.rejects(prepareTaskWorktree(noHead));
});
test("rejects traversal, pre-existing path and mismatched registered path or branch", async t => {
  const f = await fixture(t);
  assert.throws(() => managedPath(f.dataDir, "..", "t"));
  assert.throws(() => managedPath(f.dataDir, "project", "../outside"));
  const target = managedPath(f.dataDir, f.project.id, f.task.id).target;
  await fs.promises.mkdir(target, { recursive: true });
  await assert.rejects(prepareTaskWorktree(f), /zaten var/);
  await fs.promises.rmdir(target);
  await prepared(f);
  await assert.rejects(verifyWorktree({ ...f, task: { ...f.task, branch: "other" } }), /dalı/);
  await assert.rejects(verifyWorktree({ ...f, task: { ...f.task, worktreePath: f.project.path } }), /yolla eşleşmiyor/);
});
test("diff displays tracked changes and safe untracked text and binary information", async t => {
  const f = await fixture(t); const result = await prepared(f);
  await fs.promises.writeFile(path.join(result.path, "tracked.txt"), "modified tracked\n");
  await fs.promises.writeFile(path.join(result.path, "new.txt"), "new text\n");
  await fs.promises.writeFile(path.join(result.path, "binary.bin"), Buffer.from([0, 1, 2]));
  const diff = await taskDiff(f);
  assert.match(diff.summary, /tracked\.txt/); assert.match(diff.patch, /\+modified tracked/);
  assert.match(diff.patch, /\+new text/); assert.match(diff.patch, /İkili dosya/);
  assert.equal(diff.branch, result.branch);
});
test("untracked symbolic links are described without reading their targets", async t => {
  const f = await fixture(t); const result = await prepared(f);
  const secret = path.join(f.root, "secret.txt"); await fs.promises.writeFile(secret, "PRIVATE_SECRET_CONTENT");
  try { await fs.promises.symlink(secret, path.join(result.path, "link.txt"), "file"); }
  catch (error) { if (["EPERM", "EACCES", "ENOSYS"].includes(error.code)) { t.skip(`Symlinks unavailable: ${error.code}`); return; } throw error; }
  const diff = await taskDiff(f);
  assert.match(diff.patch, /Sembolik bağlantı/); assert.doesNotMatch(diff.patch, /PRIVATE_SECRET_CONTENT/);
});


for (const linkedDirectory of ["worktrees root", "project directory"]) {
  test(`managed worktree rejects a directory link at the ${linkedDirectory}`, async t => {
    const f = await fixture(t);
    const { root, target } = managedPath(f.dataDir, f.project.id, f.task.id);
    const link = linkedDirectory === "worktrees root" ? root : path.dirname(target);
    const outside = path.join(f.root, "outside");
    await fs.promises.mkdir(path.dirname(link), { recursive: true });
    await fs.promises.mkdir(outside);
    try {
      await fs.promises.symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if (!["EPERM", "EACCES", "ENOSYS"].includes(error.code)) throw error;
      t.skip(`Directory links unavailable: ${error.code}`);
      return;
    }
    await assert.rejects(prepareTaskWorktree(f), /güvenli/);
    await assert.rejects(verifyWorktree({
      ...f,
      task: { ...f.task, worktreePath: target, branch: "orbit/task-task-1" },
    }), /güvenli/);
    assert.deepEqual(await fs.promises.readdir(outside), []);
  });
}
