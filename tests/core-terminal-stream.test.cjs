"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
test("task prompt is one bracketed paste followed by one submission", async () => {
  const { taskPromptInput } = await import("../renderer/terminal-stream.ts");
  assert.equal(
    taskPromptInput("Title", "line1\r\nline2\x1b[201~"),
    "\x1b[200~Title\n\nline1\nline2[201~\x1b[201~\r",
  );
});

test("terminal stream returns no data for a repeated full replay", async () => {
  const { unseenTerminalData } = await import("../renderer/terminal-stream.ts");
  assert.equal(unseenTerminalData(5, { offset: 0, data: "hello" }), "");
});

test("terminal stream returns only the suffix for a partial overlap", async () => {
  const { unseenTerminalData } = await import("../renderer/terminal-stream.ts");
  assert.equal(unseenTerminalData(3, { offset: 1, data: "abcd" }), "cd");
});

test("terminal stream returns a continuing chunk in full", async () => {
  const { unseenTerminalData } = await import("../renderer/terminal-stream.ts");
  assert.equal(unseenTerminalData(5, { offset: 5, data: " world" }), " world");
});

test("terminal stream rejects a gap with null", async () => {
  const { unseenTerminalData } = await import("../renderer/terminal-stream.ts");
  assert.equal(unseenTerminalData(5, { offset: 6, data: "x" }), null);
});

test("terminal stream offsets count UTF-16 code units for emoji", async () => {
  const { unseenTerminalData } = await import("../renderer/terminal-stream.ts");
  const emoji = "🙂";
  assert.equal(emoji.length, 2);
  assert.equal(unseenTerminalData(2, { offset: 0, data: emoji + "ok" }), "ok");
  assert.equal(
    unseenTerminalData(1, { offset: 0, data: emoji }),
    emoji.slice(1),
  );
});
