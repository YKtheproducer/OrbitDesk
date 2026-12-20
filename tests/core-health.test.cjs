"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkEngineHealth } = require("../core/health.cjs");
const engine = (id = "codex") => ({ id, available: true, command: "provider", prefix: ["entry"], capabilities: { batch: true, interactive: true } });
const responses = (auth) => async (_command, args) => args.includes("--version") ? { stdout: "provider 1.2.3", stderr: "", code: 0 } : auth;

test("missing executable and timeout produce bounded status", async () => {
  const missing = await checkEngineHealth(engine(), { execImpl: async () => { throw Object.assign(new Error("secret"), { code: "ENOENT" }); } });
  assert.equal(missing.installed, false); assert.equal(missing.status, "missing");
  const timeout = await checkEngineHealth(engine(), { execImpl: async () => { throw Object.assign(new Error("secret"), { killed: true }); } });
  assert.equal(timeout.status, "error"); assert.equal(timeout.auth, "unknown"); assert.doesNotMatch(JSON.stringify(timeout), /secret/);
});

test("CLI logged-in and logged-out status, with no model invocation", async () => {
  for (const id of ["codex", "antigravity"]) {
    const calls = [];
    const run = async (command, args, options) => {
      calls.push({ command, args, options });
      return args.includes("--version") ? { stdout: "provider 1.2.3", code: 0 } : { stdout: "Logged in using ChatGPT", code: 0 };
    };
    const health = await checkEngineHealth(engine(id), { execImpl: run });
    assert.equal(health.auth, "authenticated"); assert.equal(health.status, "ready"); assert.equal(health.version, "1.2.3");
    assert.deepEqual(calls[1].args, ["entry", "login", id === "codex" ? "status" : "--status"]);
    assert.equal(calls[0].options.timeout, 8000); assert.equal(calls[0].options.maxBuffer, 65536);
    assert.equal(calls[0].options.env.NODE_OPTIONS, undefined);
    assert.equal(calls[0].options.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.ok(!Number.isNaN(Date.parse(health.checkedAt)));
    const out = await checkEngineHealth(engine(id), { execImpl: responses({ stderr: "Not logged in", code: 1 }) });
    assert.equal(out.auth, "missing"); assert.equal(out.status, "needs-login");
  }
});

test("credential failures are errors and never leak raw output", async () => {
  const secret = "example-person@example.test token=private";
  const health = await checkEngineHealth(engine(), { execImpl: responses({ stderr: `Not logged in: keyring access denied ${secret}`, code: 1 }) });
  assert.equal(health.auth, "unknown"); assert.equal(health.status, "error"); assert.doesNotMatch(JSON.stringify(health), /example-person|private/);
});

test("JSON status and malformed metadata do not leak data or imply success", async () => {
  const good = await checkEngineHealth(engine(), { execImpl: responses({ stdout: '{"authenticated":true,"email":"private@example.test"}', code: 0 }) });
  assert.equal(good.auth, "authenticated"); assert.doesNotMatch(JSON.stringify(good), /private/);
  const bad = await checkEngineHealth(engine(), { execImpl: responses({ stdout: '{"authenticated":true,"email":"private@example.test",', code: 0 }) });
  assert.equal(bad.status, "unknown"); assert.equal(bad.auth, "unknown"); assert.doesNotMatch(JSON.stringify(bad), /private/);
});

test("desktop installations alone do not establish a working CLI", async () => {
  const never = async () => { throw new Error("must not run"); };
  for (const id of ["kimi", "qwen", "deepseek"]) {
    const health = await checkEngineHealth({ id, desktopPath: "found" }, { execImpl: never });
    assert.equal(health.installed, false); assert.equal(health.status, "missing"); assert.equal(health.auth, "unknown");
  }
  assert.equal((await checkEngineHealth({ id: "kimi" }, { execImpl: never })).status, "missing");
  assert.equal((await checkEngineHealth({ id: "demo" }, { execImpl: never })).auth, "not-required");
});

test("installed provider checks only invoke version and distinguish local setup from authentication", async () => {
  for (const [id, status] of [["deepseek", "configured"], ["kimi", "needs-login"], ["qwen", "unknown"]]) {
    const called = [];
    const health = await checkEngineHealth(engine(id), {
      execImpl: async (_command, args) => {
        called.push(args);
        return { stdout: "2.10.0 private@example.test", code: 0 };
      },
      setupStatus: () => status,
    });
    assert.deepEqual(called, [["entry", "--version"]]);
    assert.equal(health.status, status);
    assert.equal(health.auth, status === "needs-login" ? "missing" : "unknown");
    assert.equal(health.version, "2.10.0");
    assert.doesNotMatch(JSON.stringify(health), /private@example\.test/);
  }
});

test("node carrier uses controlled Electron environment", async () => {
  const e = { ...engine(), node: true };
  await checkEngineHealth(e, { execImpl: async (_c, args, options) => {
    assert.equal(options.env.ELECTRON_RUN_AS_NODE, "1");
    return args.includes("--version") ? { stdout: "1.2.3", code: 0 } : { stdout: "authenticated", code: 0 };
  } });
});
