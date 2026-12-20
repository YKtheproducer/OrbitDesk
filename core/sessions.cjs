"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");
const { ENGINE_IDS, interactiveSpec } = require("./engines.cjs");

const LIMIT = 256 * 1024;
const now = () => new Date().toISOString();
function id(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 200 ||
    value.includes("\0")
  )
    throw new Error("Geçersiz kimlik.");
  return value;
}
function dimensions(cols, rows) {
  if (
    !Number.isInteger(cols) ||
    cols < 20 ||
    cols > 300 ||
    !Number.isInteger(rows) ||
    rows < 5 ||
    rows > 120
  )
    throw new Error("Terminal boyutu geçersiz.");
}
function tail(text) {
  const b = Buffer.from(text, "utf8");
  if (b.length <= LIMIT) return text;
  let start = b.length - LIMIT;
  while (start < b.length && (b[start] & 0xc0) === 0x80) start++;
  return b.subarray(start).toString("utf8");
}
function folder(input) {
  if (
    typeof input !== "string" ||
    input.length > 4096 ||
    !path.isAbsolute(input)
  )
    throw new Error("Geçersiz çalışma klasörü.");
  try {
    const result = fs.realpathSync(input);
    if (!fs.statSync(result).isDirectory()) throw new Error();
    return result;
  } catch {
    throw new Error("Çalışma klasörü bulunamadı veya erişilemiyor.");
  }
}
class SessionManager extends EventEmitter {
  constructor({
    store,
    resolveAgent,
    resolveProject,
    resolveTask,
    engineResolver,
    ptyProvider,
    isAgentBusy = () => false,
    maxParallel = 1,
    activeRunCount = 0,
  }) {
    super();
    Object.assign(this, {
      store,
      resolveAgent,
      resolveProject,
      resolveTask,
      engineResolver,
      ptyProvider,
      isAgentBusy,
      maxParallel,
      activeRunCount,
    });
    this.active = new Map();
    this.stopping = false;
  }
  availability() {
    try {
      const provider = this.ptyProvider || require("node-pty");
      if (!provider || typeof provider.spawn !== "function")
        throw new Error("PTY sağlayıcısı geçersiz.");
      return { available: true, reason: null };
    } catch (error) {
      return {
        available: false,
        reason: `Terminal bileşeni kullanılamıyor: ${error.message}`,
      };
    }
  }
  initialize() {
    this.store.run(`CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, agentId TEXT NOT NULL, projectId TEXT NOT NULL, taskId TEXT,
      title TEXT NOT NULL, engine TEXT NOT NULL, cwd TEXT NOT NULL, status TEXT NOT NULL,
      startedAt TEXT NOT NULL, endedAt TEXT, exitCode INTEGER, output TEXT NOT NULL,
      cols INTEGER NOT NULL, rows INTEGER NOT NULL, error TEXT, outputOffset INTEGER NOT NULL DEFAULT 0
    ) STRICT`);
    if (
      !this.store
        .all("PRAGMA table_info(sessions)")
        .some((column) => column.name === "outputOffset")
    ) {
      this.store.transaction(() => {
        this.store.run(
          "ALTER TABLE sessions ADD COLUMN outputOffset INTEGER NOT NULL DEFAULT 0",
        );
        for (const row of this.store.all("SELECT id, output FROM sessions")) {
          this.store.run(
            "UPDATE sessions SET outputOffset=? WHERE id=?",
            row.output.length,
            row.id,
          );
        }
      });
    }
    this.store.run(
      "UPDATE sessions SET status='interrupted', endedAt=?, error=? WHERE status='running'",
      now(),
      "Uygulama kapanmadan önce terminal tamamlanmadı.",
    );
    return this;
  }
  get activeCount() {
    return this.active.size;
  }
  hasActiveAgent(agentId) {
    return Array.from(this.active.values()).some((a) => a.agentId === agentId);
  }
  hasActiveTask(taskId) {
    return Array.from(this.active.values()).some((a) => a.taskId === taskId);
  }
  snapshot() {
    return this.store
      .all(
        "SELECT * FROM sessions ORDER BY CASE WHEN status='running' THEN 0 ELSE 1 END, startedAt DESC, rowid DESC LIMIT 100",
      )
      .map((row) => {
        const active = this.active.get(row.id);
        return active
          ? { ...row, output: active.output, outputOffset: active.outputOffset }
          : row;
      });
  }
  createSession(value) {
    if (
      this.stopping ||
      !value ||
      typeof value !== "object" ||
      Array.isArray(value)
    )
      throw new Error("Geçersiz oturum isteği.");
    const agentId = id(value.agentId),
      projectId = id(value.projectId);
    const taskId = value.taskId == null ? null : id(value.taskId);
    const cols = value.cols === undefined ? 80 : value.cols,
      rows = value.rows === undefined ? 24 : value.rows;
    dimensions(cols, rows);
    const readiness = this.availability();
    if (!readiness.available) throw new Error(readiness.reason);
    if (this.hasActiveAgent(agentId) || this.isAgentBusy(agentId))
      throw new Error("Ajan zaten çalışıyor.");
    const maximum =
      typeof this.maxParallel === "function"
        ? this.maxParallel()
        : this.maxParallel;
    const runs =
      typeof this.activeRunCount === "function"
        ? this.activeRunCount()
        : this.activeRunCount;
    if (this.activeCount + runs >= maximum)
      throw new Error("Paralel çalışma sınırına ulaşıldı.");
    const agent = this.resolveAgent(agentId),
      project = this.resolveProject(projectId);
    if (!agent || !project) throw new Error("Ajan veya proje bulunamadı.");
    const task = taskId ? this.resolveTask(taskId) : null;
    if (
      taskId &&
      (!task || task.projectId !== projectId || task.agentId !== agentId)
    )
      throw new Error("Görev seçilen proje ve ajana ait değil.");
    if (
      ![...ENGINE_IDS, "claude"].includes(
        agent.engine,
      )
    )
      throw new Error("Geçersiz motor.");
    if (
      agent.model &&
      (typeof agent.model !== "string" ||
        agent.model.length > 100 ||
        !/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(agent.model))
    )
      throw new Error("Geçersiz model.");
    const engine = this.engineResolver(agent.engine);
    if (!engine?.available || typeof engine.command !== "string")
      throw new Error(`${agent.engine} motoru bulunamadı.`);
    const cwd = folder(task?.worktreePath || project.path);
    const { command, args, env, cwd: launchCwd } = interactiveSpec(engine, agent, cwd);
    const session = {
      id: randomUUID(),
      agentId,
      projectId,
      taskId,
      title: task
        ? `${agent.name} · ${task.title}`
        : `${agent.name} · Terminal`,
      engine: agent.engine,
      cwd,
      status: "running",
      startedAt: now(),
      endedAt: null,
      exitCode: null,
      output: "",
      cols,
      rows,
      error: null,
      outputOffset: 0,
    };
    this.store.run(
      "INSERT INTO sessions (id,agentId,projectId,taskId,title,engine,cwd,status,startedAt,endedAt,exitCode,output,cols,rows,error,outputOffset) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ...Object.values(session),
    );
    const active = {
      id: session.id,
      agentId,
      taskId,
      output: "",
      outputOffset: 0,
      finished: false,
      timer: null,
      child: null,
    };
    active.closed = new Promise((resolve) => {
      active.resolveClosed = resolve;
    });
    this.active.set(session.id, active);
    try {
      const provider = this.ptyProvider || require("node-pty");
      active.child = provider.spawn(command, args, {
        name: "xterm-256color",
        cols,
        rows,
        cwd: launchCwd || cwd,
        env,
      });
      active.child.onData((data) => {
        if (active.finished || typeof data !== "string") return;
        const offset = active.outputOffset;
        active.outputOffset += data.length;
        active.output = tail(active.output + data);
        this.emit("data", { id: active.id, data, offset });
        if (!active.timer)
          active.timer = setTimeout(() => {
            active.timer = null;
            this.flush(active);
          }, 100);
      });
      active.child.onExit(({ exitCode }) =>
        this.finish(active, Number.isInteger(exitCode) ? exitCode : null),
      );
    } catch (error) {
      this.finish(active, null, error.message);
      throw new Error(`Terminal başlatılamadı: ${error.message}`);
    }
    this.emit("change");
    return session;
  }
  flush(active) {
    if (active.finished) return;
    this.store.run(
      "UPDATE sessions SET output=?,outputOffset=? WHERE id=?",
      active.output,
      active.outputOffset,
      active.id,
    );
    this.emit("change");
  }
  finish(active, code, error = null) {
    if (active.finished) return;
    active.finished = true;
    clearTimeout(active.timer);
    const status =
      error || (code !== null && code !== 0 && !active.closing)
        ? "failed"
        : "exited";
    const message =
      error || (status === "failed" ? `Süreç ${code} koduyla kapandı.` : null);
    this.store.run(
      "UPDATE sessions SET status=?,endedAt=?,exitCode=?,error=?,output=?,outputOffset=? WHERE id=?",
      status,
      now(),
      code,
      message,
      active.output,
      active.outputOffset,
      active.id,
    );
    this.active.delete(active.id);
    active.resolveClosed();
    this.emit("change");
  }
  writeSession(value) {
    const active = this.active.get(id(value?.id));
    if (!active || active.closing) throw new Error("Terminal çalışmıyor.");
    if (typeof value.data !== "string" || Buffer.byteLength(value.data) > 65536)
      throw new Error("Terminal girdisi geçersiz veya çok uzun.");
    active.child.write(value.data);
    return { ok: true };
  }
  resizeSession(value) {
    const active = this.active.get(id(value?.id));
    if (!active || active.closing) throw new Error("Terminal çalışmıyor.");
    dimensions(value.cols, value.rows);
    active.child.resize(value.cols, value.rows);
    this.store.run(
      "UPDATE sessions SET cols=?,rows=? WHERE id=?",
      value.cols,
      value.rows,
      active.id,
    );
    this.emit("change");
    return { ok: true };
  }
  async closeSession(value) {
    const sessionId = id(value?.id),
      active = this.active.get(sessionId);
    if (!active) {
      if (!this.store.get("SELECT id FROM sessions WHERE id=?", sessionId))
        throw new Error("Terminal bulunamadı.");
      return { ok: true };
    }
    if (!active.closing) {
      active.closing = true;
      try {
        active.child.kill();
      } catch (error) {
        active.closing = false;
        throw error;
      }
    }
    let timeout;
    try {
      await Promise.race([
        active.closed,
        new Promise((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error("Terminal henüz kapanmadı.")),
            8000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
    return { ok: true };
  }
  async close() {
    this.stopping = true;
    await Promise.all(
      Array.from(this.active.keys(), (sessionId) =>
        this.closeSession({ id: sessionId }),
      ),
    );
  }
}
module.exports = { SessionManager };
