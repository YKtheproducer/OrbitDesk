"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const target = path.join(root, "node_modules", "orbitdesk-providers");
fs.mkdirSync(target, { recursive: true });
for (const file of ["package.json", "package-lock.json"])
  fs.copyFileSync(path.join(root, "providers", file), path.join(target, file));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const result = process.platform === "win32"
  ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", 'npm.cmd ci --ignore-scripts --no-audit --no-fund'], { cwd: target, stdio: "inherit" })
  : spawnSync(npm, ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: target, stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
