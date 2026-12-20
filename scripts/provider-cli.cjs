"use strict";
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { resolveEngine, providerEnvironment } = require("../core/engines.cjs");

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === "batch-kimi") {
    const [entry, ...flags] = args;
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    process.argv = [process.execPath, entry, ...flags, Buffer.concat(chunks).toString("utf8")];
    await import(pathToFileURL(entry).href);
    return;
  }
  if (!["qwen", "kimi"].includes(mode)) throw new Error("Geçersiz CLI seçimi.");
  const engine = resolveEngine(mode);
  if (!engine.available) throw new Error(`${engine.label} CLI bulunamadı.`);
  if (mode === "kimi" && args[0]) engine.kimiHome = args[0];
  if (mode === "qwen") console.info("Qwen Code açıldığında /auth komutunu girin.");
  const flags = mode === "kimi" ? ["login"] : ["--safe-mode", "--approval-mode", "plan"];
  const run = spawnSync(engine.command, [...engine.prefix, ...flags], {
    stdio: "inherit",
    shell: false,
    env: providerEnvironment(engine),
  });
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
