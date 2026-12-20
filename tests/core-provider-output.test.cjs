"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { analyzeProviderOutput: analyze } = require("../core/provider-output.cjs");
const jsonl = (...frames) => frames.map((f) => JSON.stringify(f)).join("\n");
const message = (text) => ({ type: "item.completed", item: { type: "agent_message", text } });
const completed = { type: "turn.completed" };
const agy = (status, response, error) => ({ event: "result", result: { status, response, error } });

test("Codex requires an agent message and terminal completion", () => {
  assert.deepEqual(analyze("codex", `diagnostic\n${jsonl(message("hello"), completed)}\n`, 0), { outcome: "success", resultText: "hello", error: null });
  assert.equal(analyze("codex", jsonl(message("hello")), 0).outcome, "unknown");
  assert.equal(analyze("codex", jsonl(completed), 0).outcome, "unknown");
  assert.equal(analyze("codex", "hello", 0).outcome, "unknown");
  assert.equal(analyze("codex", "", 0).outcome, "unknown");
});
test("Codex error frames win over completion even at exit zero", () => {
  for (const f of [{ type: "turn.failed", error: { message: "quota exceeded" } }, { type: "error", message: "unauthorized" }, { type: "response.failed", response: { error: { message: "API error" } } }]) {
    assert.equal(analyze("codex", jsonl(message("partial"), completed, f), 0).outcome, "provider-error");
  }
});
test("Antigravity only succeeds on a successful terminal result", () => {
  const steps = { event: "step_update", step_update: { step_type: "agent_response", state: "DONE", text_delta: "partial" } };
  assert.equal(analyze("antigravity", jsonl(steps), 0).outcome, "unknown");
  assert.deepEqual(analyze("antigravity", jsonl(steps, agy("SUCCESS", "done")), 0), { outcome: "success", resultText: "done", error: null });
  assert.equal(analyze("antigravity", jsonl(agy("ERROR", "", "authentication required")), 0).outcome, "provider-error");
  assert.equal(analyze("antigravity", jsonl(agy("SUCCESS", "done", "quota exceeded")), 0).outcome, "provider-error");
});
test("nonzero exit and clear authentication and quota errors fail", () => {
  assert.equal(analyze("codex", jsonl(message("done"), completed), 3).outcome, "provider-error");
  assert.equal(analyze("antigravity", "Error: not signed in", 0).outcome, "provider-error");
  assert.equal(analyze("deepseek", '{"error":{"message":"quota exceeded"}}', 0).outcome, "provider-error");
  assert.equal(analyze("deepseek", '{"answer":"hello"}', 0).outcome, "unknown");
  assert.equal(analyze("qwen", "", 0).outcome, "unknown");
  assert.equal(analyze("kimi", "", 0).outcome, "unknown");
});
test("partial terminal JSON cannot validate success", () => {
  assert.equal(analyze("codex", `${jsonl(message("old"), completed)}\n{"type":"turn`, 0).outcome, "unknown");
  assert.equal(analyze("antigravity", `${jsonl(agy("SUCCESS", "old"))}\n{"event":"result"`, 0).outcome, "unknown");
});
test("bounded tail discards a cut frame and handles final frame beyond cap", () => {
  const prefix = "x".repeat(300000);
  assert.equal(analyze("codex", `${prefix}\n${jsonl(message("tail"), completed)}`, 0).resultText, "tail");
  assert.equal(analyze("codex", `${jsonl(message("before"), completed)}\n{"type":"${prefix}`, 0).outcome, "unknown");
});
test("synthetic secrets are masked in messages and errors", () => {
  const out = analyze("codex", jsonl({ type: "error", message: "authorization: Bearer fake-long-token api_key=secretvalue token=abc123 sk-abcdefghi" }), 0);
  assert.equal(out.outcome, "provider-error");
  for (const secret of ["fake-long-token", "secretvalue", "abc123", "sk-abcdefghi"]) assert.ok(!out.error.includes(secret));
  assert.ok(!analyze("codex", jsonl(message("api_key=secretvalue"), completed), 0).resultText.includes("secretvalue"));
});
