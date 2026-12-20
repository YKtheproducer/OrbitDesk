import { canStartSession } from "./engine-capabilities";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowDownToLine,
  Check,
  ChevronDown,
  Circle,
  Clock3,
  FolderOpen,
  LayoutGrid,
  ListTodo,
  Monitor,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Square,
  TerminalSquare,
  Users,
  X,
} from "lucide-react";
import type {
  Agent,
  OrbitApi,
  EngineHealth,
  Run,
  Snapshot,
  Task,
  TaskStatus,
} from "../shared/types";
import "./styles.css";
import { Sessions } from "./Sessions";
import { EditModal, DiffModal } from "./EditModal";
import { PixelOffice } from "./PixelOffice";

const statusNames: Record<TaskStatus, string> = {
  backlog: "Bekleyen",
  queued: "Sırada",
  running: "Devam ediyor",
  review: "İncelemede",
  done: "Tamamlandı",
  failed: "Başarısız",
  cancelled: "Durduruldu",
};
const agentNames: Record<Agent["status"], string> = {
  idle: "Hazır",
  running: "Çalışıyor",
  offline: "Çevrimdışı",
  error: "Hata",
};
const columns: { name: string; statuses: TaskStatus[]; color: string }[] = [
  { name: "Bekleyen", statuses: ["backlog", "queued"], color: "#aab2c2" },
  { name: "Devam ediyor", statuses: ["running"], color: "#e2bb67" },
  { name: "İnceleme", statuses: ["review"], color: "#82cbd3" },
  {
    name: "Tamamlanan",
    statuses: ["done", "failed", "cancelled"],
    color: "#79d59d",
  },
];
type Tab = "tasks" | "terminal" | "reports" | "settings";
type Modal = "project" | "agent" | "task" | null;
const date = (s: string) => {
  const d = new Date(s);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString("tr-TR", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
};
const shortPath = (p: string) => (p.length > 35 ? "…" + p.slice(-34) : p);
const initial = (name: string) =>
  name.trim().slice(0, 1).toLocaleUpperCase("tr-TR") || "?";

function App() {
  const api = window.orbit;
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Tab>("tasks");
  const [modal, setModal] = useState<Modal>(null);
  const [projectId, setProjectId] = useState("");
  const [selectedRun, setSelectedRun] = useState("");
  const [selectedSession, setSelectedSession] = useState("");
  const [terminalView, setTerminalView] = useState<"sessions" | "runs">(
    "sessions",
  );
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [diff, setDiff] = useState<import("../shared/types").TaskDiff | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [checkedHealth, setCheckedHealth] = useState<EngineHealth[]>([]);
  const refresh = useCallback(async () => {
    if (!api) return;
    try {
      setData(await api.snapshot());
    } catch (e) {
      setError(message(e));
    }
  }, [api]);
  useEffect(() => {
    if (!api) return;
    void refresh();
    const off = api.onChange(() => {
      void refresh();
    });
    const timer = window.setInterval(() => {
      void refresh();
    }, 2500);
    return () => {
      off();
      window.clearInterval(timer);
    };
  }, [api, refresh]);
  useEffect(() => {
    if (data?.projects.length && !data.projects.some((p) => p.id === projectId))
      setProjectId(data.projects[0].id);
  }, [data, projectId]);
  useEffect(() => {
    if (data?.runs.length && !data.runs.some((r) => r.id === selectedRun))
      setSelectedRun(data.runs[0].id);
  }, [data, selectedRun]);
  async function act(fn: () => Promise<unknown>, success?: string) {
    setError("");
    setBusy(true);
    try {
      await fn();
      await refresh();
      if (success) setNotice(success);
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  if (!api)
    return (
      <div className="standalone">
        <div className="brand-mark">✳</div>
        <h1>Tarayıcı önizlemesi</h1>
        <p>
          OrbitDesk masaüstü bağlantısı bulunamadı. Projeleri ve ajanları
          kullanmak için uygulamayı açın.
        </p>
      </div>
    );
  if (!data)
    return (
      <div className="standalone">
        <div className="brand-mark">✳</div>
        <h1>OrbitDesk hazırlanıyor</h1>
        <p>{error || "Çalışma alanı yükleniyor…"}</p>
        {error && <button onClick={() => void refresh()}>Yeniden dene</button>}
      </div>
    );
  const currentProject = data.projects.find((p) => p.id === projectId);
  const tasks = data.tasks.filter((t) => t.projectId === projectId);
  const active = data.agents.filter((a) => a.status === "running" || data.runs.some((r) => r.agentId === a.id && r.status === "running") || data.sessions.some((s) => s.agentId === a.id && s.status === "running")).length;
  const currentRun = data.runs.find((r) => r.id === selectedRun) || null;
  const runningRun = (task: Task) =>
    data.runs.find((r) => r.id === task.runId && r.status === "running");
  const runTask = (task: Task) =>
    act(async () => {
      const result = await api.runTask({ id: task.id });
      if ("id" in result) {
        setSelectedRun(result.id);
        setTerminalView("runs");
        setTab("terminal");
      }
    }, "Görev başlatıldı veya sıraya alındı.");
  const setupCodexCrew = () =>
    act(async () => {
      const { created } = await api.createCodexCrew();
      setNotice(
        created
          ? "Codex ekibine eksik ajanlar eklendi."
          : "Terra ve Luna zaten Codex ekibinde.",
      );
    });
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">✳</span>
          <strong>
            Orbit<span>Desk</span>
          </strong>
          <span className="brand-divider" />
          <span className="brand-caption">Ajan çalışma alanı</span>
        </div>
        <div className="top-actions">
          <span className="connection">
            <i /> Yerel çalışma alanı
          </span>
          <button
            className="icon-button"
            title="Yenile"
            onClick={() => void refresh()}
          >
            <RefreshCw size={15} />
          </button>
          <button
            className="icon-button"
            title="Ayarlar"
            onClick={() => setTab("settings")}
          >
            <Settings2 size={16} />
          </button>
          <div className="window-controls">
            <button
              title="Simge durumuna küçült"
              aria-label="Simge durumuna küçült"
              onClick={() => api.windowControl("minimize")}
            >
              ―
            </button>
            <button
              title="Ekranı kapla"
              aria-label="Ekranı kapla"
              onClick={() => api.windowControl("maximize")}
            >
              <Square size={12} />
            </button>
            <button
              className="window-close"
              title="Uygulamayı kapat"
              aria-label="Uygulamayı kapat"
              onClick={() => api.windowControl("close")}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      </header>
      <div className="workspace-bar">
        <span className="workspace-label">ÇALIŞMA ALANI</span>
        <div className="project-select">
          <FolderOpen size={15} />
          <select
            aria-label="Proje seç"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            {data.projects.length === 0 && <option value="">Proje yok</option>}
            {data.projects.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <ChevronDown size={13} />
        </div>
        <button className="subtle-button" onClick={() => setModal("project")}>
          <Plus size={14} /> Proje ekle
        </button>
        <div className="workspace-spacer" />
        <span className="workspace-path" title={currentProject?.path}>
          {currentProject
            ? shortPath(currentProject.path)
            : "Bir proje ekleyerek başlayın"}
        </span>
        {currentProject && (
          <button
            className="icon-button"
            title="Proje klasörünü aç"
            onClick={() =>
              void act(() => api.openProject({ id: currentProject.id }))
            }
          >
            <FolderOpen size={15} />
          </button>
        )}
      </div>
      {(error || notice) && (
        <div className={"banner " + (error ? "error" : "success")}>
          <AlertCircle size={16} />
          <span>{error || notice}</span>
          <button
            onClick={() => {
              setError("");
              setNotice("");
            }}
            aria-label="Bildirimi kapat"
          >
            <X size={15} />
          </button>
        </div>
      )}
      <div className="body-grid">
        <nav className="rail" aria-label="Ana gezinme">
          <button
            className={tab === "tasks" ? "active" : ""}
            onClick={() => setTab("tasks")}
            title="Görevler"
          >
            <LayoutGrid size={19} />
          </button>
          <button
            className={tab === "terminal" ? "active" : ""}
            onClick={() => setTab("terminal")}
            title="Terminal"
          >
            <TerminalSquare size={19} />
          </button>
          <button
            className={tab === "reports" ? "active" : ""}
            onClick={() => setTab("reports")}
            title="Raporlar"
          >
            <ListTodo size={19} />
          </button>
          <div className="rail-spacer" />
          <button
            className={tab === "settings" ? "active" : ""}
            onClick={() => setTab("settings")}
            title="Ayarlar"
          >
            <Settings2 size={19} />
          </button>
        </nav>
        <aside className="office-panel">
          <div className="panel-heading">
            <div>
              <span className="green-tick" /> <strong>Ofis</strong>{" "}
              <span className="muted">
                {active}/{data.agents.length} aktif
              </span>
            </div>
            <button className="small-button" onClick={() => setModal("agent")}>
              <Plus size={13} /> Ajan
            </button>
          </div>
          <div className="office-intro">
            <div>
              <span className="eyebrow">EKİP ALANI</span>
              <h2>Birlikte daha fazlası.</h2>
              <p>Ajanlarınız ve görevleri bir arada.</p>
            </div>
            <span className="office-live">
              <i /> Canlı
            </span>
          </div>
          <PixelOffice agents={data.agents} runs={data.runs} sessions={data.sessions} onAgent={setEditingAgent} />
          <div className="roster-heading">
            <div>
              <strong>Ekibiniz</strong>
              <span>{data.agents.length} ajan</span>
            </div>
            <div className="roster-actions">
              <button
                className="small-button"
                disabled={busy}
                title={data.hasCodexCrew ? "Terra ve Luna eklendi" : "Terra ve Luna’yı ekle"}
                onClick={() => void setupCodexCrew()}
              >
                Codex ekibini kur
              </button>
              <button
                className="icon-button"
                title="Ajan ekle"
                onClick={() => setModal("agent")}
              >
                <Plus size={16} />
              </button>
            </div>
          </div>
          <div className="roster">
            {data.agents.length === 0 ? (
              <Empty
                title="Henüz ajan yok"
                text="Ekibinize bir ajan ekleyin."
              />
            ) : (
              data.agents.map((a) => (
                <button className="roster-row" key={a.id} onClick={() => setEditingAgent(a)} title={`${a.name} ajanını düzenle`}>
                  <Avatar agent={a} />
                  <div className="roster-name">
                    <strong>{a.name}</strong>
                    <small>
                      {data.engines.find((e) => e.id === a.engine)?.label ||
                        a.engine}
                      {a.model ? ` · ${a.model}` : ""}
                    </small>
                  </div>
                  <span className={"agent-state " + (a.status === "running" || data.runs.some((r) => r.agentId === a.id && r.status === "running") || data.sessions.some((session) => session.agentId === a.id && session.status === "running") ? "running" : a.status)}>
                    <i />
                    {a.status === "running" || data.runs.some((r) => r.agentId === a.id && r.status === "running") || data.sessions.some((session) => session.agentId === a.id && session.status === "running") ? "Çalışıyor" : agentNames[a.status]}
                  </span>
                </button>
              ))
            )}
          </div>
          <div className="office-foot">
            <Users size={14} />
            <span>Çalışma alanındaki ekip</span>
            <span>{active} aktif</span>
          </div>
        </aside>
        <main className="main-panel">
          <div className="tabs">
            <div className="tab-list">
              <TabButton
                active={tab === "tasks"}
                onClick={() => setTab("tasks")}
                icon={<LayoutGrid size={14} />}
                text="Görevler"
                count={tasks.length}
              />
              <TabButton
                active={tab === "terminal"}
                onClick={() => setTab("terminal")}
                icon={<TerminalSquare size={14} />}
                text="Terminal"
                count={
                  data.runs.filter((r) => r.status === "running").length +
                  data.sessions.filter((s) => s.status === "running").length
                }
              />
              <TabButton
                active={tab === "reports"}
                onClick={() => setTab("reports")}
                icon={<ListTodo size={14} />}
                text="Raporlar"
              />
              <TabButton
                active={tab === "settings"}
                onClick={() => setTab("settings")}
                icon={<Settings2 size={14} />}
                text="Ayarlar"
              />
            </div>
            <button
              className="icon-button"
              title="Yenile"
              onClick={() => void refresh()}
            >
              <RefreshCw size={14} />
            </button>
          </div>
          {tab === "tasks" && (
            <section className="content">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">
                    {currentProject?.name || "ÇALIŞMA ALANI"}
                  </span>
                  <h1>Görev panosu</h1>
                  <p>İşleri takip edin, bir ajana atayın ve çalıştırın.</p>
                </div>
                <button
                  className="primary-button"
                  onClick={() => setModal("task")}
                  disabled={!data.projects.length || !data.agents.length}
                >
                  <Plus size={16} /> Yeni görev
                </button>
              </div>
              <div className="board-summary">
                <span>
                  <i /> {tasks.length} görev
                </span>
                <span>
                  {tasks.filter((t) => t.status === "running").length} çalışıyor
                </span>
                <span>
                  {tasks.filter((t) => t.status === "review").length} inceleme
                  bekliyor
                </span>
              </div>
              <div className="board">
                {columns.map((col) => (
                  <div className="board-column" key={col.name}>
                    <div className="column-heading">
                      <span>
                        <i style={{ background: col.color }} />
                        {col.name}
                      </span>
                      <b>
                        {
                          tasks.filter((t) => col.statuses.includes(t.status))
                            .length
                        }
                      </b>
                    </div>
                    <div className="column-body">
                      {tasks
                        .filter((t) => col.statuses.includes(t.status))
                        .map((t) => (
                          <TaskCard
                            key={t.id}
                            task={t}
                            agent={data.agents.find((a) => a.id === t.agentId)}
                            busy={busy}
                            sessionSupported={canStartSession(data.agents.find((a) => a.id === t.agentId), data.engines)}
                            onRun={() => void runTask(t)}
                            hasEndedSession={data.sessions.some(
                              (s) => s.taskId === t.id && s.status === "exited",
                            )}
                            sessionBusy={data.sessions.some(
                              (s) =>
                                s.taskId === t.id && s.status === "running",
                            )}
                            onReview={() =>
                              void act(
                                () =>
                                  api.updateTask({
                                    id: t.id,
                                    status: "review",
                                  }),
                                "Görev incelemeye gönderildi.",
                              )
                            }
                            onEdit={() => setEditingTask(t)}
                            onSession={() =>
                              void act(async () => {
                                const session = await api.createSession({
                                  agentId: t.agentId,
                                  projectId: t.projectId,
                                  taskId: t.id,
                                });
                                setSelectedSession(session.id);
                                setTerminalView("sessions");
                                setTab("terminal");
                              }, "Oturum açıldı.")
                            }
                            onWorktree={() =>
                              void act(
                                () => api.prepareWorktree({ taskId: t.id }),
                                "Çalışma alanı hazırlandı.",
                              )
                            }
                            onDiff={() =>
                              void act(async () =>
                                setDiff(
                                  await api.getTaskDiff({ taskId: t.id }),
                                ),
                              )
                            }
                            terminalAvailable={data.terminal.available}
                            onStop={() => {
                              const r = runningRun(t);
                              if (r)
                                void act(
                                  () => api.stopRun({ id: r.id }),
                                  "Oturum durduruldu.",
                                );
                              else if (t.status === "queued")
                                void act(
                                  () =>
                                    api.updateTask({
                                      id: t.id,
                                      status: "cancelled",
                                    }),
                                  "Görev kuyruktan çıkarıldı.",
                                );
                            }}
                            onDone={() =>
                              void act(
                                () =>
                                  api.updateTask({ id: t.id, status: "done" }),
                                "Görev tamamlandı.",
                              )
                            }
                            onOutput={() => {
                              if (t.runId) {
                                setSelectedRun(t.runId);
                                setTerminalView("runs");
                                setTab("terminal");
                              }
                            }}
                          />
                        ))}
                    </div>
                  </div>
                ))}
              </div>
              {!tasks.length && (
                <div className="board-empty">
                  <LayoutGrid size={23} />
                  <strong>Bu projede henüz görev yok</strong>
                  <span>İlk görevinizi oluşturup bir ajana atayın.</span>
                </div>
              )}
            </section>
          )}
          {tab === "terminal" && (
            <div className="terminal-container">
              <div className="terminal-switch">
                <button
                  className={terminalView === "sessions" ? "active" : ""}
                  onClick={() => setTerminalView("sessions")}
                >
                  Etkileşimli oturumlar
                </button>
                <button
                  className={terminalView === "runs" ? "active" : ""}
                  onClick={() => setTerminalView("runs")}
                >
                  Görev çıktıları
                </button>
              </div>
              {terminalView === "sessions" ? (
                <Sessions
                  api={api}
                  data={data}
                  projectId={projectId}
                  selected={selectedSession}
                  setSelected={setSelectedSession}
                  busy={busy}
                  act={act}
                  onError={setError}
                />
              ) : (
                <Terminal
                  runs={data.runs}
                  tasks={data.tasks}
                  agents={data.agents}
                  selected={currentRun}
                  onSelect={setSelectedRun}
                  onStop={(r) =>
                    void act(
                      () => api.stopRun({ id: r.id }),
                      "Durdurma isteği gönderildi.",
                    )
                  }
                />
              )}
            </div>
          )}
          {tab === "reports" && (
            <Reports
              tasks={tasks}
              runs={data.runs}
              agents={data.agents}
              onExport={(t) =>
                void act(async () => {
                  const path = await api.exportReport({ taskId: t.id });
                  if (path) setNotice("Rapor dışa aktarıldı.");
                })
              }
            />
          )}
          {tab === "settings" && (
            <Settings
              data={data}
              busy={busy}
              onSave={(v) =>
                act(() => api.saveSettings(v), "Ayarlar kaydedildi.")
              }
              health={checkedHealth}
              onCheck={() =>
                act(async () => setCheckedHealth(await api.checkEngines()))
              }
              onOpen={(id) => act(() => api.openEngine({ id }))}
            />
          )}
        </main>
      </div>
      <footer className="statusbar">
        <span>
          <i /> OrbitDesk hazır
        </span>
        <span>{active} ajan çalışıyor</span>
        <span>
          {data.tasks.filter((t) => t.status === "queued").length} görev sırada
        </span>
        <div />
        <span>Yerel · v{data.system.appVersion}</span>
      </footer>
      {editingAgent && (
        <EditModal
          key={editingAgent.id}
          agent={editingAgent}
          data={data}
          busy={busy}
          onClose={() => setEditingAgent(null)}
          onSave={async (value) => {
            if (await act(() => api.updateAgent(value), "Ajan güncellendi."))
              setEditingAgent(null);
          }}
        />
      )}
      {editingTask && (
        <EditModal
          key={editingTask.id}
          task={editingTask}
          data={data}
          busy={busy}
          onClose={() => setEditingTask(null)}
          onSave={async (value) => {
            if (await act(() => api.updateTask(value), "Görev güncellendi."))
              setEditingTask(null);
          }}
        />
      )}
      {diff && <DiffModal diff={diff} onClose={() => setDiff(null)} />}
      {modal && (
        <CreateModal
          type={modal}
          data={data}
          projectId={projectId}
          api={api}
          busy={busy}
          onClose={() => setModal(null)}
          onSubmit={async (fn) => {
            const ok = await act(
              fn,
              modal === "project"
                ? "Proje eklendi."
                : modal === "agent"
                  ? "Ajan eklendi."
                  : "Görev oluşturuldu.",
            );
            if (ok) setModal(null);
          }}
        />
      )}
    </div>
  );
}
function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
function TabButton({
  active,
  onClick,
  icon,
  text,
  count,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  text: string;
  count?: number;
}) {
  return (
    <button className={"tab " + (active ? "active" : "")} onClick={onClick}>
      {icon}
      {text}
      {typeof count === "number" && <span>{count}</span>}
    </button>
  );
}
function Avatar({ agent }: { agent: Agent }) {
  return (
    <span
      className="avatar"
      style={{ "--avatar": agent.color || "#82cbd3" } as React.CSSProperties}
    >
      {initial(agent.name)}
    </span>
  );
}
function TaskCard({
  task,
  agent,
  busy,
  onRun,
  onStop,
  onDone,
  onOutput,
  onEdit,
  onSession,
  onWorktree,
  onDiff,
  terminalAvailable,
  sessionSupported,
  hasEndedSession,
  sessionBusy,
  onReview,
}: {
  task: Task;
  agent?: Agent;
  busy: boolean;
  onRun: () => void;
  onStop: () => void;
  onDone: () => void;
  onOutput: () => void;
  onEdit: () => void;
  onSession: () => void;
  onWorktree: () => void;
  onDiff: () => void;
  terminalAvailable: boolean;
  sessionSupported: boolean;
  hasEndedSession: boolean;
  sessionBusy: boolean;
  onReview: () => void;
}) {
  return (
    <article className="task-card">
      <div className="task-meta">
        <span className={"priority " + task.priority}>
          {task.priority === "high"
            ? "Yüksek"
            : task.priority === "low"
              ? "Düşük"
              : "Normal"}
        </span>
        <span>{date(task.createdAt)}</span>
      </div>
      <h3>{task.title}</h3>
      {task.description && <p>{task.description}</p>}
      <div className="task-assignee">
        {agent ? (
          <>
            <Avatar agent={agent} />
            <span>{agent.name}</span>
          </>
        ) : (
          <span>Atanmamış</span>
        )}
        <span className="task-status">{statusNames[task.status]}</span>
      </div>
      {task.worktreePath && (
        <p title={task.worktreePath}>
          Dal: {task.branch || "—"}
          <br />
          {task.worktreePath}
        </p>
      )}
      <div className="card-actions">
        <button
          disabled={
            busy || sessionBusy || ["running", "queued"].includes(task.status)
          }
          onClick={onEdit}
        >
          Düzenle
        </button>
        <button
          disabled={
            busy ||
            !terminalAvailable ||
            !sessionSupported ||
            !agent ||
            agent.status === "running" ||
            ["running", "queued"].includes(task.status)
          }
          onClick={onSession}
        >
          Oturum aç
        </button>
        <button
          disabled={
            busy || sessionBusy || ["running", "queued"].includes(task.status)
          }
          onClick={onWorktree}
        >
          Çalışma alanı ayır
        </button>
        {task.worktreePath && (
          <button disabled={busy} onClick={onDiff}>
            Değişiklikler
          </button>
        )}
        {["backlog", "failed", "cancelled"].includes(task.status) && (
          <button disabled={busy || sessionBusy} onClick={onRun}>
            <Play size={12} /> Başlat
          </button>
        )}
        {hasEndedSession &&
          !sessionBusy &&
          ["backlog", "failed", "cancelled"].includes(task.status) && (
            <button disabled={busy} onClick={onReview}>
              İncelemeye gönder
            </button>
          )}
        {["running", "queued"].includes(task.status) && (
          <button disabled={busy} onClick={onStop}>
            <Square size={12} /> Durdur
          </button>
        )}
        {task.status === "review" && (
          <button disabled={busy} onClick={onDone}>
            <Check size={12} /> Tamamla
          </button>
        )}
        {task.runId && (
          <button onClick={onOutput}>
            <TerminalSquare size={12} /> Çıktı
          </button>
        )}
      </div>
    </article>
  );
}
function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Circle size={19} />
      </span>
      <strong>{title}</strong>
      <p>{text}</p>
    </div>
  );
}
function Terminal({
  runs,
  tasks,
  agents,
  selected,
  onSelect,
  onStop,
}: {
  runs: Run[];
  tasks: Task[];
  agents: Agent[];
  selected: Run | null;
  onSelect: (id: string) => void;
  onStop: (r: Run) => void;
}) {
  return (
    <section className="content terminal-content">
      <div className="section-heading">
        <div>
          <span className="eyebrow">ÇALIŞMA ÇIKTISI</span>
          <h1>Terminal</h1>
          <p>Ajan oturumlarının canlı çıktısı ve geçmişi.</p>
        </div>
        {selected?.status === "running" && (
          <button
            className="small-button danger"
            onClick={() => onStop(selected)}
          >
            <Square size={13} /> Durdur
          </button>
        )}
      </div>
      {!runs.length ? (
        <Empty
          title="Henüz oturum yok"
          text="Bir görev başlattığınızda çıktısı burada görünür."
        />
      ) : (
        <div className="terminal-layout">
          <div className="run-list">
            <div className="list-caption">
              OTURUMLAR <span>{runs.length}</span>
            </div>
            {runs.map((r) => (
              <button
                key={r.id}
                className={
                  "run-item " + (selected?.id === r.id ? "active" : "")
                }
                onClick={() => onSelect(r.id)}
              >
                <span
                  className={
                    "run-dot " +
                    (r.outcome === "provider-error"
                      ? "failed"
                      : r.status === "completed" && r.outcome !== "success"
                        ? "unverified"
                        : r.status)
                  }
                />
                <span>
                  <strong>
                    {tasks.find((t) => t.id === r.taskId)?.title || "Görev"}
                  </strong>
                  <small>
                    {agents.find((a) => a.id === r.agentId)?.name || "Ajan"} ·{" "}
                    {date(r.startedAt)}
                  </small>
                </span>
              </button>
            ))}
          </div>
          <div className="terminal-window">
            <div className="terminal-toolbar">
              <div>
                <TerminalSquare size={14} />
                <span>
                  {selected
                    ? tasks.find((t) => t.id === selected.taskId)?.title ||
                      "Oturum"
                    : "Oturum seçin"}
                </span>
              </div>
              <span
                className={
                  "terminal-status " +
                  (selected?.outcome === "provider-error"
                    ? "error"
                    : selected?.status === "completed" &&
                        selected.outcome !== "success"
                      ? "unverified"
                      : "")
                }
              >
                {!selected
                  ? ""
                  : selected.status === "running"
                    ? "Çalışıyor"
                    : selected.status === "cancelled"
                      ? "Durduruldu"
                      : selected.status === "interrupted"
                        ? "Kesildi"
                        : selected.outcome === "provider-error"
                          ? "Sağlayıcı hatası"
                          : selected.status === "failed"
                            ? "Başarısız"
                            : selected.outcome !== "success"
                              ? "Sonuç doğrulanamadı"
                              : agents.find((a) => a.id === selected.agentId)
                                    ?.engine === "demo"
                                ? "Demo tamamlandı"
                                : "Model yanıtı alındı — inceleme gerekli"}
              </span>
            </div>
            {selected?.outcome === "provider-error" && (
              <div className="terminal-error">
                Sağlayıcı yanıtı tamamlayamadı. Ayrıntıları aşağıda inceleyin.
              </div>
            )}
            {selected?.status === "completed" &&
              selected.outcome !== "success" && (
                <div className="terminal-notice">
                  Bu oturumun sonucu doğrulanamadı.
                </div>
              )}
            {selected?.resultText && (
              <div className="terminal-summary">
                <strong>Sonuç</strong>
                <p>
                  Model yanıtı görevin doğruluğunu kanıtlamaz; sonucu inceleyin.
                </p>
                <pre>{selected.resultText}</pre>
              </div>
            )}
            <pre>
              {selected?.output ||
                (selected
                  ? "Henüz çıktı yok."
                  : "Görüntülemek için bir oturum seçin.")}
            </pre>
            {selected?.error && (
              <div className="terminal-error">{selected.error}</div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
function Reports({
  tasks,
  runs,
  agents,
  onExport,
}: {
  tasks: Task[];
  runs: Run[];
  agents: Agent[];
  onExport: (t: Task) => void;
}) {
  const reportTasks = tasks.filter(
    (t) => t.runId || ["review", "done", "failed"].includes(t.status),
  );
  return (
    <section className="content">
      <div className="section-heading">
        <div>
          <span className="eyebrow">ÇALIŞMA GEÇMİŞİ</span>
          <h1>Raporlar</h1>
          <p>Görev sonuçlarını gözden geçirin ve dışa aktarın.</p>
        </div>
      </div>
      {!reportTasks.length ? (
        <Empty
          title="Henüz rapor yok"
          text="Bir görev çalıştırdıktan sonra sonuçlarına buradan ulaşabilirsiniz."
        />
      ) : (
        <div className="report-list">
          {reportTasks.map((t) => (
            <div className="report-row" key={t.id}>
              <div className="report-icon">
                <ListTodo size={17} />
              </div>
              <div className="report-info">
                <strong>{t.title}</strong>
                <span>
                  {agents.find((a) => a.id === t.agentId)?.name || "Ajan"} ·{" "}
                  {statusNames[t.status]} · {date(t.updatedAt)}
                </span>
              </div>
              <span className="report-runs">
                {runs.filter((r) => r.taskId === t.id).length} oturum
              </span>
              <button className="small-button" onClick={() => onExport(t)}>
                <ArrowDownToLine size={14} /> Dışa aktar
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
function Settings({
  data,
  busy,
  onSave,
  onCheck,
  onOpen,
  health,
}: {
  data: Snapshot;
  busy: boolean;
  health: EngineHealth[];
  onSave: (v: Partial<Snapshot["settings"]>) => Promise<boolean>;
  onCheck: () => Promise<boolean>;
  onOpen: (id: string) => Promise<boolean>;
}) {
  const [max, setMax] = useState(data.settings.maxParallel);
  const [auto, setAuto] = useState(data.settings.autoRun);
  useEffect(() => {
    setMax(data.settings.maxParallel);
    setAuto(data.settings.autoRun);
  }, [data.settings.maxParallel, data.settings.autoRun]);
  return (
    <section className="content settings-content">
      <div className="section-heading">
        <div>
          <span className="eyebrow">ÇALIŞMA ALANI</span>
          <h1>Ayarlar</h1>
          <p>Motorları ve yerel çalışma tercihlerini yönetin.</p>
        </div>
      </div>
      <div className="settings-section">
        <div className="settings-title">
          <div>
            <h2>Çalıştırma</h2>
            <p>Görevlerin bu cihazda nasıl çalışacağını belirleyin.</p>
          </div>
        </div>
        <label className="settings-row">
          <span>
            <strong>Eş zamanlı görev sınırı</strong>
            <small>Aynı anda çalışabilecek en fazla ajan sayısı.</small>
          </span>
          <input
            type="number"
            min="1"
            max="4"
            value={max}
            onChange={(e) => setMax(Number(e.target.value))}
          />
        </label>
        <label className="settings-row">
          <span>
            <strong>Görevleri otomatik başlat</strong>
            <small>Yeni görevleri otomatik olarak kuyruğa ekle.</small>
          </span>
          <input
            type="checkbox"
            checked={auto}
            onChange={(e) => setAuto(e.target.checked)}
          />
        </label>
        <button
          className="primary-button"
          disabled={busy || !Number.isInteger(max) || max < 1 || max > 4}
          onClick={() => void onSave({ maxParallel: max, autoRun: auto })}
        >
          Ayarları kaydet
        </button>
      </div>
      <div className="settings-section">
        <div className="settings-title">
          <h2>Terminal</h2>
          <p>
            {data.terminal.available
              ? "Hazır"
              : `Kullanılamıyor: ${data.terminal.reason || "Bileşen hazır değil."}`}
          </p>
        </div>
      </div>
      <div className="settings-section">
        <div className="settings-title engine-heading">
          <div>
            <h2>Motorlar</h2>
            <p>
              Kurulumu ve komut satırı girişini ayrı kontrol edin. Giriş
              kontrolü model çalıştırmaz.
            </p>
          </div>
          <button
            className="small-button"
            disabled={busy}
            onClick={() => void onCheck()}
          >
            <RefreshCw size={14} />{" "}
            {busy ? "Kontrol ediliyor…" : "Bağlantıları kontrol et"}
          </button>
        </div>
        {data.engines
          .filter(
            (e) =>
              e.id !== "claude" ||
              data.agents.some((a) => a.engine === "claude"),
          )
          .map((e) => {
            const h = health.find((item) => item.id === e.id) || e.health;
            const auth =
              e.id === "demo"
                ? "Giriş gerekmiyor"
                : h?.status === "ready"
                  ? "CLI oturumu doğrulandı"
                  : h?.status === "configured"
                    ? "Yapılandırıldı; bağlantı doğrulanmadı"
                  : h?.status === "needs-login"
                    ? "CLI oturumu açılması gerekli"
                    : h?.status === "desktop-only"
                      ? "Otomasyon desteklenmiyor"
                      : h?.status === "missing"
                        ? "CLI bulunamadı"
                        : h?.status === "error"
                          ? "Kontrol başarısız"
                          : "Henüz kontrol edilmedi";
            return (
              <div className="engine-row" key={e.id}>
                <div className="engine-icon">{initial(e.label)}</div>
                <div>
                  <strong>{e.label}</strong>
                  <small>
                    Kurulum:{" "}
                    {e.id === "demo"
                      ? "Yerel demo"
                      : e.available
                        ? "CLI bulundu"
                        : e.desktopPath
                          ? "Masaüstü uygulaması bulundu; CLI bulunamadı"
                          : "CLI bulunamadı"}
                  </small>
                  <small>CLI oturumu: {auth}</small>
                  {h?.detail && <small>{h.detail}</small>}
                  {h?.setupCommand && <small>Giriş komutu: <code>{h.setupCommand}</code></small>}
                  {e.id !== "demo" &&
                    !e.capabilities.batch &&
                    !e.capabilities.interactive && (
                      <small>
                        Bu uygulama için otomasyon henüz desteklenmiyor.
                      </small>
                    )}
                </div>
                {e.desktopPath && (
                  <button
                    className="small-button"
                    disabled={busy}
                    onClick={() => void onOpen(e.id)}
                  >
                    Uygulamayı aç
                  </button>
                )}
              </div>
            );
          })}
      </div>
      <div className="settings-section">
        <div className="settings-title">
          <div>
            <h2>Sistem</h2>
            <p>Bu uygulamanın yerel ortam bilgileri.</p>
          </div>
        </div>
        <div className="system-grid">
          <span>
            Platform<strong>{data.system.platform}</strong>
          </span>
          <span>
            İşlemci<strong>{data.system.cpuCount} çekirdek</strong>
          </span>
          <span>
            Bellek
            <strong>
              {(data.system.totalMemory / 1024 ** 3).toFixed(1)} GB
            </strong>
          </span>
          <span>
            Sürüm<strong>{data.system.appVersion}</strong>
          </span>
        </div>
        <div className="data-path">Veri konumu: {data.system.dataPath}</div>
      </div>
    </section>
  );
}
function CreateModal({
  type,
  data,
  projectId,
  api,
  busy,
  onClose,
  onSubmit,
}: {
  type: Exclude<Modal, null>;
  data: Snapshot;
  projectId: string;
  api: OrbitApi;
  busy: boolean;
  onClose: () => void;
  onSubmit: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [engine, setEngine] = useState<Agent["engine"]>("demo");
  const [model, setModel] = useState("");
  const [accessMode, setAccessMode] =
    useState<Agent["accessMode"]>("read-only");
  const [color, setColor] = useState("#83cad2");
  const [description, setDescription] = useState("");
  const [project, setProject] = useState(
    projectId || data.projects[0]?.id || "",
  );
  const [agent, setAgent] = useState(data.agents[0]?.id || "");
  const [priority, setPriority] = useState<Task["priority"]>("medium");
  const [localError, setLocalError] = useState("");
  const selectedEngine = data.engines.find((e) => e.id === engine);
  const supportsWrite = !selectedEngine ||
    (selectedEngine.capabilities.batch && (selectedEngine.capabilities.batchModes?.includes("workspace-write") ?? true)) ||
    (selectedEngine.capabilities.interactive && (selectedEngine.capabilities.interactiveModes?.includes("workspace-write") ?? true));
  useEffect(() => { if (!supportsWrite) setAccessMode("read-only"); }, [supportsWrite]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
      if (event.key !== "Tab") return;
      const nodes = Array.from(
        document.querySelectorAll<HTMLElement>(
          ".modal button:not([disabled]), .modal input, .modal select, .modal textarea",
        ),
      ).filter((e) => e.getClientRects().length);
      const first = nodes[0],
        last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", handler);
    return () => {
      document.removeEventListener("keydown", handler);
      previous?.focus();
    };
  }, [busy, onClose]);
  const heading =
    type === "project"
      ? "Proje ekle"
      : type === "agent"
        ? "Yeni ajan"
        : "Yeni görev";
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    if (type === "project" && !path.trim()) {
      setLocalError("Proje klasörünü seçin.");
      return;
    }
    if (type === "task" && (!project || !agent)) {
      setLocalError("Proje ve ajan seçin.");
      return;
    }
    await onSubmit(() =>
      type === "project"
        ? api.createProject({ name: name.trim(), path: path.trim() })
        : type === "agent"
          ? api.createAgent({
              name: name.trim(),
              engine,
              model: selectedEngine?.capabilities.modelOverride === false ? "" : model.trim(),
              accessMode,
              color,
            })
          : api.createTask({
              title: name.trim(),
              description: description.trim(),
              projectId: project,
              agentId: agent,
              priority,
            }),
    );
  }
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <div className="modal-head">
          <div>
            <span className="eyebrow">ORBITDESK</span>
            <h2 id="modal-title">{heading}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Kapat">
            <X size={18} />
          </button>
        </div>
        <form onSubmit={(e) => void submit(e)}>
          <label>
            {type === "task"
              ? "Görev başlığı"
              : type === "agent"
                ? "Ajan adı"
                : "Proje adı"}
            <input
              autoFocus
              required
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                type === "task"
                  ? "Örn. Proje yapısını incele"
                  : type === "agent"
                    ? "Örn. Deniz"
                    : "Örn. Ürün çalışması"
              }
            />
          </label>
          {type === "project" && (
            <label>
              Proje klasörü
              <div className="input-with-button">
                <input
                  required
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  placeholder="Klasör yolu"
                />
                <button
                  type="button"
                  className="small-button"
                  onClick={async () => {
                    try {
                      const p = await api.chooseDirectory();
                      if (p) setPath(p);
                    } catch (e) {
                      setLocalError(message(e));
                    }
                  }}
                >
                  <FolderOpen size={14} /> Seç
                </button>
              </div>
            </label>
          )}
          {type === "agent" && (
            <>
              <label>
                Motor
                <select
                  value={engine}
                  onChange={(e) => setEngine(e.target.value as Agent["engine"])}
                >
                  {data.engines
                    .filter(
                      (e) =>
                        e.id !== "claude" &&
                        (e.capabilities.batch || e.capabilities.interactive),
                    )
                    .map((eng) => (
                      <option key={eng.id} value={eng.id}>
                        {eng.label}{" "}
                        {eng.id === "demo"
                          ? "(simülasyon)"
                          : eng.available
                            ? "(CLI bulundu)"
                            : "(CLI bulunamadı)"}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Erişim
                <select
                  value={accessMode}
                  onChange={(e) =>
                    setAccessMode(e.target.value as Agent["accessMode"])
                  }
                >
                  <option value="read-only">İnceleme (salt okunur)</option>
                  <option value="workspace-write" disabled={!supportsWrite}>Proje düzenleme</option>
                </select>
                {!supportsWrite && <small>Bu motor bu ortamda yalnızca salt okunur erişimi destekliyor.</small>}
              </label>
              <label>
                Model <span className="optional">isteğe bağlı</span>
                <input
                  value={selectedEngine?.capabilities.modelOverride === false ? "" : model}
                  disabled={selectedEngine?.capabilities.modelOverride === false}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Motorun varsayılanı"
                />
              </label>
              <label>
                Renk
                <input
                  className="color-input"
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
              </label>
            </>
          )}
          {type === "task" && (
            <>
              <label>
                Açıklama <span className="optional">isteğe bağlı</span>
                <textarea
                  maxLength={20000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ajanın yapmasını istediğiniz işi açıklayın."
                  rows={4}
                />
              </label>
              <div className="form-grid">
                <label>
                  Proje
                  <select
                    required
                    value={project}
                    onChange={(e) => setProject(e.target.value)}
                  >
                    {data.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Ajan
                  <select
                    required
                    value={agent}
                    onChange={(e) => setAgent(e.target.value)}
                  >
                    {data.agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} (
                        {data.engines.find((e) => e.id === a.engine)?.label ||
                          a.engine}
                        )
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                Öncelik
                <select
                  value={priority}
                  onChange={(e) =>
                    setPriority(e.target.value as Task["priority"])
                  }
                >
                  <option value="low">Düşük</option>
                  <option value="medium">Normal</option>
                  <option value="high">Yüksek</option>
                </select>
              </label>
            </>
          )}
          {localError && <p className="form-error">{localError}</p>}
          <div className="modal-actions">
            <button type="button" className="small-button" onClick={onClose}>
              Vazgeç
            </button>
            <button className="primary-button" disabled={busy}>
              {busy ? "Kaydediliyor…" : heading}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
export default App;
