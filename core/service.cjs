"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");
const { StringDecoder } = require("node:string_decoder");
const { spawn } = require("node:child_process");
const { OrbitStore } = require("./store.cjs");
const { ENGINE_IDS, resolveEngine, launchSpec, refreshInstalledApps, validateAccess } = require("./engines.cjs");
const { checkEngineHealth } = require("./health.cjs");
const { analyzeProviderOutput, redact } = require("./provider-output.cjs");
const { SessionManager } = require("./sessions.cjs");
const { prepareTaskWorktree, taskDiff, managedPath } = require("./git.cjs");

const STATES = [
  "backlog",
  "queued",
  "running",
  "review",
  "done",
  "failed",
  "cancelled",
];
const PRIORITIES = ["low", "medium", "high"];
const CODEX_CREW = [
  { name: "Terra", color: "#81cbd3" },
  { name: "Luna", color: "#a99bde" },
];
const OUTPUT_LIMIT = 256 * 1024;
const now = () => new Date().toISOString();
function record(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Geçersiz işlem verisi.");
  return value;
}
function string(value, name, max = 200, optional = false) {
  if (optional && (value == null || value === "")) return "";
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.includes("\0") ||
    value.length > max
  )
    throw new Error(`${name} geçerli olmalı (en fazla ${max} karakter).`);
  return value.trim();
}
function enumValue(value, values, name) {
  if (!values.includes(value)) throw new Error(`${name} geçersiz.`);
  return value;
}
function directory(value) {
  const input = string(value, "Klasör yolu", 4096);
  if (!path.isAbsolute(input))
    throw new Error("Mutlak bir proje klasörü seçin.");
  let result;
  try {
    result = fs.realpathSync(input);
    if (!fs.statSync(result).isDirectory()) throw new Error();
  } catch {
    throw new Error("Proje klasörü bulunamadı veya erişilemiyor.");
  }
  return result;
}

function codexCrewMissing(agents) {
  const names = new Set(
    agents
      .filter((agent) => agent.engine === "codex")
      .map((agent) => agent.name.toLowerCase()),
  );
  return CODEX_CREW.filter(({ name }) => !names.has(name.toLowerCase()));
}

class OrbitService extends EventEmitter {
  constructor({
    dataDir,
    workspacePath,
    appVersion = "0.3.0-rc.1",
    spawnImpl = spawn,
    engineResolver = resolveEngine,
    ptyProvider,
  }) {
    super();
    this.dataDir = dataDir;
    this.workspacePath = workspacePath;
    this.appVersion = appVersion;
    this.spawn = spawnImpl;
    this.resolveEngine = (id) => engineResolver(id, { dataDir: this.dataDir });
    this.ptyProvider = ptyProvider;
    this.active = new Map();
    this.stopping = false;
    this.pumping = false;
    this.preparingTasks = new Map();
    this.engineHealth = new Map();
    this.healthPending = null;
    this.kimiCwd = null;
  }
  engineForLaunch(engine) {
    if (engine.id !== "kimi" || !engine.available) return engine;
    if (!this.kimiCwd) {
      // Kimi reads MCP and Git configuration from its primary work directory.
      // The real project is admitted separately using the provider's --add-dir.
      const temp = fs.realpathSync(os.tmpdir());
      for (let folder = temp; ; folder = path.dirname(folder)) {
        if (fs.existsSync(path.join(folder, ".git")))
          throw new Error("Kimi Code için Git dışında bir geçici dizin gerekir.");
        if (folder === path.dirname(folder)) break;
      }
      this.kimiCwd = fs.mkdtempSync(path.join(temp, "orbitdesk-kimi-"));
    }
    return { ...engine, kimiCwd: this.kimiCwd };
  }
  async initialize() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.workspacePath, { recursive: true });
    this.store = new OrbitStore(path.join(this.dataDir, "orbitdesk.db"));
    this.store.transaction(() => {
      this.store.run(
        "INSERT OR IGNORE INTO settings VALUES (1, 2, ?, 0)",
        directory(this.workspacePath),
      );
      const interrupted = this.store.all(
        "SELECT id FROM runs WHERE status='running'",
      );
      this.store.run(
        "UPDATE runs SET status='interrupted', endedAt=?, error='Uygulama kapanmadan önce oturum tamamlanmadı.' WHERE status='running'",
        now(),
      );
      this.store.run(
        "UPDATE tasks SET status='failed',updatedAt=? WHERE status='running'",
        now(),
      );
      this.store.run(
        "UPDATE tasks SET status='cancelled',updatedAt=? WHERE status='queued'",
        now(),
      );
      this.store.run("DELETE FROM queue");
      if (interrupted.length)
        this.store.activity(
          "recovery",
          `${interrupted.length} yarım oturum kesildi olarak işaretlendi.`,
        );
    });
    if (!this.store.get("SELECT id FROM projects LIMIT 1")) {
      const project = this.createProject({
        name: "İlk çalışma alanım · Demo",
        path: this.workspacePath,
      });
      const atlas = this.createAgent({
        name: "Atlas",
        engine: "demo",
        color: "#81cbd3",
      });
      const nova = this.createAgent({
        name: "Nova",
        engine: "demo",
        color: "#e3ba74",
      });
      this.createAgent({ name: "Mira", engine: "demo", color: "#a99bde" });
      this.createTask({
        title: "İlk görevini çalıştır",
        description:
          "Demo motoruyla süreç başlatma, canlı çıktı ve inceleme akışını dene.",
        projectId: project.id,
        agentId: atlas.id,
        priority: "high",
      });
      this.createTask({
        title: "Çalışma alanına göz at",
        description:
          "Demo motoru seçili klasördeki dosya ve klasör sayılarını gösterir; dosyaları değiştirmez.",
        projectId: project.id,
        agentId: nova.id,
        priority: "medium",
      });
      this.store.activity(
        "welcome",
        "Çalışma alanı hazır. Demo ajanları simülasyondur; gerçek işler için Codex veya Claude ajanı ekleyin.",
      );
    }
    this.sessions = new SessionManager({
      store: this.store,
      resolveAgent: (id) => this.getAgent(id),
      resolveProject: (id) => this.getProject(id),
      resolveTask: (id) => {
        const task = this.getTask(id);
        this.workingDirectory(task, this.getProject(task.projectId));
        return task;
      },
      engineResolver: (id) => this.engineForLaunch(this.resolveEngine(id)),
      ptyProvider: this.ptyProvider,
      isAgentBusy: (id) => this.runBusy(id),
      maxParallel: () => this.store.settings().maxParallel,
      activeRunCount: () => this.active.size,
    });
    this.sessions.initialize();
    this.sessions.on("change", () => {
      this.change();
      this.pump();
    });
    this.sessions.on("data", (event) => this.emit("terminal-data", event));
    return this;
  }
  assertOpen() {
    if (!this.store || this.stopping) throw new Error("Çalışma alanı kapalı.");
  }
  change() {
    this.emit("change");
  }
  runBusy(agentId) {
    return Array.from(this.active.values()).some((a) => a.agentId === agentId);
  }
  agentBusy(agentId) {
    return (
      this.runBusy(agentId) || Boolean(this.sessions?.hasActiveAgent(agentId))
    );
  }
  activeCount() {
    return this.active.size + (this.sessions?.activeCount || 0);
  }
  taskSessionBusy(taskId) {
    return Boolean(this.sessions?.hasActiveTask(taskId));
  }
  workingDirectory(task, project) {
    if (!task.worktreePath) return directory(project.path);
    const { root, target } = managedPath(this.dataDir, project.id, task.id);
    if (path.resolve(task.worktreePath) !== target)
      throw new Error("Görevin çalışma klasörü yönetilen yolla eşleşmiyor.");
    const real = directory(task.worktreePath),
      base = directory(root);
    const relative = path.relative(base, real);
    if (
      !relative ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    )
      throw new Error("Görev çalışma alanı yönetilen klasörün dışında.");
    return real;
  }
  getTask(id) {
    const task = this.store.get(
      "SELECT * FROM tasks WHERE id=?",
      string(id, "Görev kimliği"),
    );
    if (!task) throw new Error("Görev bulunamadı.");
    return task;
  }
  getAgent(id) {
    const agent = this.store.get(
      "SELECT * FROM agents WHERE id=?",
      string(id, "Ajan kimliği"),
    );
    if (!agent) throw new Error("Ajan bulunamadı.");
    return agent;
  }
  getProject(id) {
    const project = this.store.get(
      "SELECT * FROM projects WHERE id=?",
      string(id, "Proje kimliği"),
    );
    if (!project) throw new Error("Proje bulunamadı.");
    return project;
  }
  snapshot() {
    this.assertOpen();
    const catalog = [...ENGINE_IDS];
    if (this.store.get("SELECT id FROM agents WHERE engine='claude' LIMIT 1"))
      catalog.push("claude");
    const engines = catalog.map((id) => {
      const e = this.resolveEngine(id);
      return {
        id,
        label: e.label || id,
        available: e.available,
        path: e.path || null,
        desktopPath: e.desktopPath || null,
        capabilities: e.capabilities || { batch: true, interactive: true },
        health: this.engineHealth.get(id),
      };
    });
    const busyAgents = new Set(
      Array.from(this.active.values(), (a) => a.agentId),
    );
    const agents = this.store.all("SELECT * FROM agents ORDER BY createdAt");
    return {
      projects: this.store.all("SELECT * FROM projects ORDER BY createdAt"),
      hasCodexCrew: codexCrewMissing(agents).length === 0,
      agents: agents.map((a) => ({
        ...a,
        status:
          busyAgents.has(a.id) || this.sessions?.hasActiveAgent(a.id)
            ? "running"
            : engines.find((e) => e.id === a.engine)?.available
              ? "idle"
              : "offline",
      })),
      tasks: this.store.all("SELECT * FROM tasks ORDER BY createdAt DESC"),
      runs: this.store.all(
        "SELECT * FROM runs ORDER BY startedAt DESC LIMIT 100",
      ),
      events: this.store.all(
        "SELECT * FROM activity ORDER BY createdAt DESC LIMIT 100",
      ),
      settings: this.store.settings(),
      sessions: this.sessions?.snapshot() || [],
      terminal: this.sessions?.availability() || {
        available: false,
        reason: "Terminal hazırlanıyor.",
      },
      engines,
      system: {
        platform: process.platform,
        totalMemory: os.totalmem(),
        freeMemory: os.freemem(),
        cpuCount: os.cpus().length,
        nodeVersion: process.versions.node,
        appVersion: this.appVersion,
        dataPath: this.dataDir,
      },
    };
  }
  async checkEngines() {
    this.assertOpen();
    if (this.healthPending) return this.healthPending;
    refreshInstalledApps();
    const work = Promise.all(
      ENGINE_IDS.map((id) => checkEngineHealth(this.resolveEngine(id))),
    );
    this.healthPending = work;
    try {
      const results = await work;
      for (const result of results) this.engineHealth.set(result.id, result);
      this.change();
      return results;
    } finally {
      this.healthPending = null;
    }
  }
  createProject(value) {
    this.assertOpen();
    const v = record(value);
    const project = {
      id: randomUUID(),
      name: string(v.name, "Proje adı", 100),
      path: directory(v.path),
      createdAt: now(),
    };
    if (this.store.get("SELECT id FROM projects WHERE path=?", project.path))
      throw new Error("Bu klasör zaten bir proje olarak kayıtlı.");
    this.store.transaction(() => {
      this.store.run(
        "INSERT INTO projects VALUES (?,?,?,?)",
        project.id,
        project.name,
        project.path,
        project.createdAt,
      );
      this.store.activity("project", `${project.name} projesi eklendi.`);
    });
    this.change();
    return project;
  }
  validateAgentAccess(agent) {
    const engine = this.resolveEngine(agent.engine);
    const mode = agent.accessMode;
    const interactiveOnly = engine.capabilities?.batch === false ||
      (engine.capabilities?.interactiveModes?.includes(mode) && !engine.capabilities.batchModes?.includes(mode));
    validateAccess(engine, agent, interactiveOnly ? "interactive" : "batch");
  }
  createAgent(value) {
    this.assertOpen();
    const agent = this.buildAgent(value);
    this.store.transaction(() => this.insertAgent(agent));
    this.change();
    return {
      ...agent,
      status: this.resolveEngine(agent.engine).available ? "idle" : "offline",
    };
  }
  createCodexCrew() {
    this.assertOpen();
    const created = this.store.transaction(() => {
      const existing = this.store.all(
        "SELECT name,engine FROM agents WHERE engine='codex'",
      );
      const missing = codexCrewMissing(existing);
      if (missing.length && !this.resolveEngine("codex").available)
        throw new Error("Codex CLI bulunamadı. Ekibi kurmak için önce Codex CLI'yi kurun.");
      for (const member of missing) {
        const agent = this.buildAgent({
          ...member,
          engine: "codex",
          accessMode: "read-only",
        });
        this.insertAgent(agent);
      }
      return missing.length;
    });
    if (created) this.change();
    return { created };
  }
  buildAgent(value) {
    const v = record(value);
    const agent = {
      id: randomUUID(),
      name: string(v.name, "Ajan adı", 60),
      engine: enumValue(v.engine, ENGINE_IDS, "Motor"),
      model: string(v.model, "Model", 100, true),
      color: v.color || "#81cbd3",
      createdAt: now(),
      accessMode: enumValue(
        v.accessMode || "read-only",
        ["read-only", "workspace-write"],
        "Çalışma izni",
      ),
    };
    this.validateAgentAccess(agent);
    if (agent.model && !/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(agent.model))
      throw new Error(
        "Model adında yalnızca harf, rakam, nokta, alt çizgi, eğik çizgi ve tire kullanın.",
      );
    if (!/^#[0-9a-fA-F]{6}$/.test(agent.color))
      throw new Error("Geçerli bir ajan rengi seçin.");
    return agent;
  }
  insertAgent(agent) {
    this.store.run(
      "INSERT INTO agents (id,name,engine,model,color,createdAt,accessMode) VALUES (?,?,?,?,?,?,?)",
      agent.id,
      agent.name,
      agent.engine,
      agent.model,
      agent.color,
      agent.createdAt,
      agent.accessMode,
    );
    this.store.activity("agent", `${agent.name} ajanı eklendi (${agent.engine}).`);
  }
  updateAgent(value) {
    this.assertOpen();
    const v = record(value),
      current = this.getAgent(v.id);
    if (
      Object.keys(v).some(
        (k) => !["id", "name", "model", "color", "accessMode"].includes(k),
      )
    )
      throw new Error("Geçersiz ajan alanı.");
    if (
      this.agentBusy(current.id) ||
      this.store.get(
        "SELECT id FROM tasks WHERE agentId=? AND status='queued' LIMIT 1",
        current.id,
      )
    )
      throw new Error(
        "Ajanın aktif veya sıradaki işini bitirdikten sonra düzenleyin.",
      );
    const next = { ...current };
    if ("name" in v) next.name = string(v.name, "Ajan adı", 60);
    if ("model" in v) next.model = string(v.model, "Model", 100, true);
    if ("accessMode" in v)
      next.accessMode = enumValue(
        v.accessMode,
        ["read-only", "workspace-write"],
        "Çalışma izni",
      );
    if (next.model && !/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(next.model))
      throw new Error("Geçersiz model adı.");
    if ("model" in v || "accessMode" in v) this.validateAgentAccess(next);
    if ("color" in v) next.color = v.color;
    if (typeof next.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(next.color))
      throw new Error("Geçerli bir ajan rengi seçin.");
    this.store.transaction(() => {
      this.store.run(
        "UPDATE agents SET name=?,model=?,color=?,accessMode=? WHERE id=?",
        next.name,
        next.model,
        next.color,
        next.accessMode,
        next.id,
      );
      this.store.activity("agent", `${next.name} ajanı güncellendi.`);
    });
    this.change();
    return {
      ...next,
      status: this.resolveEngine(next.engine).available ? "idle" : "offline",
    };
  }
  createSession(value) {
    this.assertOpen();
    const v = record(value);
    if (v.taskId) {
      const task = this.getTask(v.taskId);
      if (
        ["queued", "running"].includes(task.status) ||
        this.preparingTasks.has(task.id)
      )
        throw new Error(
          "Görev çalışıyor, sırada veya çalışma alanı hazırlanıyor.",
        );
    }
    return this.sessions.createSession(v);
  }
  writeSession(value) {
    this.assertOpen();
    return this.sessions.writeSession(value);
  }
  resizeSession(value) {
    this.assertOpen();
    return this.sessions.resizeSession(value);
  }
  closeSession(value) {
    this.assertOpen();
    return this.sessions.closeSession(value);
  }
  async prepareWorktree(value) {
    this.assertOpen();
    const task = this.getTask(record(value).taskId);
    if (
      ["running", "queued"].includes(task.status) ||
      this.taskSessionBusy(task.id)
    )
      throw new Error(
        "Görevi veya terminalini durdurduktan sonra çalışma alanını ayırın.",
      );
    if (this.preparingTasks.has(task.id))
      return this.preparingTasks.get(task.id);
    const job = (async () => {
      const worktree = await prepareTaskWorktree({
        dataDir: this.dataDir,
        project: this.getProject(task.projectId),
        task,
      });
      this.store.transaction(() => {
        this.store.run(
          "UPDATE tasks SET worktreePath=?,branch=?,updatedAt=? WHERE id=?",
          worktree.path,
          worktree.branch,
          now(),
          task.id,
        );
        this.store.activity(
          "worktree",
          `${task.title} için ${worktree.branch} dalında ayrı çalışma alanı hazır.`,
        );
      });
      this.change();
      return this.getTask(task.id);
    })();
    this.preparingTasks.set(task.id, job);
    try {
      return await job;
    } finally {
      this.preparingTasks.delete(task.id);
    }
  }
  getTaskDiff(value) {
    this.assertOpen();
    const task = this.getTask(record(value).taskId);
    if (!task.worktreePath)
      throw new Error("Önce bu görev için ayrı çalışma alanı hazırlayın.");
    return taskDiff({
      dataDir: this.dataDir,
      project: this.getProject(task.projectId),
      task,
    });
  }
  reportData(taskId) {
    this.assertOpen();
    const task = this.getTask(taskId),
      snapshot = this.snapshot();
    snapshot.runs = this.store.all(
      "SELECT * FROM runs WHERE taskId=? ORDER BY startedAt",
      task.id,
    );
    snapshot.sessions = this.store
      .all("SELECT * FROM sessions WHERE taskId=? ORDER BY startedAt", task.id)
      .map((row) => {
        const live = this.sessions.active.get(row.id);
        return live
          ? { ...row, output: live.output, outputOffset: live.outputOffset }
          : row;
      });
    return { snapshot, task };
  }
  createTask(value) {
    this.assertOpen();
    const v = record(value);
    this.getAgent(v.agentId);
    this.getProject(v.projectId);
    const task = {
      id: randomUUID(),
      title: string(v.title, "Görev başlığı", 200),
      description: string(v.description, "Açıklama", 20000, true),
      projectId: v.projectId,
      agentId: v.agentId,
      status: "backlog",
      priority: enumValue(v.priority || "medium", PRIORITIES, "Öncelik"),
      createdAt: now(),
      updatedAt: now(),
      runId: null,
    };
    this.store.transaction(() => {
      this.store.run(
        "INSERT INTO tasks (id,title,description,projectId,agentId,status,priority,createdAt,updatedAt,runId) VALUES (?,?,?,?,?,?,?,?,?,?)",
        ...Object.values(task),
      );
      this.store.activity("task", `${task.title} görevi eklendi.`);
    });
    this.change();
    if (this.store.settings().autoRun) this.runTask({ id: task.id });
    return this.getTask(task.id);
  }
  updateTask(value) {
    this.assertOpen();
    const v = record(value);
    const task = this.getTask(v.id);
    if (
      task.status === "running" ||
      this.taskSessionBusy(task.id) ||
      this.preparingTasks.has(task.id)
    )
      throw new Error("Çalışan görevi değiştirmeden önce oturumu durdurun.");
    const allowed = [
      "id",
      "status",
      "title",
      "description",
      "agentId",
      "priority",
    ];
    if (Object.keys(v).some((key) => !allowed.includes(key)))
      throw new Error("Geçersiz görev alanı.");
    const next = { ...task };
    if ("title" in v) next.title = string(v.title, "Görev başlığı", 200);
    if ("description" in v)
      next.description = string(v.description, "Açıklama", 20000, true);
    if ("agentId" in v) {
      this.getAgent(v.agentId);
      next.agentId = v.agentId;
    }
    if ("priority" in v)
      next.priority = enumValue(v.priority, PRIORITIES, "Öncelik");
    if ("status" in v) {
      next.status = enumValue(v.status, STATES, "Durum");
      if (["running", "queued"].includes(next.status))
        throw new Error("Bu durum için görevi Başlat düğmesini kullanın.");
      if (next.status === "done" && task.status !== "review")
        throw new Error("Yalnızca incelemedeki görev tamamlanabilir.");
      if (
        next.status === "review" &&
        task.status !== "review" &&
        !this.store.get(
          "SELECT id FROM sessions WHERE taskId=? AND status='exited' LIMIT 1",
          task.id,
        )
      )
        throw new Error(
          "İncelemeye göndermek için başarılı görev çıktısı veya sonlanmış bir etkileşimli oturum olmalı.",
        );
    }
    if (task.status === "queued" && next.status === "queued")
      throw new Error("Düzenlemeden önce kuyruktaki görevi durdurun.");
    next.updatedAt = now();
    this.store.transaction(() => {
      this.store.run(
        "UPDATE tasks SET title=?,description=?,agentId=?,priority=?,status=?,updatedAt=? WHERE id=?",
        next.title,
        next.description,
        next.agentId,
        next.priority,
        next.status,
        next.updatedAt,
        next.id,
      );
      if (task.status === "queued")
        this.store.run("DELETE FROM queue WHERE taskId=?", task.id);
      this.store.activity("task", `${next.title}: ${next.status}`);
    });
    this.change();
    this.pump();
    return next;
  }
  saveSettings(value) {
    this.assertOpen();
    const v = record(value);
    const current = this.store.settings();
    if (
      Object.keys(v).some(
        (k) => !["maxParallel", "workspacePath", "autoRun"].includes(k),
      )
    )
      throw new Error("Geçersiz ayar.");
    const next = { ...current, ...v };
    if (
      !Number.isInteger(next.maxParallel) ||
      next.maxParallel < 1 ||
      next.maxParallel > 4
    )
      throw new Error("Paralel görev sayısı 1 ile 4 arasında olmalı.");
    if (typeof next.autoRun !== "boolean")
      throw new Error("Otomatik çalıştırma ayarı geçersiz.");
    next.workspacePath = directory(next.workspacePath);
    this.store.run(
      "UPDATE settings SET maxParallel=?,workspacePath=?,autoRun=? WHERE id=1",
      next.maxParallel,
      next.workspacePath,
      next.autoRun ? 1 : 0,
    );
    this.change();
    this.pump();
    return next;
  }
  runTask(value) {
    this.assertOpen();
    const task = this.getTask(record(value).id);
    if (this.preparingTasks.has(task.id) || this.taskSessionBusy(task.id))
      throw new Error(
        "Görevin çalışma alanı hazırlanıyor veya terminal oturumu açık.",
      );
    if (["running", "queued"].includes(task.status))
      throw new Error("Bu görev zaten çalışıyor veya sırada.");
    const agent = this.getAgent(task.agentId);
    const project = this.getProject(task.projectId);
    directory(project.path);
    const engine = this.resolveEngine(agent.engine);
    if (!engine.available)
      throw new Error(
        `${agent.engine} bulunamadı. CLI aracını kurup hesabınızla giriş yapın.`,
      );
    validateAccess(engine, agent, "batch");
    const busy = this.agentBusy(task.agentId);
    if (
      this.activeCount() >= this.store.settings().maxParallel ||
      busy ||
      this.store.get("SELECT taskId FROM queue LIMIT 1")
    ) {
      this.store.transaction(() => {
        this.store.run(
          "UPDATE tasks SET status='queued',updatedAt=? WHERE id=?",
          now(),
          task.id,
        );
        this.store.run("INSERT INTO queue (taskId) VALUES (?)", task.id);
        this.store.activity("queue", `${task.title} sıraya alındı.`);
      });
      this.change();
      this.pump();
      return { queued: true, taskId: task.id };
    }
    return this.start(task);
  }
  start(task) {
    const agent = this.getAgent(task.agentId);
    const project = this.getProject(task.projectId);
    const cwd = this.workingDirectory(task, project);
    const engine = this.resolveEngine(agent.engine);
    if (!engine.available)
      throw new Error(`${agent.engine} motoru bulunamadı.`);
    const run = {
      id: randomUUID(),
      taskId: task.id,
      agentId: agent.id,
      status: "running",
      startedAt: now(),
      endedAt: null,
      exitCode: null,
      error: null,
      output: "",
      resultText: null,
      outcome: null,
    };
    this.store.transaction(() => {
      this.store.run(
        "INSERT INTO runs (id,taskId,agentId,status,startedAt,endedAt,exitCode,error,output,resultText,outcome) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        ...Object.values(run),
      );
      this.store.run(
        "UPDATE tasks SET status='running',runId=?,updatedAt=? WHERE id=?",
        run.id,
        now(),
        task.id,
      );
      this.store.run("DELETE FROM queue WHERE taskId=?", task.id);
      this.store.activity(
        "run",
        `${agent.name}, ${task.title} görevine başladı.`,
      );
    });
    const active = {
      runId: run.id,
      taskId: task.id,
      agentId: agent.id,
      engine: agent.engine,
      child: null,
      output: "",
      stdout: "",
      stderr: "",
      decoders: [new StringDecoder("utf8"), new StringDecoder("utf8")],
      cancel: false,
      error: null,
      timer: null,
      flushTimer: null,
      finished: false,
    };
    this.active.set(run.id, active);
    active.closed = new Promise((resolve) => {
      active.resolveClosed = resolve;
    });
    try {
      const spec = launchSpec(this.engineForLaunch(engine), agent, task, cwd);
      const child = this.spawn(spec.command, spec.args, {
        cwd: spec.cwd || cwd,
        env: spec.env,
        shell: false,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      active.child = child;
      const append = (text) => {
        if (!text || active.finished) return;
        active.output = (active.output + text).slice(-OUTPUT_LIMIT);
        if (!active.flushTimer)
          active.flushTimer = setTimeout(() => {
            active.flushTimer = null;
            this.flush(active);
          }, 100);
      };
      const appendStream = (name, chunk) => {
        active[name] = (active[name] + chunk).slice(-OUTPUT_LIMIT);
        append(chunk);
      };
      child.stdout?.on("data", (data) => appendStream("stdout", active.decoders[0].write(data)));
      child.stderr?.on("data", (data) => appendStream("stderr", active.decoders[1].write(data)));
      child.on("error", (error) => {
        active.error = error.message;
        if (!child.pid) this.finish(active, null);
      });
      child.on("close", (code) => {
        appendStream("stdout", active.decoders[0].end());
        appendStream("stderr", active.decoders[1].end());
        this.finish(active, code);
      });
      child.stdin?.on("error", (error) => {
        if (error.code !== "EPIPE") active.error = error.message;
      });
      child.stdin?.end(spec.input);
    } catch (error) {
      active.error = error.message;
      this.finish(active, null);
    }
    this.change();
    return this.store.get("SELECT * FROM runs WHERE id=?", run.id);
  }
  flush(active) {
    if (!this.store || active.finished) return;
    this.store.run(
      "UPDATE runs SET output=? WHERE id=?",
      redact(active.output),
      active.runId,
    );
    this.change();
  }
  finish(active, code) {
    if (active.finished) return;
    active.finished = true;
    clearTimeout(active.flushTimer);
    clearTimeout(active.timer);
    const protocol =
      active.engine === "demo"
        ? {
            outcome: code === 0 ? "success" : "provider-error",
            resultText: active.output,
            error: null,
          }
        : analyzeProviderOutput(active.engine, active.stdout, code, active.stderr);
    const status = active.cancel
      ? "cancelled"
      : code === 0 && !active.error && protocol.outcome === "success"
        ? "completed"
        : "failed";
    const error =
      active.error ||
      protocol.error ||
      (protocol.outcome === "unknown" && !active.cancel
        ? "Sağlayıcının tamamlanmış sonucu doğrulanamadı."
        : null) ||
      (status === "failed"
        ? `Süreç ${code == null ? "başlatılamadı" : `çıkış kodu ${code} ile kapandı`}.`
        : null);
    this.store.transaction(() => {
      this.store.run(
        "UPDATE runs SET status=?,endedAt=?,exitCode=?,error=?,output=?,resultText=?,outcome=? WHERE id=?",
        status,
        now(),
        code ?? null,
        error,
        redact(active.output),
        protocol.resultText ? redact(protocol.resultText) : null,
        protocol.outcome,
        active.runId,
      );
      this.store.run(
        "UPDATE tasks SET status=?,updatedAt=? WHERE id=?",
        status === "completed" ? "review" : status,
        now(),
        active.taskId,
      );
      this.store.activity(
        "finish",
        `Oturum ${status === "completed" ? "incelemeye hazır" : status === "cancelled" ? "durduruldu" : "başarısız"} (${active.runId.slice(0, 8)}).`,
      );
      this.store.run(
        "DELETE FROM activity WHERE id NOT IN (SELECT id FROM activity ORDER BY createdAt DESC LIMIT 1000)",
      );
    });
    this.active.delete(active.runId);
    active.resolveClosed();
    this.change();
    if (!this.stopping) this.pump();
  }
  pump() {
    if (this.pumping || this.stopping) return;
    this.pumping = true;
    try {
      for (const queued of this.store.all(
        "SELECT taskId FROM queue ORDER BY position",
      )) {
        if (this.activeCount() >= this.store.settings().maxParallel) break;
        const task = this.getTask(queued.taskId);
        if (this.agentBusy(task.agentId) || this.preparingTasks.has(task.id))
          continue;
        try {
          this.start(task);
        } catch (error) {
          this.store.transaction(() => {
            this.store.run("DELETE FROM queue WHERE taskId=?", task.id);
            this.store.run(
              "UPDATE tasks SET status='failed',updatedAt=? WHERE id=?",
              now(),
              task.id,
            );
            this.store.activity("error", `${task.title}: ${error.message}`);
          });
          this.change();
        }
      }
    } finally {
      this.pumping = false;
    }
  }
  async terminate(active) {
    if (active.finished) return;
    active.cancel = true;
    const child = active.child;
    if (!child?.pid) {
      this.finish(active, null);
      return;
    }
    if (process.platform === "win32") {
      await new Promise((resolve) => {
        const killer = spawn(
          path.join(
            process.env.SystemRoot || "C:\\Windows",
            "System32",
            "taskkill.exe",
          ),
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, shell: false, stdio: "ignore" },
        );
        killer.once("error", () => {
          child.kill();
          resolve();
        });
        killer.once("close", () => resolve());
      });
    } else child.kill("SIGTERM");
    if (active.finished) return;
    active.timer = setTimeout(() => {
      if (!active.finished) child.kill("SIGKILL");
    }, 3000);
    await Promise.race([
      active.closed,
      new Promise((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error("Süreç henüz kapanmadı. Tekrar durdurmayı deneyin."),
            ),
          8000,
        ).unref(),
      ),
    ]);
  }
  async stopRun(value) {
    this.assertOpen();
    const id = string(record(value).id, "Oturum kimliği");
    const active = this.active.get(id);
    if (!active) {
      if (!this.store.get("SELECT id FROM runs WHERE id=?", id))
        throw new Error("Oturum bulunamadı.");
      return { ok: true };
    }
    await this.terminate(active);
    return { ok: true };
  }
  async close() {
    if (this.stopping || !this.store) return;
    this.stopping = true;
    this.store.transaction(() => {
      this.store.run(
        "UPDATE tasks SET status='cancelled',updatedAt=? WHERE status='queued'",
        now(),
      );
      this.store.run("DELETE FROM queue");
    });
    await Promise.all(
      Array.from(this.active.values(), (a) => this.terminate(a)),
    );
    await this.sessions?.close();
    await Promise.allSettled(Array.from(this.preparingTasks.values()));
    if (this.kimiCwd) {
      try { fs.rmdirSync(this.kimiCwd); } catch {}
    }
    this.store.close();
    this.store = null;
  }
}
module.exports = { OrbitService };
