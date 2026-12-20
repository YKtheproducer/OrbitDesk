"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { installedApps } = require("./installed-apps.cjs");
const ENGINE_IDS = ["codex", "antigravity", "deepseek", "qwen", "kimi", "demo"];
const PROVIDER_PACKAGES = {
  dsh: "@deepseek-ai/dsh",
  qwen: "@qwen-code/qwen-code",
  kimi: "@moonshot-ai/kimi-code",
};
const MANAGED_VERSIONS = { qwen: "0.30.0", kimi: "2.10.0" };
// Qwen's safe mode ignores custom core allowlists. Its pinned release applies
// CLI exclusions before dispatch, so retain only the four reviewed file readers.
const QWEN_READ_ONLY_EXCLUSIONS = [
  "exec", "edit", "write_file", "zoom_image", "run_shell_command", "todo_write",
  "save_memory", "manage_memory", "search_memory", "agent", "skill", "exit_plan_mode",
  "enter_plan_mode", "web_fetch", "web_search", "image_gen", "lsp", "ask_user_question",
  "cron_create", "cron_list", "cron_delete", "autofix_pr", "loop_wakeup", "create_sub_session",
  "list_sub_sessions", "wait_sub_sessions", "list_agents", "task_stop", "task_create",
  "task_update", "task_list", "team_create", "team_delete", "team_plan_approval",
  "request_shutdown", "send_message", "structured_output", "monitor", "notebook_edit",
  "tool_call", "tool_search", "read_mcp_resource", "advisor", "enter_worktree", "exit_worktree",
  "workflow", "artifact", "record_artifact", "record_source", "report_findings", "get_goal",
  "update_goal", "omni_downsample_image", "omni_downscale_video", "omni_downsample_audio",
  "omni_extract_keyframes", "omni_extract_audio", "omni_clip_video", "omni_convert_image",
  "omni_transcribe_audio", "omni_clip_image", "omni_clip_audio", "omni_caption_image",
  "omni_caption_audio", "omni_ocr_image", "omni_understand_video_segments",
  "omni_recall_media_memory", "propose_goal", "display_image",
];
const ACCESS_MODES = ["read-only", "workspace-write"];
function fileExists(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}
function nodeExecutable() {
  if (process.platform !== "win32" && !process.versions.electron)
    return process.execPath;
  const file = path.resolve(
    __dirname,
    "..",
    "node_modules",
    "node-win-x64",
    "bin",
    "node.exe",
  );
  if (!fileExists(file))
    throw new Error(
      "Konsol Node çalışma zamanı eksik. Uygulama paketini yeniden hazırlayın.",
    );
  return file;
}
function physicalPath(file) {
  const unpacked = file.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  if (unpacked !== file && fs.existsSync(unpacked)) return unpacked;
  return file;
}
function npmCommand(id, modules) {
  const packageName = PROVIDER_PACKAGES[id];
  const folder = path.resolve(modules, packageName);
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8"));
    const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.[id];
    if (manifest.name !== packageName || typeof bin !== "string") return null;
    const entry = path.resolve(folder, bin);
    const relative = path.relative(folder, entry);
    if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) ||
        !/\.[cm]?js$/i.test(entry) || !fileExists(entry)) return null;
    return { path: entry, command: nodeExecutable(), prefix: [entry], runtimeVersion: manifest.version };
  } catch {
    return null;
  }
}
function findCommand(id, extra = []) {
  const dirs = [
    ...(process.env.PATH || "").split(path.delimiter),
    path.join(os.homedir(), ".local", "bin"),
    ...extra,
  ];
  const suffixes = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const dir of dirs)
    for (const suffix of suffixes) {
      if (!dir) continue;
      const candidate = path.resolve(dir.replace(/^"|"$/g, ""), id + suffix);
      if (!fileExists(candidate)) continue;
      if (suffix === ".cmd") {
        if (PROVIDER_PACKAGES[id]) {
          const located = npmCommand(id, path.join(dir, "node_modules"));
          if (located) return located;
          continue;
        }
        const parts =
          id === "codex"
            ? ["@openai", "codex", "bin", "codex.js"]
            : id === "claude"
              ? ["@anthropic-ai", "claude-code", "cli.js"]
              : null;
        if (!parts) continue;
        const entry = path.join(
          path.dirname(candidate),
          "node_modules",
          ...parts,
        );
        if (!fileExists(entry)) continue;
        return { path: candidate, command: nodeExecutable(), prefix: [entry] };
      }
      return { path: candidate, command: candidate, prefix: [] };
    }
  return null;
}
function findProviderCommand(id, extra = []) {
  const managed = physicalPath(path.resolve(__dirname, "..", "node_modules", "orbitdesk-providers", "node_modules"));
  const global = process.env.APPDATA && path.join(process.env.APPDATA, "npm", "node_modules");
  return npmCommand(id, managed) || (global && npmCommand(id, global)) || findCommand(id, extra);
}
function resolveEngine(id, { dataDir } = {}) {
  const labels = {
    demo: "Demo motoru",
    codex: "ChatGPT / Codex",
    antigravity: "Antigravity",
    deepseek: "DeepSeek Harness",
    qwen: "Qwen Code",
    kimi: "Kimi Code",
    claude: "Claude (eski bağlayıcı)",
  };
  let command = null,
    desktopPath = null,
    capabilities = { batch: false, interactive: false },
    compatibilityIssue;
  if (id === "demo")
    return {
      id,
      label: labels[id],
      available: true,
      path: null,
      command: nodeExecutable(),
      prefix: [],
      desktopPath: null,
      capabilities: { batch: true, interactive: true },
    };
  if (id === "codex") {
    const located = installedApps.resolve(id);
    command = located.cliPath
      ? { path: located.cliPath, command: located.cliPath, prefix: [] }
      : findCommand("codex", [
          path.join(
            os.homedir(),
            "AppData",
            "Local",
            "Programs",
            "OpenAI",
            "Codex",
            "bin",
          ),
        ]);
    desktopPath = located.desktopPath;
    capabilities = { batch: true, interactive: true };
  } else if (id === "antigravity") {
    command = findCommand("agy", [
      path.join(os.homedir(), "AppData", "Local", "agy", "bin"),
    ]);
    const located = installedApps.resolve(id);
    if (located.cliPath)
      command = { path: located.cliPath, command: located.cliPath, prefix: [] };
    desktopPath = located.desktopPath;
    capabilities = { batch: true, interactive: true };
  } else if (id === "deepseek") {
    desktopPath = installedApps.resolve(id).desktopPath;
    command = findProviderCommand("dsh");
    const entry =
      desktopPath &&
      path.join(
        path.dirname(desktopPath),
        "resources",
        "app.asar",
        "dsh",
        "node_modules",
        "@deepseek-ai",
        "dsh-desktop-host",
        "lib",
        "cli.js",
      );
    const wrapper =
      desktopPath &&
      path.join(
        path.dirname(desktopPath),
        "resources",
        "runtime",
        "cli",
        "bin",
        "dsh.cmd",
      );
    if (!command && wrapper && fileExists(wrapper))
      command = {
        path: wrapper,
        command: desktopPath,
        prefix: ["--expose-internals", entry],
        node: true,
      };
    capabilities = { batch: true, interactive: false, batchModes: [...ACCESS_MODES], interactiveModes: [], modelOverride: false };
  } else if (id === "qwen" || id === "kimi") {
    desktopPath = installedApps.resolve(id).desktopPath;
    const home = os.homedir();
    const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    command = findProviderCommand(id, id === "qwen"
      ? [path.join(local, "qwen-code", "bin")]
      : [path.join(home, ".kimi-code", "bin")]);
    if (command?.command === desktopPath) command = null;
    if (id === "qwen" && command && command.runtimeVersion !== MANAGED_VERSIONS.qwen)
      compatibilityIssue = `Qwen Code okuma ilkesi için yönetilen ${MANAGED_VERSIONS.qwen} CLI sürümünü kurun.`;
    const modes = compatibilityIssue ? [] : ["read-only"];
    capabilities = { batch: !compatibilityIssue, interactive: !compatibilityIssue, batchModes: modes, interactiveModes: modes, modelOverride: true };
  } else if (id === "claude") {
    command = findCommand("claude");
    capabilities = { batch: true, interactive: true };
  }
  return {
    id,
    label: labels[id] || id,
    available: !!command,
    path: command?.path || null,
    desktopPath,
    capabilities,
    compatibilityIssue,
    ...(id === "kimi" && dataDir && { kimiHome: path.join(dataDir, "providers", "kimi") }),
    ...(command || {}),
  };
}
function providerHelper() {
  return physicalPath(path.resolve(__dirname, "..", "scripts", "provider-cli.cjs"));
}
function setupCommand(engine, installed = true) {
  const { id, kimiHome } = engine;
  if (id !== "qwen" && id !== "kimi") return undefined;
  const prefix = physicalPath(path.resolve(__dirname, "..", "node_modules", "orbitdesk-providers"));
  const parts = installed ? [nodeExecutable(), providerHelper(), id, ...(kimiHome ? [kimiHome] : [])] : [
    process.platform === "win32" ? "npm.cmd" : "npm", "install", "--prefix", prefix, "--save-exact", "--no-audit", "--no-fund", `${PROVIDER_PACKAGES[id]}@${MANAGED_VERSIONS[id]}`,
  ];
  if (process.platform === "win32")
    return `& ${parts.map((part) => `'${part.replace(/'/g, "''")}'`).join(" ")}`;
  return parts.map((part) => `'${part.replace(/'/g, "'\\''")}'`).join(" ");
}
function providerEnvironment(engine) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (
      [
        "NODE_OPTIONS",
        "NODE_PATH",
        "ELECTRON_RUN_AS_NODE",
        "ORBITDESK_DEV_URL",
      ].includes(name.toUpperCase()) ||
      name.toUpperCase().startsWith("ORBITDESK_TEST_")
    )
      delete env[name];
  }
  if (engine?.node) env.ELECTRON_RUN_AS_NODE = "1";
  if (engine?.kimiHome) {
    for (const name of Object.keys(env)) {
      if (name.toUpperCase() === "KIMI_CODE_HOME") delete env[name];
    }
    env.KIMI_CODE_HOME = engine.kimiHome;
  }
  return env;
}
function validateAccess(engine, agent, surface) {
  const mode = agent.accessMode || "read-only";
  if (!ACCESS_MODES.includes(mode)) throw new Error("Geçersiz çalışma izni.");
  if (engine.compatibilityIssue) throw new Error(engine.compatibilityIssue);
  const modes = engine.capabilities?.[`${surface}Modes`];
  if (engine.capabilities?.[surface] === false || (modes && !modes.includes(mode))) {
    const action = surface === "batch" ? "görev çalıştırmayı" : "etkileşimli terminali";
    throw new Error(`${engine.label || engine.id} bu çalışma izniyle ${action} desteklemiyor.`);
  }
  if (agent.model && engine.capabilities?.modelOverride === false)
    throw new Error(`${engine.label || engine.id} için modeli kendi CLI yapılandırmasında seçin.`);
  return mode;
}
function providerFlags(engine, model, mode, projectPath) {
  if (engine.id === "deepseek")
    return ["--profile", "headless", "--json", "--permission-mode", mode, "--approval-policy", "never", "-"];
  if (engine.id === "qwen") {
    if (mode !== "read-only") throw new Error("Qwen Code için yalnızca okuma izni kullanılabilir.");
    if (engine.runtimeVersion !== MANAGED_VERSIONS.qwen)
      throw new Error(`Qwen Code okuma ilkesi için desteklenen CLI sürümü ${MANAGED_VERSIONS.qwen}.`);
    const args = ["--safe-mode", "--advisor", "off", "--approval-mode", "plan", "--exclude-tools", ...QWEN_READ_ONLY_EXCLUSIONS];
    if (model) args.push("--model", model);
    return args;
  }
  if (mode !== "read-only") throw new Error("Kimi Code için yalnızca okuma izni kullanılabilir.");
  const file = physicalPath(path.join(__dirname, "kimi-read-only.md"));
  if (!fileExists(file)) throw new Error("Kimi Code okuma ilkesi bulunamadı.");
  return ["--agent-file", file, ...(projectPath ? ["--add-dir", projectPath] : []), ...(model ? ["--model", model] : [])];
}
function launchSpec(engine, agent, task, projectPath) {
  const env = providerEnvironment(engine);
  const mode = validateAccess(engine, agent, "batch");
  const prompt = `${task.title}\n\n${task.description || ""}`;
  if (engine.id === "demo") {
    let worker = path.resolve(__dirname, "..", "scripts", "demo-worker.cjs");
    const unpacked = worker.replace("app.asar", "app.asar.unpacked");
    if (fileExists(unpacked)) worker = unpacked;
    return {
      command: nodeExecutable(),
      args: [worker],
      env,
      input: JSON.stringify({
        title: task.title,
        description: task.description,
      }),
    };
  }
  const args = [...(engine.prefix || [])];
  if (engine.id === "codex")
    args.push(
      "exec",
      "--json",
      "--sandbox",
      mode,
      ...(agent.model ? ["--model", agent.model] : []),
      "-",
    );
  else if (engine.id === "antigravity") {
    args.push(
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--mode",
      mode === "workspace-write" ? "accept-edits" : "plan",
      "--sandbox",
      ...(agent.model ? ["--model", agent.model] : []),
    );
    return {
      command: engine.command,
      args,
      env,
      input:
        JSON.stringify({ event: "user", message: { content: prompt } }) + "\n",
    };
  } else if (["deepseek", "qwen", "kimi"].includes(engine.id)) {
    args.push(...providerFlags(engine, agent.model, mode, projectPath));
    if (engine.id === "qwen") {
      args.push("--output-format", "stream-json");
      return { command: engine.command, args, env, input: `Task: ${prompt}` };
    }
    if (engine.id === "kimi") {
      // A task title must never be interpreted as a native slash command.
      args.push("--output-format", "stream-json", "--prompt");
      const location = projectPath ? `\n\nProject directory: ${projectPath}\nUse this absolute directory for file reads.` : "";
      const input = `Task: ${prompt}${location}`;
      const cwd = engine.kimiCwd;
      if (engine.prefix?.length === 1 && /\.[cm]?js$/i.test(engine.prefix[0])) {
        // Keep the prompt off the Windows command line and preserve the full task size.
        return { command: engine.command, args: [providerHelper(), "batch-kimi", ...args], env, input, cwd };
      }
      return { command: engine.command, args: [...args, input], env, input: "", cwd };
    }
  } else if (engine.id === "claude")
    args.push(
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      mode === "workspace-write" ? "acceptEdits" : "plan",
      ...(agent.model ? ["--model", agent.model] : []),
    );
  else throw new Error("Bu motorun görev protokolü doğrulanmadı.");
  return { command: engine.command, args, env, input: prompt };
}
function interactiveSpec(engine, agent, projectPath) {
  if (!engine.id) engine = { ...engine, id: agent.engine };
  const mode = validateAccess(engine, agent, "interactive");
  const env = providerEnvironment(engine);
  let command = engine.command;
  let args = [...(engine.prefix || [])];
  if (engine.id === "demo") {
    command = nodeExecutable();
    args = [physicalPath(path.resolve(__dirname, "..", "scripts", "demo-shell.cjs"))];
  } else if (engine.id === "qwen" || engine.id === "kimi") {
    args.push(...providerFlags(engine, agent.model, mode, projectPath));
  } else {
    if (engine.id === "codex") args.push("--sandbox", mode);
    if (engine.id === "antigravity")
      args.push("--mode", mode === "workspace-write" ? "accept-edits" : "plan", "--sandbox");
    if (engine.id === "claude")
      args.push("--permission-mode", mode === "workspace-write" ? "acceptEdits" : "plan");
    if (agent.model) args.push("--model", agent.model);
  }
  return { command, args, env, cwd: engine.kimiCwd };
}
module.exports = {
  ENGINE_IDS,
  resolveEngine,
  launchSpec,
  interactiveSpec,
  nodeExecutable,
  providerEnvironment,
  setupCommand,
  validateAccess,
  refreshInstalledApps: () => installedApps.refresh(),
};
