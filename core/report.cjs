"use strict";
const { stripVTControlCharacters } = require("node:util");
const { redact } = require("./provider-output.cjs");
function fenceFor(value) {
  let length = 3;
  for (const match of value.matchAll(/`+/g))
    length = Math.max(length, match[0].length + 1);
  return "`".repeat(length);
}
function markdownReport(snapshot, task) {
  const agent = snapshot.agents.find((a) => a.id === task.agentId);
  const project = snapshot.projects.find((p) => p.id === task.projectId);
  const rows = [
    ...snapshot.runs
      .filter((r) => r.taskId === task.id)
      .map((r) => ({ ...r, kind: "Görev çalışması" })),
    ...(snapshot.sessions || [])
      .filter((s) => s.taskId === task.id)
      .map((s) => ({ ...s, kind: "Etkileşimli terminal" })),
  ].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const sections = rows.map((row) => {
    const output = redact(stripVTControlCharacters(
      typeof row.output === "string" ? row.output : "",
    )).replace(/\r\n?/g, "\n");
    const fence = fenceFor(output);
    return `## ${row.kind}: ${row.id}\n\nDurum: ${row.status}\nBaşlangıç: ${row.startedAt}\nBitiş: ${row.endedAt || "Devam ediyor"}\nÇıkış kodu: ${row.exitCode ?? "—"}\n${row.cwd ? `Çalışma alanı: ${row.cwd}\n` : ""}\n${fence}text\n${output}\n${fence}\n${row.error ? `\nHata: ${row.error}\n` : ""}`;
  });
  return `# ${task.title}\n\nOrbitDesk görev raporu\n\nProje: ${project?.name || "—"}\nAjan: ${agent?.name || "—"}\nMotor: ${agent?.engine || "—"}\nDurum: ${task.status}\nDışa aktarım: ${new Date().toISOString()}\n\n## Görev\n\n${task.description || task.title}\n\n${sections.join("\n") || "Henüz çalıştırma kaydı yok.\n"}`;
}
module.exports = { markdownReport };
