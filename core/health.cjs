"use strict";
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { providerEnvironment, setupCommand } = require("./engines.cjs");

const providerDetails = {
  deepseek: {
    install: "DeepSeek Harness CLI bulunamadı. Resmî DeepSeek Harness uygulamasını veya dsh CLI aracını kurun.",
    login: "DeepSeek başsız profili için DEEPSEEK_API_KEY ortam değişkenini OrbitDesk dışında ayarlayıp uygulamayı yeniden açın.",
  },
  qwen: {
    install: "Qwen Code CLI bulunamadı. Yönetilen kurulumu PowerShell komutuyla yükleyebilirsiniz.",
    login: "PowerShell komutunu çalıştırın ve Qwen Code içinde /auth ile hesabınızı ya da sağlayıcı anahtarınızı yapılandırın.",
  },
  kimi: {
    install: "Kimi Code CLI bulunamadı. Yönetilen kurulumu PowerShell komutuyla yükleyebilirsiniz.",
    login: "PowerShell komutunu çalıştırın ve açılan doğrulama akışında Kimi Code hesabınızla giriş yapın.",
  },
};

function inspectSetup(id, env) {
  const present = (key) => Boolean(env[key]);
  const exists = (file) => {
    try { return fs.statSync(file).isFile(); } catch { return false; }
  };
  const home = os.homedir();
  if (id === "deepseek") {
    if (present("DEEPSEEK_API_KEY")) return "configured";
    const root = env.DSH_HOME || path.join(home, ".dsh");
    if (exists(path.join(root, ".env")) || exists(path.join(root, "cordis.patch.yml"))) return "unknown";
    return "needs-login";
  }
  if (id === "qwen") {
    if (["QWENCLOUD_API_KEY", "QWENCLOUD_TOKEN_PLAN_API_KEY", "BAILIAN_CODING_PLAN_API_KEY", "BAILIAN_TOKEN_PLAN_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"].some(present) ||
        (present("OPENAI_API_KEY") && present("OPENAI_MODEL") && present("OPENAI_BASE_URL")))
      return "configured";
    const root = env.QWEN_HOME || path.join(home, ".qwen");
    return present("GOOGLE_GENAI_USE_VERTEXAI") || exists(path.join(root, "settings.json")) ? "unknown" : "needs-login";
  }
  const root = env.KIMI_CODE_HOME || path.join(home, ".kimi-code");
  const credentials = path.join(root, "credentials");
  try {
    const entries = fs.readdirSync(credentials, { withFileTypes: true });
    if (entries.some((entry) => entry.isFile() && entry.name.endsWith(".json"))) return "configured";
  } catch {}
  return exists(path.join(root, "config.toml")) ? "unknown" : "needs-login";
}

// execImpl(command, args, options) resolves { stdout, stderr, code }; it may
// reject with an execFile-style error. No provider output is returned to callers.
function runFile(command, args, options) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout, stderr) => {
      if (
        error &&
        (error.code === "ENOENT" ||
          error.killed ||
          error.code === "ETIMEDOUT" ||
          error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
      ) {
        reject(error);
        return;
      }
      resolve({
        stdout,
        stderr,
        code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
      });
    });
  });
}

function classifyAuth(result) {
  const raw = `${result.stdout || ""}\n${result.stderr || ""}`;
  // Permission/keychain failures must win over any misleading signed-out text.
  if (
    /key(?:ring|chain)|credential (?:store|manager)|access (?:is )?denied|permission denied|operation not permitted/i.test(
      raw,
    )
  )
    return "error";
  try {
    const parsed = JSON.parse(String(result.stdout || ""));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      if (parsed.authenticated === false || parsed.loggedIn === false)
        return "missing";
      if (
        (parsed.authenticated === true || parsed.loggedIn === true) &&
        (result.code ?? 0) === 0
      )
        return "authenticated";
      return (result.code ?? 0) === 0 ? "unknown" : "error";
    }
  } catch {
    // Malformed JSON keys or metadata do not establish authentication.
    if (/^\s*[\[{]/.test(String(result.stdout || ""))) return "unknown";
  }
  if (
    /\b(?:not logged in|not signed in|logged out|signed out|unauthenticated|login required|not authenticated)\b/i.test(
      raw,
    )
  )
    return "missing";
  if (
    (result.code ?? 0) === 0 &&
    /\b(?:logged in|signed in|authenticated)\b/i.test(raw)
  )
    return "authenticated";
  return (result.code ?? 0) === 0 ? "unknown" : "error";
}

async function checkEngineHealth(engine, { execImpl = runFile, setupStatus = inspectSetup } = {}) {
  const checkedAt = new Date().toISOString();
  const details = providerDetails[engine.id];
  const result = (installed, version, auth, status, detail) => ({
    id: engine.id,
    installed,
    version,
    auth,
    status,
    detail,
    checkedAt,
    ...(details && { setupCommand: setupCommand(engine, installed && !engine.compatibilityIssue) }),
  });
  if (engine.id === "demo")
    return result(
      true,
      null,
      "not-required",
      "ready",
      "Demo için giriş gerekmez.",
    );
  if (!engine.available || !engine.command)
    return result(
      false,
      null,
      "unknown",
      "missing",
      details?.install || "Komut satırı uygulaması bulunamadı.",
    );
  if (!details && engine.id !== "codex" && engine.id !== "antigravity")
    return result(
      true,
      null,
      "unknown",
      "unknown",
      "Bu motor için oturum kontrolü desteklenmiyor.",
    );
  const env = providerEnvironment(engine);
  const options = {
    env,
    timeout: 8000,
    maxBuffer: 64 * 1024,
    windowsHide: true,
    encoding: "utf8",
  };
  const prefix = Array.isArray(engine.prefix) ? engine.prefix : [];
  let version = null;
  try {
    const probe = await execImpl(
      engine.command,
      [...prefix, "--version"],
      options,
    );
    if ((probe.code ?? 0) !== 0)
      return result(
        true,
        null,
        "unknown",
        "error",
        "Sürüm kontrolü başarısız oldu.",
      );
    // Only a bounded version number leaves the process; no arbitrary CLI output.
    const match = String(probe.stdout || "").match(
      /\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/,
    );
    if (match) version = match[0].slice(0, 80);
    if (details) {
      if (engine.compatibilityIssue)
        return result(true, version, "unknown", "error", engine.compatibilityIssue);
      const status = setupStatus(engine.id, env);
      if (status === "configured")
        return result(true, version, "unknown", status, "CLI için yerel kurulum bilgisi bulundu. Sağlayıcı erişimi doğrulanmadı.");
      if (status === "unknown")
        return result(true, version, "unknown", status, `CLI oturum durumu belirlenemedi. ${details.login}`);
      return result(true, version, "missing", "needs-login", details.login);
    }
    const args =
      engine.id === "codex" ? ["login", "status"] : ["login", "--status"];
    const auth = classifyAuth(
      await execImpl(engine.command, [...prefix, ...args], options),
    );
    if (auth === "authenticated")
      return result(
        true,
        version,
        auth,
        "ready",
        "CLI oturumu doğrulandı; model erişimi test edilmedi.",
      );
    if (auth === "missing")
      return result(
        true,
        version,
        auth,
        "needs-login",
        "CLI oturumu bulunamadı.",
      );
    if (auth === "error")
      return result(
        true,
        version,
        "unknown",
        "error",
        "Oturum durumu kontrol edilemedi.",
      );
    return result(
      true,
      version,
      "unknown",
      "unknown",
      "CLI oturum durumu belirlenemedi.",
    );
  } catch (error) {
    if (error && error.code === "ENOENT")
      return result(
        false,
        null,
        "unknown",
        "missing",
        details?.install || "Komut satırı uygulaması bulunamadı.",
      );
    if (error && (error.killed || error.code === "ETIMEDOUT"))
      return result(
        true,
        version,
        "unknown",
        "error",
        "Sağlık kontrolü zaman aşımına uğradı.",
      );
    return result(
      true,
      version,
      "unknown",
      "error",
      "Sağlık kontrolü başarısız oldu.",
    );
  }
}
module.exports = { checkEngineHealth };
