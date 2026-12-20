"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { markdownReport } = require("../core/report.cjs");
const task = {
  id: "t",
  title: "Report",
  description: "Work",
  agentId: "a",
  projectId: "p",
  status: "review",
};
const base = {
  agents: [{ id: "a", name: "Agent", engine: "demo" }],
  projects: [{ id: "p", name: "Project" }],
  runs: [],
  sessions: [],
};
test("report includes interactive task output and strips terminal controls", () => {
  const report = markdownReport(
    {
      ...base,
      sessions: [
        {
          id: "s",
          taskId: "t",
          status: "exited",
          startedAt: "2026-01-01",
          endedAt: "2026-01-02",
          exitCode: 0,
          output: "\x1b[32mPTY_OK\x1b[0m\r\n",
          cwd: "C:/work",
        },
      ],
    },
    task,
  );
  assert.match(report, /Etkileşimli terminal/);
  assert.match(report, /PTY_OK/);
  assert.match(report, /C:\/work/);
  assert.ok(!report.includes("\x1b"));
  assert.ok(!report.includes("Henüz çalıştırma kaydı yok"));
});
test("mixed history is chronological and preserves code fences", () => {
  const report = markdownReport(
    {
      ...base,
      runs: [
        {
          id: "r",
          taskId: "t",
          status: "completed",
          startedAt: "2026-01-01",
          output: "```js\nhello\n```",
        },
      ],
      sessions: [
        {
          id: "s",
          taskId: "t",
          status: "exited",
          startedAt: "2026-01-02",
          output: "later",
        },
      ],
    },
    task,
  );
  assert.ok(
    report.indexOf("Görev çalışması") < report.indexOf("Etkileşimli terminal"),
  );
  assert.match(report, /````text/);
  assert.match(report, /```js/);
});
test("empty task report does not invent an execution result", () => {
  assert.match(markdownReport(base, task), /Henüz çalıştırma kaydı yok/);
});
