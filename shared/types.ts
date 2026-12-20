export type TaskStatus =
  "backlog" | "queued" | "running" | "review" | "done" | "failed" | "cancelled";
export type RunStatus =
  "running" | "completed" | "failed" | "cancelled" | "interrupted";
export interface Project {
  id: string;
  name: string;
  path: string;
  createdAt: string;
}
export interface Agent {
  id: string;
  name: string;
  engine: "codex" | "claude" | "antigravity" | "deepseek" | "qwen" | "kimi" | "demo";
  model: string;
  accessMode: "read-only" | "workspace-write";
  color: string;
  status: "idle" | "running" | "offline" | "error";
  createdAt: string;
}
export interface Task {
  id: string;
  title: string;
  description: string;
  projectId: string;
  agentId: string;
  status: TaskStatus;
  priority: "low" | "medium" | "high";
  createdAt: string;
  updatedAt: string;
  runId: string | null;
  worktreePath: string | null;
  branch: string | null;
}
export interface AgentSession {
  id: string;
  agentId: string;
  projectId: string;
  taskId: string | null;
  title: string;
  engine: Agent["engine"];
  cwd: string;
  status: "running" | "exited" | "failed" | "interrupted";
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  output: string;
  outputOffset: number;
  cols: number;
  rows: number;
  error: string | null;
}
export interface TaskDiff {
  path: string;
  branch: string;
  summary: string;
  patch: string;
}
export interface Run {
  id: string;
  taskId: string;
  agentId: string;
  status: RunStatus;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  error: string | null;
  output: string;
  resultText: string | null;
  outcome: "success" | "provider-error" | "unknown" | null;
}
export interface EngineHealth {
  id: string;
  installed: boolean;
  version: string | null;
  auth: "authenticated" | "missing" | "unknown" | "not-required";
  status:
    "ready" | "configured" | "needs-login" | "missing" | "error" | "unknown" | "desktop-only";
  detail: string;
  setupCommand?: string;
  checkedAt: string;
}
export interface Activity {
  id: string;
  type: string;
  message: string;
  createdAt: string;
}
export interface Settings {
  maxParallel: number;
  workspacePath: string;
  autoRun: boolean;
}
export interface Engine {
  id: string;
  label: string;
  available: boolean;
  path: string | null;
  version?: string;
  health?: EngineHealth;
  desktopPath: string | null;
  capabilities: {
    batch: boolean;
    interactive: boolean;
    batchModes?: Agent["accessMode"][];
    interactiveModes?: Agent["accessMode"][];
    modelOverride?: boolean;
  };
}
export interface SystemInfo {
  platform: string;
  totalMemory: number;
  freeMemory: number;
  cpuCount: number;
  nodeVersion: string;
  appVersion: string;
  dataPath: string;
}
export interface Snapshot {
  projects: Project[];
  hasCodexCrew: boolean;
  agents: Agent[];
  tasks: Task[];
  runs: Run[];
  events: Activity[];
  settings: Settings;
  engines: Engine[];
  system: SystemInfo;
  sessions: AgentSession[];
  terminal: { available: boolean; reason: string | null };
}
export interface OrbitApi {
  snapshot(): Promise<Snapshot>;
  createProject(value: { name: string; path: string }): Promise<Project>;
  createAgent(value: {
    name: string;
    engine: Agent["engine"];
    model?: string;
    color?: string;
    accessMode?: Agent["accessMode"];
  }): Promise<Agent>;
  createCodexCrew(): Promise<{ created: number }>;
  updateAgent(value: {
    id: string;
    name?: string;
    model?: string;
    color?: string;
    accessMode?: Agent["accessMode"];
  }): Promise<Agent>;
  checkEngines(): Promise<EngineHealth[]>;
  openEngine(value: { id: string }): Promise<void>;
  createTask(value: {
    title: string;
    description?: string;
    projectId: string;
    agentId: string;
    priority?: Task["priority"];
  }): Promise<Task>;
  updateTask(value: {
    id: string;
    status?: TaskStatus;
    title?: string;
    description?: string;
    agentId?: string;
    priority?: Task["priority"];
  }): Promise<Task>;
  runTask(value: {
    id: string;
  }): Promise<Run | { queued: true; taskId: string }>;
  stopRun(value: { id: string }): Promise<{ ok: boolean }>;
  saveSettings(value: Partial<Settings>): Promise<Settings>;
  chooseDirectory(): Promise<string | null>;
  openProject(value: { id: string }): Promise<void>;
  exportReport(value: { taskId: string }): Promise<string | null>;
  createSession(value: {
    agentId: string;
    projectId: string;
    taskId?: string;
    cols?: number;
    rows?: number;
  }): Promise<AgentSession>;
  writeSession(value: { id: string; data: string }): Promise<{ ok: boolean }>;
  resizeSession(value: {
    id: string;
    cols: number;
    rows: number;
  }): Promise<{ ok: boolean }>;
  closeSession(value: { id: string }): Promise<{ ok: boolean }>;
  prepareWorktree(value: { taskId: string }): Promise<Task>;
  getTaskDiff(value: { taskId: string }): Promise<TaskDiff>;
  onTerminalData(
    callback: (event: { id: string; data: string; offset: number }) => void,
  ): () => void;
  onChange(callback: () => void): () => void;
  windowControl(action: "minimize" | "maximize" | "close"): void;
}
declare global {
  interface Window {
    orbit?: OrbitApi;
  }
}
