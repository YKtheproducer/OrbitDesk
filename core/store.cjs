const { randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");

const agentColumnsV4 = `(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    engine TEXT NOT NULL CHECK (engine IN ('codex', 'claude', 'antigravity', 'deepseek', 'qwen', 'kimi', 'demo')),
    model TEXT NOT NULL,
    color TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    accessMode TEXT NOT NULL DEFAULT 'read-only' CHECK(accessMode IN ('read-only','workspace-write'))
  ) STRICT`;

const schema = `
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 3000;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    createdAt TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS agents ${agentColumnsV4};

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    projectId TEXT NOT NULL REFERENCES projects (id),
    agentId TEXT NOT NULL REFERENCES agents (id),
    status TEXT NOT NULL CHECK (status IN ('backlog', 'queued', 'running', 'review', 'done', 'failed', 'cancelled')),
    priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    runId TEXT REFERENCES runs (id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    taskId TEXT NOT NULL REFERENCES tasks (id),
    agentId TEXT NOT NULL REFERENCES agents (id),
    status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'cancelled', 'interrupted')),
    startedAt TEXT NOT NULL,
    endedAt TEXT,
    exitCode INTEGER,
    error TEXT,
    output TEXT NOT NULL DEFAULT ''
  ) STRICT;

  CREATE UNIQUE INDEX IF NOT EXISTS one_active_run_per_agent ON runs (agentId) WHERE status = 'running';

  CREATE TABLE IF NOT EXISTS queue (
    position INTEGER PRIMARY KEY AUTOINCREMENT,
    taskId TEXT NOT NULL UNIQUE REFERENCES tasks (id)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS activity (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    createdAt TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    maxParallel INTEGER NOT NULL CHECK (maxParallel BETWEEN 1 AND 4),
    workspacePath TEXT NOT NULL,
    autoRun INTEGER NOT NULL CHECK (autoRun IN (0, 1))
  ) STRICT;
`;

class OrbitStore {
  constructor(filePath) {
    const existing =
      filePath !== ":memory:" &&
      fs.existsSync(filePath) &&
      fs.statSync(filePath).size > 0;
    this.db = new DatabaseSync(filePath);
    this.backupPaths = [];
    const backupBefore = (version) => {
      const base = `${filePath}.before-v${version}.bak`;
      const target = fs.existsSync(base) ? `${filePath}.before-v${version}-${Date.now()}-${randomUUID().slice(0,8)}.bak` : base;
      this.db.prepare("VACUUM INTO ?").run(target);
      this.backupPaths.push(target);
    };
    try {
      if (this.db.prepare("PRAGMA user_version").get().user_version > 4)
        throw new Error("Bu veri tabanı daha yeni bir OrbitDesk sürümüne ait.");
      this.db.exec(schema);
      const columns = new Set(
        this.db
          .prepare("PRAGMA table_info(tasks)")
          .all()
          .map((c) => c.name),
      );
      if (
        existing &&
        (!columns.has("worktreePath") || !columns.has("branch"))
      ) backupBefore(2);
      const agentColumns = new Set(
        this.db
          .prepare("PRAGMA table_info(agents)")
          .all()
          .map((c) => c.name),
      );
      const agentSchema = this.db
        .prepare(
          "SELECT sql FROM sqlite_master WHERE type='table' AND name='agents'",
        )
        .get().sql;
      const runColumns = new Set(
        this.db
          .prepare("PRAGMA table_info(runs)")
          .all()
          .map((c) => c.name),
      );
      const rebuildAgents = !agentSchema.includes("'qwen'") || !agentSchema.includes("'kimi'");
      if (
        existing &&
        (!agentColumns.has("accessMode") ||
          !runColumns.has("outcome") ||
          !agentSchema.includes("antigravity"))
      ) backupBefore(3);
      if (existing && rebuildAgents) backupBefore(4);
      this.db.exec("PRAGMA foreign_keys=OFF");
      this.db.exec("BEGIN IMMEDIATE");
      try {
        if (!columns.has("worktreePath"))
          this.db.exec("ALTER TABLE tasks ADD COLUMN worktreePath TEXT");
        if (!columns.has("branch"))
          this.db.exec("ALTER TABLE tasks ADD COLUMN branch TEXT");
        if (rebuildAgents) {
          this.db.exec(`CREATE TABLE agents_v4 ${agentColumnsV4}`);
          this.db.exec(
            `INSERT INTO agents_v4(id,name,engine,model,color,createdAt,accessMode) SELECT id,name,engine,model,color,createdAt,${agentColumns.has("accessMode") ? "accessMode" : "'read-only'"} FROM agents`,
          );
          this.db.exec(
            "DROP TABLE agents; ALTER TABLE agents_v4 RENAME TO agents",
          );
        } else if (!agentColumns.has("accessMode"))
          this.db.exec(
            "ALTER TABLE agents ADD COLUMN accessMode TEXT NOT NULL DEFAULT 'read-only'",
          );
        if (!runColumns.has("resultText"))
          this.db.exec("ALTER TABLE runs ADD COLUMN resultText TEXT");
        if (!runColumns.has("outcome"))
          this.db.exec("ALTER TABLE runs ADD COLUMN outcome TEXT");
        if (this.db.prepare("PRAGMA foreign_key_check").all().length)
          throw new Error("Veri geçişinde ilişki kontrolü başarısız oldu.");
        this.db.exec("PRAGMA user_version=4");
        this.db.exec("COMMIT");
        this.db.exec("PRAGMA foreign_keys=ON");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  get(sql, ...params) {
    const row = this.db.prepare(sql).get(...params);
    return row && { ...row };
  }

  all(sql, ...params) {
    return this.db
      .prepare(sql)
      .all(...params)
      .map((row) => ({ ...row }));
  }

  run(sql, ...params) {
    return this.db.prepare(sql).run(...params);
  }

  transaction(work) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  activity(type, message, time = new Date().toISOString()) {
    this.run(
      "INSERT INTO activity (id, type, message, createdAt) VALUES (?, ?, ?, ?)",
      randomUUID(),
      type,
      message,
      time,
    );
  }

  settings() {
    const row = this.get(
      "SELECT maxParallel, workspacePath, autoRun FROM settings WHERE id = 1",
    );
    return { ...row, autoRun: Boolean(row.autoRun) };
  }

  close() {
    this.db.close();
  }
}

module.exports = { OrbitStore };
