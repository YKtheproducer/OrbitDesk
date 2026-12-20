"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createHash } = require("node:crypto");
const exec = promisify(execFile);
const LIMIT = 384 * 1024;

async function git(cwd, args) {
  try {
    const result = await exec(
      "git",
      process.platform === "win32"
        ? ["-c", "core.longpaths=true", ...args]
        : args,
      {
        cwd,
        shell: false,
        windowsHide: true,
        encoding: "utf8",
        timeout: 20000,
        maxBuffer: LIMIT,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      },
    );
    return result.stdout.trimEnd();
  } catch (error) {
    if (error.code === "ENOENT")
      throw new Error("Git bulunamadı. Git kurup uygulamayı yeniden açın.");
    if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
      throw new Error(
        "Git çıktısı gösterim sınırını aşıyor. Ayrıntıları proje klasöründe inceleyin.",
      );
    throw new Error(
      (error.stderr || error.message || "Git işlemi başarısız.")
        .trim()
        .slice(0, 1600),
    );
  }
}
function identifier(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(value))
    throw new Error("Geçersiz çalışma alanı kimliği.");
  return value;
}
function inside(root, child) {
  const rel = path.relative(root, child);
  return (
    rel !== "" &&
    !rel.startsWith(`..${path.sep}`) &&
    rel !== ".." &&
    !path.isAbsolute(rel)
  );
}
function managedPath(dataDir, projectId, taskId) {
  const root = path.resolve(dataDir, "worktrees");
  const short = (id) =>
    createHash("sha256").update(identifier(id)).digest("hex").slice(0, 16);
  const target = path.resolve(root, short(projectId), short(taskId));
  if (!inside(root, target))
    throw new Error("Çalışma alanı yönetilen klasörün dışında.");
  return { root, target };
}
async function sourceRoot(projectPath) {
  const real = await fs.promises.realpath(projectPath);
  const top = await git(real, ["rev-parse", "--show-toplevel"]);
  if ((await fs.promises.realpath(top)) !== real)
    throw new Error("Proje olarak Git deposunun kök klasörünü seçin.");
  await git(real, ["rev-parse", "--verify", "HEAD"]);
  return real;
}
async function managedDirectory(parent, name, create = false) {
  const directory = path.join(parent, name);
  if (create) {
    try {
      await fs.promises.mkdir(directory);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  const entry = await fs.promises.lstat(directory);
  if (
    !entry.isDirectory() ||
    entry.isSymbolicLink() ||
    path.relative(directory, await fs.promises.realpath(directory)) !== ""
  )
    throw new Error("Çalışma alanı klasörü güvenli yönetilen yol değil.");
  return directory;
}
async function managedParent(dataDir, root, target, create = false) {
  if (create) await fs.promises.mkdir(dataDir, { recursive: true });
  const data = await fs.promises.realpath(dataDir);
  const worktrees = await managedDirectory(data, path.basename(root), create);
  return managedDirectory(worktrees, path.basename(path.dirname(target)), create);
}
async function verifyWorktree({ dataDir, project, task }) {
  const { root: managedRoot, target } = managedPath(dataDir, project.id, task.id);
  if (!task.worktreePath || path.resolve(task.worktreePath) !== target)
    throw new Error(
      "Görevin kayıtlı çalışma alanı yönetilen yolla eşleşmiyor.",
    );
  const root = await sourceRoot(project.path);
  const parent = await managedParent(dataDir, managedRoot, target);
  const real = await managedDirectory(parent, path.basename(target));
  const common = await git(real, ["rev-parse", "--git-common-dir"]);
  const sourceCommon = await git(root, ["rev-parse", "--git-common-dir"]);
  if (
    (await fs.promises.realpath(path.resolve(real, common))) !==
    (await fs.promises.realpath(path.resolve(root, sourceCommon)))
  )
    throw new Error("Çalışma alanı farklı bir Git deposuna ait.");
  const branch = await git(real, ["branch", "--show-current"]);
  if (branch !== task.branch)
    throw new Error("Çalışma alanının dalı görev kaydıyla eşleşmiyor.");
  return { path: real, branch };
}
async function prepareTaskWorktree({ dataDir, project, task }) {
  if (task.worktreePath) return verifyWorktree({ dataDir, project, task });
  const root = await sourceRoot(project.path);
  if (await git(root, ["status", "--porcelain"]))
    throw new Error(
      "Ayrı çalışma alanı hazırlamadan önce kaynak projedeki değişiklikleri commit edin veya temizleyin.",
    );
  const { root: managedRoot, target } = managedPath(
    dataDir,
    project.id,
    task.id,
  );
  const parent = await managedParent(dataDir, managedRoot, target, true);
  const checkout = path.join(parent, path.basename(target));
  try {
    await fs.promises.lstat(checkout);
    throw new Error(
      "Bu görevin çalışma klasörü zaten var; mevcut dosyalar korunarak işlem durduruldu.",
    );
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const branch = `orbit/task-${identifier(task.id)}`;
  await git(root, ["worktree", "add", "-b", branch, "--", checkout, "HEAD"]);
  return { path: target, branch };
}
async function taskDiff(options) {
  const worktree = await verifyWorktree(options);
  const status = await git(worktree.path, ["status", "--short"]);
  const stat = await git(worktree.path, ["diff", "--stat", "HEAD", "--"]);
  let patch = await git(worktree.path, [
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "HEAD",
    "--",
  ]);
  const untracked = (
    await git(worktree.path, [
      "ls-files",
      "--others",
      "--exclude-standard",
      "-z",
    ])
  )
    .split("\0")
    .filter(Boolean);
  for (const name of untracked.slice(0, 25)) {
    const file = path.resolve(worktree.path, name);
    if (!inside(worktree.path, file))
      throw new Error("Git dosya yolu çalışma alanının dışında.");
    const info = await fs.promises.lstat(file);
    const quoted = JSON.stringify(name);
    patch += `\n\ndiff --git a/${quoted} b/${quoted}\nnew file\n`;
    if (info.isSymbolicLink()) {
      patch += "[Sembolik bağlantının içeriği okunmadı.]\n";
      continue;
    }
    if (!info.isFile() || info.size > 32768) {
      patch +=
        "[Dosya büyük veya normal metin dosyası değil; klasörde inceleyin.]\n";
      continue;
    }
    const content = await fs.promises.readFile(file);
    patch += content.includes(0)
      ? "[İkili dosya]\n"
      : content
          .toString("utf8")
          .split("\n")
          .map((line) => `+${line}`)
          .join("\n");
    if (patch.length > LIMIT) {
      patch =
        patch.slice(0, LIMIT) +
        "\n[Gösterim sınırı; kalan dosyaları klasörde inceleyin.]";
      break;
    }
  }
  if (untracked.length > 25)
    patch += `\n[${untracked.length - 25} ek yeni dosya var; klasörde inceleyin.]`;
  return {
    ...worktree,
    summary: [status || "Değişiklik yok.", stat].filter(Boolean).join("\n\n"),
    patch: patch || "Henüz bir dosya değişikliği yok.",
  };
}
module.exports = { prepareTaskWorktree, taskDiff, verifyWorktree, managedPath };
