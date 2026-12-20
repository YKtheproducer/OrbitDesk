import { canStartSession } from "./engine-capabilities";
import React, { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  unseenTerminalData,
  taskPromptInput,
  type TerminalChunk,
} from "./terminal-stream";
import type { AgentSession, OrbitApi, Snapshot, Task } from "../shared/types";

const status: Record<AgentSession["status"], string> = {
  running: "Çalışıyor",
  exited: "Sonlandı",
  failed: "Başarısız",
  interrupted: "Kesildi",
};

function Console({
  api,
  session,
  onError,
}: {
  api: OrbitApi;
  session: AgentSession;
  onError: (s: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef(session.status === "running");
  live.current = session.status === "running";
  useEffect(() => {
    if (!host.current) return;
    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "Consolas, monospace",
      fontSize: 12,
      theme: { background: "#1c222a", foreground: "#c8d6d1" },
      scrollback: 10000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current);
    let disposed = false,
      hydrating = true,
      expected = 0;
    const queued: TerminalChunk[] = [];
    const hydrate = async (reset: boolean) => {
      try {
        const snapshot = await api.snapshot();
        if (disposed) return;
        const current = snapshot.sessions.find((s) => s.id === session.id);
        if (!current) throw new Error("Oturum geçmişi bulunamadı.");
        if (reset) term.reset();
        term.write(current.output);
        expected = current.outputOffset;
        hydrating = false;
        drain(true);
        term.focus();
      } catch (e) {
        if (!disposed) {
          hydrating = false;
          onError(`Terminal geçmişi yüklenemedi: ${String(e)}`);
        }
      }
    };
    const drain = (afterHydrate = false) => {
      if (hydrating || disposed) return;
      while (queued.length) {
        const chunk = queued[0];
        const unseen = unseenTerminalData(expected, chunk);
        if (unseen === null) {
          if (afterHydrate) {
            onError(
              "Terminal çıktısında eksik bir aralık var. Oturumu yeniden seçerek geçmişi yenileyin.",
            );
            return;
          }
          hydrating = true;
          void hydrate(true);
          return;
        }
        queued.shift();
        if (unseen) {
          term.write(unseen);
          expected += unseen.length;
        }
      }
    };
    const off = api.onTerminalData((event) => {
      if (event.id !== session.id) return;
      queued.push({ offset: event.offset, data: event.data });
      drain();
    });
    const input = term.onData((data) => {
      if (live.current)
        void api
          .writeSession({ id: session.id, data })
          .catch((e) => onError(String(e)));
    });
    let frame = 0,
      lastCols = 0,
      lastRows = 0;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (
          disposed ||
          !host.current?.clientWidth ||
          !host.current.clientHeight
        )
          return;
        fit.fit();
        const cols = Math.max(20, Math.min(300, term.cols));
        const rows = Math.max(5, Math.min(120, term.rows));
        if (term.cols !== cols || term.rows !== rows) term.resize(cols, rows);
        if (live.current && (cols !== lastCols || rows !== lastRows)) {
          lastCols = cols;
          lastRows = rows;
          void api
            .resizeSession({ id: session.id, cols, rows })
            .catch((e) => onError(String(e)));
        }
      });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host.current);
    resize();
    void hydrate(false);
    return () => {
      disposed = true;
      off();
      observer.disconnect();
      input.dispose();
      term.dispose();
    };
  }, [api, session.id]);
  return (
    <div
      className="xterm-host"
      ref={host}
      onClick={() => host.current?.querySelector("textarea")?.focus()}
    />
  );
}

export function Sessions({
  api,
  data,
  projectId,
  selected,
  setSelected,
  busy,
  act,
  onError,
}: {
  api: OrbitApi;
  data: Snapshot;
  projectId: string;
  selected: string;
  setSelected: (id: string) => void;
  busy: boolean;
  act: (fn: () => Promise<unknown>, success?: string) => Promise<boolean>;
  onError: (s: string) => void;
}) {
  const [agent, setAgent] = useState(data.agents.find((a) => canStartSession(a, data.engines))?.id || "");
  const [project, setProject] = useState(
    projectId || data.projects[0]?.id || "",
  );
  const [taskId, setTaskId] = useState("");
  const session = data.sessions.find((s) => s.id === selected);
  const task = data.tasks.find((t) => t.id === session?.taskId);
  useEffect(() => {
    if (projectId) setProject(projectId);
  }, [projectId]);
  useEffect(() => {
    if (!data.agents.some((a) => a.id === agent))
      setAgent(data.agents[0]?.id || "");
  }, [data.agents, agent]);
  const create = () =>
    void act(async () => {
      const s = await api.createSession({
        agentId: agent,
        projectId: project,
        ...(taskId ? { taskId } : {}),
      });
      setSelected(s.id);
    }, "Oturum açıldı.");
  return (
    <section className="content terminal-content">
      <div className="section-heading">
        <div>
          <span className="eyebrow">ETKİLEŞİMLİ TERMİNAL</span>
          <h1>Oturumlar</h1>
          <p>
            Bir ajanla doğrudan çalışın. Demo motoru yerel bir simülasyondur.
          </p>
        </div>
      </div>
      {!data.terminal.available && (
        <div className="terminal-error">
          Terminal kullanılamıyor:{" "}
          {data.terminal.reason || "Bileşen hazır değil."}
        </div>
      )}
      <div className="session-launch">
        <select
          aria-label="Oturum ajanı"
          disabled={!!taskId || busy}
          value={agent}
          onChange={(e) => setAgent(e.target.value)}
        >
          {data.agents.map((a) => (
            <option key={a.id} value={a.id} disabled={!canStartSession(a, data.engines)}>
              {a.name} (
              {data.engines.find((e) => e.id === a.engine)?.label || a.engine})
            </option>
          ))}
        </select>
        <select
          aria-label="Oturum projesi"
          value={project}
          onChange={(e) => {
            setProject(e.target.value);
            setTaskId("");
          }}
        >
          {data.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Oturum görevi"
          value={taskId}
          onChange={(e) => {
            setTaskId(e.target.value);
            const t = data.tasks.find((t) => t.id === e.target.value);
            if (t) setAgent(t.agentId);
          }}
        >
          <option value="">Görev seçimi isteğe bağlı</option>
          {data.tasks
            .filter((t) => t.projectId === project)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
        </select>
        <button
          className="primary-button"
          disabled={busy || !agent || !project || !data.terminal.available || !canStartSession(data.agents.find((a) => a.id === agent), data.engines)}
          onClick={create}
        >
          Oturum aç
        </button>
      </div>
      <div className="terminal-layout">
        <div className="run-list">
          <div className="list-caption">
            OTURUMLAR <span>{data.sessions.length}</span>
          </div>
          {data.sessions.map((s) => (
            <button
              key={s.id}
              className={"run-item " + (s.id === selected ? "active" : "")}
              onClick={() => setSelected(s.id)}
            >
              <span className={"run-dot " + s.status} />
              <span>
                <strong>{s.title}</strong>
                <small>
                  {status[s.status]} ·{" "}
                  {data.agents.find((a) => a.id === s.agentId)?.name || "Ajan"}
                </small>
              </span>
            </button>
          ))}
        </div>
        <div className="terminal-window">
          {session ? (
            <>
              <div className="terminal-toolbar">
                <div>
                  <strong>{session.title}</strong>
                  <span>
                    {data.engines.find((e) => e.id === session.engine)?.label ||
                      session.engine}{" "}
                    · {session.cwd}
                  </span>
                </div>
                <span className="terminal-status">
                  {status[session.status]}
                </span>
              </div>
              <Console
                key={session.id}
                api={api}
                session={session}
                onError={onError}
              />
              {session.error && (
                <div className="terminal-error">{session.error}</div>
              )}
              <div className="session-actions">
                {task && session.status === "running" && (
                  <button
                    className="small-button"
                    disabled={busy}
                    onClick={() =>
                      void act(() =>
                        api.writeSession({
                          id: session.id,
                          data: taskPromptInput(task.title, task.description),
                        }),
                      )
                    }
                  >
                    Görev isteğini gönder
                  </button>
                )}
                {session.status === "running" && (
                  <button
                    className="small-button danger"
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => api.closeSession({ id: session.id }),
                        "Oturum kapatıldı.",
                      )
                    }
                  >
                    Oturumu kapat
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="empty">Görüntülemek için bir oturum seçin.</div>
          )}
        </div>
      </div>
    </section>
  );
}
