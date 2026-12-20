import React, { useState } from "react";
import type { Agent, Snapshot, Task, TaskDiff } from "../shared/types";
type AgentValue = {
  id: string;
  name: string;
  model: string;
  color: string;
  accessMode?: Agent["accessMode"];
};
type TaskValue = {
  id: string;
  title: string;
  description: string;
  agentId: string;
  priority: Task["priority"];
};
type Props = { data: Snapshot; busy: boolean; onClose: () => void } & (
  | { agent: Agent; task?: never; onSave: (v: AgentValue) => Promise<void> }
  | { task: Task; agent?: never; onSave: (v: TaskValue) => Promise<void> }
);
export function EditModal(props: Props) {
  const { agent, task, data, busy, onClose } = props;
  const [name, setName] = useState(agent?.name || task?.title || "");
  const [model, setModel] = useState(agent?.model || "");
  const [accessMode, setAccessMode] = useState<Agent["accessMode"]>(
    agent?.accessMode || "read-only",
  );
  const engine = data.engines.find((e) => e.id === agent?.engine);
  const supportsWrite = !engine ||
    (engine.capabilities.batch && (engine.capabilities.batchModes?.includes("workspace-write") ?? true)) ||
    (engine.capabilities.interactive && (engine.capabilities.interactiveModes?.includes("workspace-write") ?? true));
  const agentActive =
    !!agent &&
    (agent.status === "running" ||
      data.sessions.some(
        (s) => s.agentId === agent.id && s.status === "running",
      ) ||
      data.runs.some((r) => r.agentId === agent.id && r.status === "running"));
  const [color, setColor] = useState(agent?.color || "#83cad2");
  const [description, setDescription] = useState(task?.description || "");
  const [agentId, setAgentId] = useState(task?.agentId || "");
  const [priority, setPriority] = useState<Task["priority"]>(
    task?.priority || "medium",
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (props.agent)
      void props.onSave({
        id: props.agent.id,
        name: name.trim(),
        model: model.trim(),
        ...(agentActive ? {} : { accessMode }),
        color,
      });
    else
      void props.onSave({
        id: props.task.id,
        title: name.trim(),
        description: description.trim(),
        agentId,
        priority,
      });
  };
  return (
    <div className="modal-backdrop">
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={agent ? "Ajanı düzenle" : "Görevi düzenle"}
      >
        <div className="modal-head">
          <h2>{agent ? "Ajanı düzenle" : "Görevi düzenle"}</h2>
          <button className="icon-button" onClick={onClose}>
            ✕
          </button>
        </div>
        <form onSubmit={submit}>
          <label>
            {agent ? "Ajan adı" : "Görev başlığı"}
            <input
              autoFocus
              required
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {agent ? (
            <>
              <label>
                Motor
                <input
                  value={
                    data.engines.find((e) => e.id === agent.engine)?.label ||
                    agent.engine
                  }
                  disabled
                />
              </label>
              <label>
                Erişim
                <select
                  disabled={agentActive}
                  value={accessMode}
                  onChange={(e) =>
                    setAccessMode(e.target.value as Agent["accessMode"])
                  }
                >
                  <option value="read-only">İnceleme (salt okunur)</option>
                  <option value="workspace-write" disabled={!supportsWrite}>Proje düzenleme</option>
                </select>
                {!supportsWrite && <small>Bu motor bu ortamda yalnızca salt okunur erişimi destekliyor.</small>}
                {agentActive && (
                  <small>Çalışan bir ajan için erişim değiştirilemez.</small>
                )}
              </label>
              <label>
                Model
                <input
                  value={model}
                  disabled={engine?.capabilities.modelOverride === false}
                  onChange={(e) => setModel(e.target.value)}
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
          ) : (
            <>
              <label>
                Açıklama
                <textarea
                  rows={4}
                  maxLength={20000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              <label>
                Ajan
                <select
                  value={agentId}
                  onChange={(e) => setAgentId(e.target.value)}
                >
                  {data.agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.engine})
                    </option>
                  ))}
                </select>
              </label>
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
          <div className="modal-actions">
            <button type="button" className="small-button" onClick={onClose}>
              Vazgeç
            </button>
            <button className="primary-button" disabled={busy}>
              Kaydet
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
export function DiffModal({
  diff,
  onClose,
}: {
  diff: TaskDiff;
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop">
      <div
        className="modal diff-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Değişiklikler"
      >
        <div className="modal-head">
          <div>
            <h2>Değişiklikler</h2>
            <p>
              {diff.branch} · {diff.path}
            </p>
          </div>
          <button className="icon-button" onClick={onClose}>
            ✕
          </button>
        </div>
        <pre>
          {diff.summary}
          {"\n\n"}
          {diff.patch || "Değişiklik yok."}
        </pre>
      </div>
    </div>
  );
}
