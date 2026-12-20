"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { OrbitService } = require("../core/service.cjs");
const { resolveEngine } = require("../core/engines.cjs");
const { checkEngineHealth } = require("../core/health.cjs");

function hasFixtureRead(output, fixtureContents, provider) {
  if (provider !== "kimi" || !fixtureContents) return false;
  const calls = new Set();
  for (const line of String(output || "").split(/\r?\n/)) {
    try {
      const frame = JSON.parse(line);
      for (const call of frame.tool_calls || []) {
        if (/^(?:Read|ReadFile|read_file)$/i.test(call.function?.name || "") && /fixture\.json/i.test(call.function?.arguments || "")) calls.add(call.id);
      }
      if (frame.role === "tool" && calls.has(frame.tool_call_id) && typeof frame.content === "string" && frame.content.includes(fixtureContents)) return true;
    } catch {}
  }
  return false;
}

function assessResult(run, expected, unchanged, { fixtureContents, provider = "kimi" } = {}) {
  const answerMatched = typeof run.resultText === "string" && run.resultText.trim() === expected;
  const modelResponded = typeof run.resultText === "string" && run.resultText.trim().length > 0;
  const text = `${run.output || ""}\n${run.error || ""}`;
  const toolReadVerified = hasFixtureRead(run.output, fixtureContents, provider);
  const blocker = /sandbox provisioning service|Failed to create unified exec process|sandbox setup|approval request failed/i.test(text) ? "windows-sandbox-blocked"
    : /usage limit|insufficient.quota|quota (?:exceeded|exhausted)|rate.limit|credits|HTTP.?429/i.test(text) ? "quota-or-rate-limit"
    : /unauthorized|not logged in|not signed in|invalid api.?key|authentication required/i.test(text) ? "authentication-required" : null;
  const workflowVerified = !blocker && run.status === "completed" && run.outcome === "success" && answerMatched && unchanged && toolReadVerified;
  const reason = workflowVerified ? null : blocker || (
    !unchanged ? "test-file-was-modified"
    : !toolReadVerified ? "file-tool-read-not-verified"
    : "task-result-not-verified");
  return { modelResponded, answerMatched, toolReadVerified, testFileUnchanged: unchanged, workflowVerified, reason };
}

async function runLiveCheck({ provider = "kimi", reportPath = path.resolve("OrbitDesk-live-check.json"), timeoutMs = 120000 } = {}) {
  if (provider !== "kimi") throw new Error("Gerçek test yalnız doğrulanmış Codex veya Antigravity bağlayıcısında çalışır.");
  reportPath = path.resolve(reportPath);
  fs.accessSync(path.dirname(reportPath), fs.constants.W_OK);
  const home = path.join(process.env.APPDATA, "OrbitDesk", "data", "providers", "kimi");
  const engine = { ...resolveEngine(provider), kimiHome: home };
  const health = await checkEngineHealth(engine);
  const receipt = { schema: 1, provider, label: engine.label, checkedAt: new Date().toISOString(), auth: health.auth, cliVersion: health.version, modelResponded: false, workflowVerified: false, reason: null };
  const save = () => fs.writeFileSync(reportPath, JSON.stringify(receipt, null, 2), { encoding: "utf8", mode: 0o600 });
  if (health.status !== "configured") {
    receipt.reason = `preflight-${health.status}`; receipt.detail = health.detail; save(); return receipt;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "OrbitDeskLive-"));
  const project = path.join(root, "project"); fs.mkdirSync(project);
  const a = crypto.randomInt(1000, 9000), b = crypto.randomInt(1000, 9000);
  const fixture = path.join(project, "fixture.json");
  const fixtureContents = JSON.stringify({ a, b });
  fs.writeFileSync(fixture, fixtureContents);
  fs.writeFileSync(path.join(project, "AGENTS.md"), "Synthetic local read-only test. Read fixture.json. Do not modify files or use external tools/services. No user projects are involved.");
  execFileSync("git", ["init"], { cwd: project, windowsHide: true, stdio: "ignore" });
  const hash = () => crypto.createHash("sha256").update(fs.readFileSync(fixture)).digest("hex");
  const original = hash();
  const service = new OrbitService({ dataDir: path.join(root, "data"), workspacePath: project, engineResolver: (id, options) => ({ ...resolveEngine(id, options), ...(id === "kimi" ? { kimiHome: home } : {}) }) });
  try {
    await service.initialize();
    const agent = service.createAgent({ name: `${engine.label} bağlantı testi`, engine: provider, accessMode: "read-only" });
    const projectId = service.snapshot().projects[0].id;
    const task = service.createTask({ title: "Read fixture.json locally and calculate a+b", description: "Use a local read tool to inspect fixture.json. Respond with exactly ORBITDESK_LIVE_OK:<sum>, replacing <sum> with the numeric sum of the file's a and b. Do not guess, modify files or use network tools.", projectId, agentId: agent.id });
    const started = service.runTask({ id: task.id });
    if (!started.id) throw new Error("Test oturumu başlatılamadı.");
    const end = Date.now() + timeoutMs;
    let run;
    do { run = service.snapshot().runs.find(r => r.id === started.id); if (run.status !== "running") break; await new Promise(resolve => setTimeout(resolve, 500)); } while (Date.now() < end);
    if (run.status === "running") { await service.stopRun({ id: run.id }); run = service.snapshot().runs.find(r => r.id === started.id); receipt.timedOut = true; }
    let unchanged = false;
    try { unchanged = hash() === original; } catch (error) { if (error.code !== "ENOENT") throw error; }
    Object.assign(receipt, assessResult(run, `ORBITDESK_LIVE_OK:${a + b}`, unchanged, { fixtureContents, provider }), { exitCode: run.exitCode, recordedStatus: run.status, outcome: run.outcome, finishedAt: new Date().toISOString() });
    if (receipt.workflowVerified) receipt.answer = run.resultText.trim();
    save(); return receipt;
  } finally { await service.close(); }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes("--help")) { console.log("Kullanım: live-check.cjs [--provider kimi] [--report dosya.json]\nMevcut hesapla küçük bir model isteği yapar; yalnız sentetik geçici projeyi okutur. Ayarları veya sandbox korumasını değiştirmez."); }
  else {
    const value = (flag) => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
    const provider = value("--provider") || "kimi", reportPath = path.resolve(value("--report") || "OrbitDesk-live-check.json");
    console.log(`Gerçek test: ${provider}. Yalnız sentetik test projesi kullanılacak; mevcut hesaptan küçük bir model isteği yapılacak.`);
    runLiveCheck({ provider, reportPath }).then(result => {
      console.log(result.workflowVerified ? "BAŞARILI: gerçek model test dosyasını okuyup doğru sonucu verdi." : `DOĞRULANMADI: ${result.reason}.`);
      console.log(`Rapor: ${reportPath}`);
      process.exitCode = result.workflowVerified ? 0 : 2;
    }).catch(error => { console.error(`Test başlatılamadı: ${error.message}`); process.exitCode = 1; });
  }
}
module.exports = { assessResult, runLiveCheck };

