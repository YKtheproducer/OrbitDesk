import type { Agent, Snapshot } from "../shared/types";

export function canStartSession(agent: Agent | undefined, engines: Snapshot["engines"]): boolean {
  if (!agent) return false;
  const capabilities = engines.find((engine) => engine.id === agent.engine)?.capabilities;
  return Boolean(capabilities?.interactive && (capabilities.interactiveModes?.includes(agent.accessMode) ?? true));
}
