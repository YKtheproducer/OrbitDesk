"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { assessResult } = require("../scripts/live-check.cjs");
test("a model response is not a verified file workflow", () => {
  const result = assessResult({ status: "completed", outcome: "success", resultText: "I could not read the file", output: "open sandbox provisioning service" }, "ORBITDESK_LIVE_OK:42", true);
  assert.equal(result.modelResponded, true); assert.equal(result.workflowVerified, false); assert.equal(result.reason, "windows-sandbox-blocked");
});
test("live acceptance requires exact answer, successful protocol and unchanged fixture", () => {
  const fixtureContents = '{"a":19,"b":23}';
  const options = { fixtureContents, provider: "codex" };
  const frame = { type: "item.completed", item: { type: "command_execution", command: "cat fixture.json", exit_code: 0, aggregated_output: fixtureContents } };
  const run = { status: "completed", outcome: "success", resultText: "ORBITDESK_LIVE_OK:42", output: JSON.stringify(frame) };
  assert.equal(assessResult(run, "ORBITDESK_LIVE_OK:42", true, options).workflowVerified, true);
  assert.equal(assessResult(run, "ORBITDESK_LIVE_OK:42", false, options).workflowVerified, false);
  assert.equal(assessResult({ ...run, outcome: "unknown" }, "ORBITDESK_LIVE_OK:42", true, options).workflowVerified, false);
  assert.equal(assessResult(run, "ORBITDESK_LIVE_OK:43", true, options).workflowVerified, false);
  assert.equal(assessResult({ ...run, output: "" }, "ORBITDESK_LIVE_OK:42", true, options).reason, "file-tool-read-not-verified");
  assert.equal(assessResult({ ...run, output: run.output + "\nopen sandbox provisioning service" }, "ORBITDESK_LIVE_OK:42", true, options).workflowVerified, false);
  assert.equal(assessResult(run, "ORBITDESK_LIVE_OK:42", true, { ...options, provider: "antigravity" }).workflowVerified, false);
  frame.item.exit_code = 1;
  assert.equal(assessResult({ ...run, output: JSON.stringify(frame) }, "ORBITDESK_LIVE_OK:42", true, options).workflowVerified, false);
});
