"use strict";

// Provider protocols: https://learn.chatgpt.com/docs/non-interactive-mode and
// https://antigravity.google/docs/cli/headless/ . Only the tail is retained.
const LIMIT = 256 * 1024;
const unknown = () => ({ outcome: "unknown", resultText: null, error: null });
function redact(value) {
  return String(value)
    .replace(/\bBearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/\b(sk|sess|token)-[A-Za-z0-9_-]{6,}/gi, "[REDACTED]")
    .replace(
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|token|password|secret)["']?\s*[:=]\s*["']?)([^\s"',;}]+)/gi,
      "$1[REDACTED]",
    );
}
function describeError(value, depth = 0) {
  if (depth > 8) return "Provider error";
  if (typeof value === "string" && value.trim())
    return redact(value.trim()).slice(0, 4000);
  if (value && typeof value === "object") {
    for (const key of ["message", "error", "detail", "code", "type"]) {
      if (value[key] && value[key] !== value) {
        const text = describeError(value[key], depth + 1);
        if (text) return text;
      }
    }
  }
  return null;
}
function errorResult(value, fallback = "Provider reported an error") {
  return {
    outcome: "provider-error",
    resultText: null,
    error: describeError(value) || fallback,
  };
}
function analyzeProviderOutput(engineId, output, exitCode, diagnostics = "") {
  const bytes = Buffer.from(typeof output === "string" ? output : "", "utf8");
  let tail = bytes.subarray(Math.max(0, bytes.length - LIMIT)).toString("utf8");
  // A bounded tail may start halfway through a frame; discard only that first fragment.
  if (bytes.length > LIMIT) {
    const newline = tail.indexOf("\n");
    tail = newline < 0 ? "" : tail.slice(newline + 1);
  }
  const frames = [];
  const plainLines = [];
  let incomplete = false;
  const lines = tail.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        frames.push(parsed);
    } catch {
      plainLines.push(line);
      // A broken last JSON frame must not turn a previous completed turn into success.
      if (/^\{(?:\s*["}]|\s*$)/.test(line)) incomplete = true;
    }
  }
  const terminal = frames.at(-1);
  if (exitCode !== 0 && exitCode != null) {
    const frame = frames.findLast((f) => f.error || f.type === "turn.failed" || f.type === "error" || (f.type === "result" && f.is_error));
    const usefulLine = [...plainLines, ...diagnostics.split(/\r?\n/)].findLast((line) =>
      /(?:error|fail|unauthori[sz]ed|quota|rate.?limit|authentication)/i.test(
        line,
      ),
    );
    return errorResult(
      frame?.error || frame?.message || frame?.result || terminal?.reason?.error || usefulLine,
      `Provider exited with code ${exitCode}`,
    );
  }
  const diagnostic = [...plainLines, ...diagnostics.split(/\r?\n/).map((line) => line.trim())].findLast(line => /^(?:error|fatal)\s*[:\-]/i.test(line) || /^(?:authentication required|not signed in|unauthori[sz]ed|invalid api.?key|quota (?:exceeded|exhausted)|rate.?limit(?:ed| exceeded)?|insufficient_quota)\b/i.test(line));
  if (diagnostic) return errorResult(diagnostic);
  const untypedError = frames.findLast(frame => !frame.type && !frame.event && frame.error);
  if (untypedError) return errorResult(untypedError.error);
  if (engineId === "codex" || engineId === "chatgpt") {
    let lastText = null;
    let completed = false;
    for (const frame of frames) {
      if (
        frame.type === "turn.failed" ||
        frame.type === "error" ||
        frame.type === "response.failed" ||
        frame.type === "response.error" ||
        (typeof frame.type === "string" && frame.type.startsWith("response.") &&
          (frame.response?.error || frame.response?.status === "failed"))
      )
        return errorResult(
          frame.error || frame.response?.error || frame.message,
        );
      if (
        frame.type === "item.completed" &&
        frame.item?.type === "agent_message" &&
        typeof frame.item.text === "string"
      )
        lastText = frame.item.text;
      if (frame.type === "turn.completed") completed = true;
      if (frame.type === "turn.started") {
        completed = false;
        lastText = null;
      }
    }
    if (!incomplete && completed && typeof lastText === "string" && lastText.trim())
      return { outcome: "success", resultText: redact(lastText), error: null };
  } else if (engineId === "antigravity" || engineId === "agy") {
    let terminal = null;
    for (const frame of frames) {
      const result =
        frame.event === "result"
          ? frame.result
          : !frame.event && frame.status
            ? frame
            : null;
      if (!result || typeof result !== "object") continue;
      if (
        result.error ||
        (typeof result.status === "string" &&
          /^(error|failed|failure|cancelled|canceled)$/i.test(result.status))
      )
        return errorResult(result.error || result.status);
      terminal = result;
    }
    if (
      !incomplete &&
      terminal?.status === "SUCCESS" &&
      typeof terminal.response === "string" && terminal.response.trim()
    )
      return {
        outcome: "success",
        resultText: redact(terminal.response),
        error: null,
      };
  } else if (["qwen", "kimi", "deepseek", "deepseek-harness"].includes(engineId)) {
    const failure = frames.findLast((f) => f.type === "error" || f.status === "error" ||
      (f.type === "result" && (f.is_error || (typeof f.subtype === "string" && f.subtype.startsWith("error")))));
    if (failure) return errorResult(failure.error || failure.message || failure.result || failure.subtype);
    if (incomplete || exitCode !== 0) return unknown();
    let answer;
    if (engineId === "qwen" && terminal?.type === "result" && terminal.subtype === "success" &&
        terminal.is_error === false && (!terminal.terminal_reason || terminal.terminal_reason === "completed"))
      answer = terminal.result;
    if (engineId === "kimi" && terminal?.type === "session.resume_hint" && typeof terminal.session_id === "string") {
      const message = frames.at(-2);
      if (message?.role === "assistant" && typeof message.content === "string" && !message.tool_calls &&
          !/^\w+ hook(?: blocked)?\n\n/i.test(message.content)) answer = message.content;
    }
    if (["deepseek", "deepseek-harness"].includes(engineId) && terminal?.type === "final") {
      if (terminal.reason?.kind && terminal.reason.kind !== "completed")
        return errorResult(terminal.reason.error || terminal.reason.kind);
      if (terminal.reason?.kind === "completed") answer = terminal.text;
    }
    if (typeof answer === "string" && answer.trim())
      return { outcome: "success", resultText: redact(answer), error: null };
  }
  return unknown();
}
module.exports = { analyzeProviderOutput, redact };
