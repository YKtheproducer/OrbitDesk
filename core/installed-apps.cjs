"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

// This fixed script only reads known uninstall keys and the Codex package registration.
const REGISTRATION_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$results = @()
$keys = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
foreach ($entry in @(Get-ItemProperty $keys)) {
  $id = switch -Regex ($entry.DisplayName) {
    '^Antigravity(?:\s|$)' { 'antigravity'; break }
    '^DeepSeek Harness(?:\s|$)' { 'deepseek'; break }
    '^Qwen(?:\s|$)' { 'qwen'; break }
    '^Kimi(?:\s|$)' { 'kimi'; break }
    '^(?:ChatGPT|Codex)(?:\s|$)' { 'codex'; break }
    default { $null }
  }
  if ($id) { $results += [pscustomobject]@{id=$id;installLocation=$entry.InstallLocation;displayIcon=$entry.DisplayIcon} }
}
foreach ($package in @(Get-AppxPackage -Name 'OpenAI.Codex')) {
  if ($package.InstallLocation) { $results = @([pscustomobject]@{id='codex';installLocation=$package.InstallLocation}) + $results }
}
ConvertTo-Json -InputObject @($results) -Compress -Depth 3
`;

function queryWindowsRegistrations(env) {
  const shell = path.join(
    env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  try {
    const output = execFileSync(
      shell,
      ["-NoProfile", "-NonInteractive", "-Command", REGISTRATION_SCRIPT],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 5000,
        maxBuffer: 128 * 1024,
      },
    );
    const data = JSON.parse(output);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function createInstalledAppsLocator({
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
  fsImpl = fs,
  queryRegistrations,
  now = Date.now,
} = {}) {
  const p = platform === "win32" ? path.win32 : path;
  const ids = new Set(["codex", "antigravity", "deepseek", "qwen", "kimi"]);
  const names = {
    codex: ["ChatGPT.exe", "Codex.exe"],
    antigravity: ["Antigravity.exe"],
    deepseek: ["DeepSeek Harness.exe"],
    qwen: ["Qwen.exe"],
    kimi: ["Kimi.exe"],
  };
  let records = null,
    fetchedAt = 0;
  let packageCache = null, packageFetchedAt = 0;
  const validPath = (value) =>
    typeof value === "string" &&
    p.isAbsolute(value) &&
    !/^\\\\/.test(value) &&
    !/(?:^|[\\/])[^\\/]*\.lnk(?:[\\/]|$)/i.test(value) &&
    !/[\x00-\x1f"]/.test(value);
  const file = (value) => {
    if (!validPath(value) || !/\.exe$/i.test(value)) return false;
    try {
      return fsImpl.statSync(value).isFile();
    } catch {
      return false;
    }
  };
  const iconPath = (value) => {
    if (typeof value !== "string") return null;
    const match = value
      .trim()
      .match(/^(?:"([^"\r\n]+\.exe)"|([^"\r\n,]+\.exe))(?:,\s*-?\d+)?$/i);
    const candidate = match && (match[1] || match[2]);
    return candidate && file(candidate) ? candidate : null;
  };
  const registrations = () => {
    const time = now();
    if (records === null || time - fetchedAt >= 60000 || time < fetchedAt) {
      try {
        const data = (
          queryRegistrations ||
          (() => (platform === "win32" ? queryWindowsRegistrations(env) : []))
        )();
        records = Array.isArray(data) ? data : [];
      } catch {
        records = [];
      }
      fetchedAt = time;
    }
    return records;
  };
  const windowsAppsPackage = () => {
    const time = now();
    if (packageCache !== null && time >= packageFetchedAt && time - packageFetchedAt < 60000)
      return packageCache;
    packageFetchedAt = time;
    packageCache = {};
    if (platform !== "win32") return packageCache;
    const root = p.join(env.ProgramFiles || "C:\\Program Files", "WindowsApps");
    if (!validPath(root)) return packageCache;
    let dir;
    try {
      dir = fsImpl.opendirSync(root);
      const candidates = [];
      for (let i = 0; i < 4096; i++) {
        const entry = dir.readSync();
        if (!entry) break;
        if (entry.isDirectory() && /^OpenAI\.Codex_\d+(?:\.\d+){3}_[a-z0-9]+__2p2nqsd0c76g0$/i.test(entry.name))
          candidates.push(entry.name);
      }
      candidates.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const name of candidates) {
        const base = p.join(root, name, "app");
        const desktop = ["ChatGPT.exe", "Codex.exe"].map((n) => p.join(base, n)).find(file);
        const cli = p.join(base, "resources", "codex.exe");
        if (desktop && file(cli)) { packageCache = { desktopPath: desktop, cliPath: cli }; break; }
      }
    } catch {} finally {
      if (dir) { try { dir.closeSync(); } catch {} }
    }
    return packageCache;
  };
  function resolve(id) {
    if (!ids.has(id)) return { desktopPath: null, cliPath: null };
    const local = env.LOCALAPPDATA || p.join(home, "AppData", "Local");
    const programs = p.join(local, "Programs");
    const fixed = {
      codex: [
        p.join(programs, "OpenAI", "Codex"),
        p.join(local, "OpenAI", "Codex"),
      ],
      antigravity: [p.join(programs, "antigravity")],
      deepseek: [p.join(programs, "DeepSeek Harness")],
      qwen: [p.join(programs, "Qwen")],
      kimi: [p.join(programs, "Kimi")],
    };
    let desktopPath = null,
      cliPath = null;
    const scanDir = (dir) => {
      if (!validPath(dir)) return;
      const bases = id === "codex" ? [p.join(dir, "app"), dir] : [dir];
      for (const base of bases) {
        if (!desktopPath)
          desktopPath =
            names[id].map((name) => p.join(base, name)).find(file) || null;
        if (id === "codex" && !cliPath)
          cliPath =
            [
              p.join(base, "resources", "codex.exe"),
              p.join(base, "bin", "codex.exe"),
            ].find(file) || null;
      }
    };
    for (const record of registrations()) {
      if (!record || record.id !== id) continue;
      scanDir(record.installLocation);
      if (!desktopPath) desktopPath = iconPath(record.displayIcon);
    }
    if (id === "codex" && (!desktopPath || !cliPath)) {
      const pkg = windowsAppsPackage();
      if (!desktopPath && pkg.desktopPath && file(pkg.desktopPath)) desktopPath = pkg.desktopPath;
      if (!cliPath && pkg.cliPath && file(pkg.cliPath)) cliPath = pkg.cliPath;
    }
    const realLocal = p.join(home, "AppData", "Local");
    const realPrograms = p.join(realLocal, "Programs");
    const realFixed = {
      codex: [
        p.join(realPrograms, "OpenAI", "Codex"),
        p.join(realLocal, "OpenAI", "Codex"),
      ],
      antigravity: [p.join(realPrograms, "antigravity")],
      deepseek: [p.join(realPrograms, "DeepSeek Harness")],
      qwen: [p.join(realPrograms, "Qwen")],
      kimi: [p.join(realPrograms, "Kimi")],
    };
    for (const dir of [...fixed[id], ...realFixed[id]]) scanDir(dir);
    if (!cliPath && id === "antigravity")
      cliPath = [p.join(realLocal, "agy", "bin", "agy.exe")].find(file) || null;
    if (!cliPath && id === "codex") {
      cliPath =
        [
          p.join(home, ".local", "bin", "codex.exe"),
          p.join(local, "OpenAI", "Codex", "bin", "codex.exe"),
        ].find(file) || null;
    }
    if (!cliPath && id === "antigravity")
      cliPath = [p.join(local, "agy", "bin", "agy.exe")].find(file) || null;
    return { desktopPath, cliPath };
  }
  return {
    resolve,
    refresh() {
      records = null;
      packageCache = null;
    },
  };
}
const installedApps = createInstalledAppsLocator();
module.exports = { createInstalledAppsLocator, installedApps };
