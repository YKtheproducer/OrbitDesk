"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path").win32;
const { createInstalledAppsLocator } = require("../core/installed-apps.cjs");
const home = "C:\\Users\\Test";
const local = path.join(home, "AppData", "Local");
function fixture(files, queryRegistrations, now) {
  const checks = [];
  const fsImpl = { statSync(file) { checks.push(file); if (!files.has(file.toLowerCase())) throw new Error("missing"); return { isFile: () => true }; } };
  return { locator: createInstalledAppsLocator({ home, env: { LOCALAPPDATA: local, CODEX_APP_RUNTIME_CLI_PATH: "C:\\bad\\codex.exe" }, platform: "win32", fsImpl, queryRegistrations, now }), checks };
}
const files = (...names) => new Set(names.map((name) => name.toLowerCase()));
test("registered package resolves and refresh finds an updated installation", () => {
  const old = "C:\\Program Files\\WindowsApps\\OpenAI.Codex_1";
  const current = "C:\\Program Files\\WindowsApps\\OpenAI.Codex_2";
  let location = old, calls = 0, clock = 0;
  const present = files(path.join(old, "app", "ChatGPT.exe"), path.join(old, "app", "resources", "codex.exe"), path.join(current, "app", "Codex.exe"), path.join(current, "app", "resources", "codex.exe"));
  const { locator, checks } = fixture(present, () => { calls++; return [{ id: "codex", installLocation: location }]; }, () => clock);
  assert.deepEqual(locator.resolve("codex"), { desktopPath: path.join(old, "app", "ChatGPT.exe"), cliPath: path.join(old, "app", "resources", "codex.exe") });
  location = current;
  assert.equal(locator.resolve("codex").desktopPath, path.join(old, "app", "ChatGPT.exe"));
  locator.refresh();
  assert.deepEqual(locator.resolve("codex"), { desktopPath: path.join(current, "app", "Codex.exe"), cliPath: path.join(current, "app", "resources", "codex.exe") });
  assert.equal(calls, 2);
  clock = 60000; locator.resolve("codex"); assert.equal(calls, 3);
  assert.ok(checks.every((name) => !/\.lnk|Desktop|Start Menu/i.test(name)));
});
test("unavailable registry and negative results are cached, while fixed paths work", () => {
  let calls = 0;
  const cli = path.join(home, ".local", "bin", "codex.exe");
  const { locator } = fixture(files(cli), () => { calls++; throw new Error("Access denied"); }, () => 1);
  assert.equal(locator.resolve("codex").cliPath, cli);
  assert.equal(locator.resolve("qwen").desktopPath, null);
  assert.equal(calls, 1);
  locator.refresh(); locator.resolve("qwen"); assert.equal(calls, 2);
});
test("icons require an absolute executable without arguments; shortcuts are ignored", () => {
  const exe = "C:\\Apps\\Qwen\\Qwen.exe";
  const { locator, checks } = fixture(files(exe), () => [
    { id: "qwen", installLocation: "C:\\Apps\\bad.lnk", displayIcon: '"C:\\Apps\\Qwen\\Qwen.exe" --bad' },
    { id: "qwen", displayIcon: `"${exe}",-1` },
    { id: "kimi", displayIcon: "C:\\Apps\\bad.lnk" },
  ], () => 1);
  assert.equal(locator.resolve("qwen").desktopPath, exe);
  assert.equal(locator.resolve("kimi").desktopPath, null);
  assert.ok(checks.every((name) => !/\.lnk/i.test(name)));
});
test("WindowsApps fallback chooses newest valid package and caches enumeration", () => {
  const root = "C:\\Program Files\\WindowsApps";
  const old = "OpenAI.Codex_1.9.0.0_x64__2p2nqsd0c76g0";
  const newest = "OpenAI.Codex_1.10.0.0_x64__2p2nqsd0c76g0";
  const incomplete = "OpenAI.Codex_2.0.0.0_x64__2p2nqsd0c76g0";
  const desktop = path.join(root, newest, "app", "ChatGPT.exe");
  const cli = path.join(root, newest, "app", "resources", "codex.exe");
  const present = files(desktop, cli, path.join(root, incomplete, "app", "ChatGPT.exe"), path.join(root, old, "app", "ChatGPT.exe"), path.join(root, old, "app", "resources", "codex.exe"));
  let opens = 0;
  const fsImpl = {
    statSync(file) { if (!present.has(file.toLowerCase())) throw Error("missing"); return { isFile: () => true }; },
    opendirSync(dir) {
      assert.equal(dir, root); opens++;
      const entries = [old, newest, incomplete, "OpenAI.Codex_9.0.0.0_x64__other"].map(name => ({ name, isDirectory: () => true }));
      return { readSync: () => entries.shift() || null, closeSync() {} };
    },
  };
  const locator = createInstalledAppsLocator({ home, env: { ProgramFiles: "C:\\Program Files", LOCALAPPDATA: local }, platform: "win32", fsImpl, queryRegistrations: () => [], now: () => 1 });
  assert.deepEqual(locator.resolve("codex"), { desktopPath: desktop, cliPath: cli });
  locator.resolve("codex"); assert.equal(opens, 1);
  locator.refresh(); locator.resolve("codex"); assert.equal(opens, 2);
});
test("WindowsApps access denied does not prevent fixed CLI discovery", () => {
  const cli = path.join(home, ".local", "bin", "codex.exe");
  const fsImpl = { statSync(file) { if (file !== cli) throw Error("missing"); return { isFile: () => true }; }, opendirSync() { throw Error("Access denied"); } };
  const locator = createInstalledAppsLocator({ home, env: {}, platform: "win32", fsImpl, queryRegistrations: () => [] });
  assert.deepEqual(locator.resolve("codex"), { desktopPath: null, cliPath: cli });
});
