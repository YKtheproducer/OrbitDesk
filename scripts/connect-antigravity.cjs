"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { resolveEngine, providerEnvironment } = require("../core/engines.cjs");
const { checkEngineHealth } = require("../core/health.cjs");
const { runLiveCheck } = require("./antigravity-live-check.cjs");

async function main() {
  if (process.argv.includes("--help")) {
    console.log("Antigravity bağlantısı: resmî CLI ile giriş yapar ve tek bir sentetik dosya okuma testi çalıştırır. Kullanım: connect-antigravity.cjs [--help]");
    return;
  }
  const reportPath = path.resolve(process.env.ORBITDESK_ANTIGRAVITY_RECEIPT || path.join(process.cwd(), "antigravity-live-receipt.json"));
  const savePending = reason => fs.writeFileSync(reportPath, JSON.stringify({ schema: 1, provider: "antigravity", checkedAt: new Date().toISOString(), modelResponded: false, workflowVerified: false, reason }, null, 2), "utf8");
  try {
    const engine = resolveEngine("antigravity");
    let health = await checkEngineHealth(engine);
    if (health.status === "needs-login") {
      console.log("Antigravity resmî giriş ekranı açılıyor. Google hesabınızla giriş yapın.");
      const login = spawnSync(engine.command, [...(engine.prefix || []), "login"], { stdio: "inherit", shell: false, env: providerEnvironment(engine) });
      if (login.error || login.status !== 0) { savePending("login-incomplete"); console.log("Giriş tamamlanamadı."); process.exitCode = 2; return; }
      health = await checkEngineHealth(engine);
    }
    if (health.status !== "ready") { savePending(`preflight-${health.status}`); console.log("CLI oturumu doğrulanamadı. Model isteği gönderilmedi."); process.exitCode = 2; return; }
    console.log("Bağlantı sınanıyor: tek bir sentetik dosya okuma isteği gönderilecek.");
    const result = await runLiveCheck({ reportPath });
    console.log(result.workflowVerified ? "BAŞARILI: dosya okuma ve sonuç doğrulandı." : `DOĞRULANMADI: ${result.reason}`);
    console.log(`Rapor: ${reportPath}`);
    if (!result.workflowVerified) process.exitCode = 2;
  } catch {
    try { savePending("helper-error"); } catch {}
    console.error("Bağlantı testi tamamlanamadı. Rapor konumunu ve CLI kurulumunu kontrol edin.");
    process.exitCode = 1;
  }
}
if (require.main === module) main();
module.exports = { main };
