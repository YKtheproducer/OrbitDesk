"use strict";
const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const vite = spawn(
  process.execPath,
  [
    path.join(
      path.dirname(require.resolve("vite/package.json")),
      "bin",
      "vite.js",
    ),
  ],
  { cwd: root, stdio: "inherit", windowsHide: true },
);
let desktop;
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  desktop?.kill();
  vite.kill();
};
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, stop);
vite.on("error", (error) => {
  console.error(error.message);
  stop();
  process.exitCode = 1;
});
const started = Date.now();
function waitForServer() {
  if (stopping) return;
  const request = http.get("http://127.0.0.1:5173", (response) => {
    response.resume();
    const env = { ...process.env, ORBITDESK_DEV_URL: "http://127.0.0.1:5173" };
    delete env.ELECTRON_RUN_AS_NODE;
    desktop = spawn(require("electron"), ["."], {
      cwd: root,
      env,
      stdio: "inherit",
      windowsHide: true,
    });
    desktop.on("exit", (code) => {
      stop();
      process.exitCode = code || 0;
    });
    desktop.on("error", (error) => {
      console.error(error.message);
      stop();
      process.exitCode = 1;
    });
  });
  request.on("error", () => {
    if (Date.now() - started > 30000) {
      console.error("Geliştirme sunucusu başlamadı.");
      stop();
      process.exitCode = 1;
    } else setTimeout(waitForServer, 350);
  });
}
waitForServer();
