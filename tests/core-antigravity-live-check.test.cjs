"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { assessResult } = require("../scripts/antigravity-live-check.cjs");
test("Antigravity workflow needs successful file read, exact answer and unchanged fixture", () => {
  const fixtureContents = '{"a":19,"b":23}';
  const frame = { event: "step_update", step_update: { state: "DONE", step_type: "tool", tool_info: { name: "read_file", parameters: { path: "fixture.json" }, output: fixtureContents } } };
  const run = { status: "completed", outcome: "success", resultText: "ORBITDESK_LIVE_OK:42", output: JSON.stringify(frame) };
  const options = { provider: "antigravity", fixtureContents };
  assert.equal(assessResult(run,"ORBITDESK_LIVE_OK:42",true,options).workflowVerified,true);
  assert.equal(assessResult(run,"ORBITDESK_LIVE_OK:42",false,options).workflowVerified,false);
  assert.equal(assessResult({...run, output: ""},"ORBITDESK_LIVE_OK:42",true,options).workflowVerified,false);
  assert.equal(assessResult(run,"ORBITDESK_LIVE_OK:43",true,options).workflowVerified,false);
  frame.step_update.tool_info.error = { type: "failure" };
  assert.equal(assessResult({...run, output: JSON.stringify(frame)},"ORBITDESK_LIVE_OK:42",true,options).workflowVerified,false);
});
