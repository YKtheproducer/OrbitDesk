"use strict";
const { _electron: electron, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const screenshots = path.join(root, "screenshots");
fs.mkdirSync(screenshots, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(root, ".smoke-data-"));
// Supply an offline CLI fixture when Codex is absent on the smoke-test host.
const cliDir = path.join(dataDir, "cli");
fs.mkdirSync(cliDir);
if (process.platform === "win32") {
  const codexBin = path.join(cliDir, "node_modules", "@openai", "codex", "bin");
  fs.mkdirSync(codexBin, { recursive: true });
  fs.writeFileSync(path.join(cliDir, "codex.cmd"), "@exit /b 1\r\n");
  fs.writeFileSync(
    path.join(codexBin, "codex.js"),
    'console.log(process.argv.includes("--version") ? "codex 0.0.0" : "Not logged in");\n',
  );
} else {
  fs.writeFileSync(
    path.join(cliDir, "codex"),
    '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "codex 0.0.0"; else echo "Not logged in"; fi\n',
    { mode: 0o755 },
  );
}
const env = {
  ...process.env,
  ORBITDESK_TEST_MODE: "1",
  ORBITDESK_TEST_DIR: dataDir,
  PATH: [cliDir, process.env.PATH].filter(Boolean).join(path.delimiter),
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.ORBITDESK_DEV_URL;
const executablePath = process.env.ORBITDESK_EXECUTABLE || require("electron");
let desktop;
(async () => {
  desktop = await electron.launch({
    executablePath,
    args: [
      ...(process.env.ORBITDESK_TEST_NO_SANDBOX === "1"
        ? ["--no-sandbox"]
        : []),
      "--disable-gpu",
      ...(process.env.ORBITDESK_EXECUTABLE ? [] : [root]),
    ],
    cwd: root,
    env,
    timeout: 45000,
  });
  const errors = [];
  const page = await desktop.firstWindow({ timeout: 30000 });
  page.on("pageerror", (error) => errors.push(error.message));
  await expect(page.getByRole("heading", { name: "Görev panosu" })).toBeVisible(
    { timeout: 15000 },
  );
  await desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].showInactive(),
  );
  await page.screenshot({
    path: path.join(screenshots, "01-ofis-ve-gorevler.png"),
  });
  // Pixel office renders accessible agent characters and honors reduced motion.
  await expect(page.locator(".pixel-office")).toBeVisible();
  await expect(page.locator(".office-person .pixel-person").first()).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await page.locator(".office-person").first().evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByTitle("Ajan ekle").click();
  const agentForm = page.getByRole("dialog");
  const engineOptions = agentForm.locator("select").first().locator("option");
  await expect(engineOptions).toHaveCount(6);
  const availableEngines = await engineOptions.evaluateAll((options) => options.map((o) => o.value));
  for (const engine of ["codex", "antigravity", "deepseek", "qwen", "kimi"]) expect(availableEngines).toContain(engine);
  await page.screenshot({ path: path.join(screenshots, "06-yeni-ajan-motorlari.png") });
  await page.keyboard.press("Escape");
  if (await agentForm.isVisible()) await agentForm.getByRole("button", { name: /Kapat|İptal/ }).first().click();
  await expect(agentForm).not.toBeVisible();
  const beforeCrew = await page.evaluate(() => window.orbit.snapshot());
  expect(beforeCrew.hasCodexCrew).toBe(false);
  const crewButton = page.getByRole("button", { name: "Codex ekibini kur", exact: true });
  await crewButton.click();
  await expect(page.getByTitle("Terra ajanını düzenle")).toHaveCount(1);
  await expect(page.getByTitle("Luna ajanını düzenle")).toHaveCount(1);
  await expect(page.locator(".banner")).toContainText("Codex ekibine eksik ajanlar eklendi.");
  await crewButton.click();
  await expect(page.locator(".banner")).toContainText("Terra ve Luna zaten Codex ekibinde.");
  const afterCrew = await page.evaluate(() => window.orbit.snapshot());
  expect(afterCrew.hasCodexCrew).toBe(true);
  const newMembers = afterCrew.agents.filter((agent) =>
    !beforeCrew.agents.some((existing) => existing.id === agent.id),
  );
  expect(newMembers.map(({ name, engine, accessMode, model }) => ({
    name, engine, accessMode, model,
  }))).toEqual([
    { name: "Terra", engine: "codex", accessMode: "read-only", model: "" },
    { name: "Luna", engine: "codex", accessMode: "read-only", model: "" },
  ]);
  expect(afterCrew.tasks).toEqual(beforeCrew.tasks);
  expect(afterCrew.runs).toEqual(beforeCrew.runs);
  expect(afterCrew.settings).toEqual(beforeCrew.settings);
  // Exercise actual React form -> preload -> Electron IPC -> SQLite.
  await page.getByRole("button", { name: "Yeni görev", exact: true }).click();
  const modal = page.getByRole("dialog");
  await modal.getByLabel("Görev başlığı").fill("Masaüstü akış testi");
  await modal.getByLabel("Açıklama").fill("Yerel demo çıktısını kontrol et.");
  await modal.getByRole("button", { name: "Yeni görev", exact: true }).click();
  await expect(modal).not.toBeVisible();
  const card = page
    .locator(".task-card")
    .filter({ hasText: "Masaüstü akış testi" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Başlat", exact: true }).click();
  await expect(page.locator(".terminal-window > pre")).toContainText(
    "Demo motoru",
    { timeout: 10000 },
  );
  await page.waitForFunction(
    async () =>
      (await window.orbit.snapshot()).runs.some(
        (r) => r.status === "completed",
      ),
    { timeout: 10000 },
  );
  await expect(page.locator(".terminal-window > pre")).toContainText(
    "Demo tamamlandı",
    { timeout: 10000 },
  );
  await page.screenshot({
    path: path.join(screenshots, "02-terminal-ciktisi.png"),
  });
  await page
    .locator(".tabs")
    .getByRole("button", { name: /Görevler/ })
    .click();
  await card.getByRole("button", { name: "Tamamla", exact: true }).click();
  await expect(card.locator(".task-status")).toHaveText("Tamamlandı");
  // DeepSeek is batch-only: neither task card nor terminal launcher offers an interactive session.
  const deepTask = await page.evaluate(async () => {
    const snapshot = await window.orbit.snapshot();
    const agent = await window.orbit.createAgent({ name: "DeepSeek UI test", engine: "deepseek", accessMode: "read-only", color: "#123456" });
    return window.orbit.createTask({ title: "DeepSeek oturum kontrolü", description: "", projectId: snapshot.projects[0].id, agentId: agent.id });
  });
  const deepCard = page.locator(".task-card").filter({ hasText: deepTask.title });
  await expect(deepCard.getByRole("button", { name: "Oturum aç", exact: true })).toBeDisabled();
  await page.locator(".tabs").getByRole("button", { name: /Terminal/ }).click();
  await page.getByRole("button", { name: "Etkileşimli oturumlar", exact: true }).click();
  await expect(page.getByLabel("Oturum ajanı").locator("option").filter({ hasText: "DeepSeek UI test" })).toBeDisabled();
  // Engine capabilities and persisted settings are visible in the system view.
  await page
    .locator(".tabs")
    .getByRole("button", { name: "Ayarlar", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Motorlar" })).toBeVisible();
  for (const label of ["ChatGPT / Codex", "Antigravity", "DeepSeek Harness", "Qwen Code", "Kimi Code"]) {
    await expect(page.locator(".engine-row").filter({ hasText: label })).toHaveCount(1);
  }
  await page.getByRole("button", { name: "Bağlantıları kontrol et" }).click();
  await expect(page.getByRole("button", { name: "Bağlantıları kontrol et" })).toBeEnabled({ timeout: 45000 });
  for (const label of ["Qwen Code", "Kimi Code"]) {
    const row = page.locator(".engine-row").filter({ hasText: label });
    await expect(row).toContainText("Giriş komutu:");
    await expect(row).not.toContainText("CLI oturumu doğrulandı");
  }
  await page.getByRole("spinbutton").fill("1");
  await page.getByRole("button", { name: "Ayarları kaydet" }).click();
  await page.waitForFunction(
    async () => (await window.orbit.snapshot()).settings.maxParallel === 1,
  );
  await page.screenshot({
    path: path.join(screenshots, "03-motorlar-ve-sistem.png"),
  });
  // Stub only the native file picker, retaining the real export handler and filesystem write.
  const reportPath = path.join(dataDir, "test-report.md");
  await desktop.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, reportPath);
  await page
    .locator(".tabs")
    .getByRole("button", { name: "Raporlar", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Dışa aktar", exact: true })
    .first()
    .click();
  await page.waitForFunction(() =>
    document.body.textContent.includes("Rapor dışa aktarıldı"),
  );
  expect(fs.readFileSync(reportPath, "utf8")).toContain("Demo tamamlandı");
  // Real native ConPTY -> console Node -> xterm -> keyboard input -> persisted history.
  await page
    .locator(".tabs")
    .getByRole("button", { name: /Terminal/ })
    .click();
  await page
    .getByRole("button", { name: "Etkileşimli oturumlar", exact: true })
    .click();
  const interactiveTaskId = await page.evaluate(
    async () =>
      (await window.orbit.snapshot()).tasks.find(
        (t) => t.title === "Masaüstü akış testi",
      ).id,
  );
  await page.getByLabel("Oturum görevi").selectOption(interactiveTaskId);
  await page.getByRole("button", { name: "Oturum aç", exact: true }).click();
  await page.waitForFunction(async () =>
    (await window.orbit.snapshot()).sessions.some((s) =>
      s.output.includes("OrbitDesk demo terminali"),
    ),
  );
  const terminalInput = page.locator(".xterm-helper-textarea");
  await terminalInput.focus();
  await terminalInput.pressSequentially("echo PTY_UI_OK");
  await terminalInput.press("Enter");
  await page.waitForFunction(
    async () =>
      (await window.orbit.snapshot()).sessions[0].output.split("PTY_UI_OK")
        .length >= 3,
  );
  await page.screenshot({
    path: path.join(screenshots, "04-etkilesimli-terminal.png"),
  });
  const initialCols = await page.evaluate(
    async () => (await window.orbit.snapshot()).sessions[0].cols,
  );
  await desktop.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1340, 900),
  );
  await page.waitForFunction(
    async (before) =>
      (await window.orbit.snapshot()).sessions[0].cols !== before,
    initialCols,
  );
  await page
    .getByRole("button", { name: "Oturumu kapat", exact: true })
    .click();
  await page.waitForFunction(
    async () => (await window.orbit.snapshot()).sessions[0].status === "exited",
  );
  await page
    .locator(".tabs")
    .getByRole("button", { name: "Raporlar", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Dışa aktar", exact: true })
    .first()
    .click();
  await expect
    .poll(() => fs.readFileSync(reportPath, "utf8"))
    .toContain("PTY_UI_OK");
  // Actual Git worktree and new-file diff, exclusively inside this test's temporary project.
  const gitProject = path.join(dataDir, "git-project");
  fs.mkdirSync(gitProject);
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: gitProject,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  git("init");
  fs.writeFileSync(path.join(gitProject, "hello.txt"), "original\n");
  git("add", "hello.txt");
  git(
    "-c",
    "user.name=OrbitTest",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "initial",
  );
  const gitTask = await page.evaluate(async (dir) => {
    const project = await window.orbit.createProject({
      name: "Git test projesi",
      path: dir,
    });
    const agent = (await window.orbit.snapshot()).agents.find(
      (a) => a.engine === "demo",
    );
    return window.orbit.createTask({
      title: "Git çalışma alanı testi",
      description: "Yalıtılmış değişiklikleri incele.",
      projectId: project.id,
      agentId: agent.id,
    });
  }, gitProject);
  await page
    .locator(".tabs")
    .getByRole("button", { name: /Görevler/ })
    .click();
  await page.getByLabel("Proje seç").selectOption(gitTask.projectId);
  const gitCard = page.locator(".task-card").filter({ hasText: gitTask.title });
  await gitCard
    .getByRole("button", { name: "Çalışma alanı ayır", exact: true })
    .click();
  await expect
    .poll(
      () =>
        page.evaluate(
          async (id) =>
            Boolean(
              (await window.orbit.snapshot()).tasks.find((t) => t.id === id)
                .worktreePath,
            ),
          gitTask.id,
        ),
      { timeout: 15000 },
    )
    .toBeTruthy();
  const isolated = await page.evaluate(
    async (id) =>
      (await window.orbit.snapshot()).tasks.find((t) => t.id === id),
    gitTask.id,
  );
  fs.writeFileSync(
    path.join(isolated.worktreePath, "hello.txt"),
    "isolated change\n",
  );
  fs.writeFileSync(
    path.join(isolated.worktreePath, "new-file.txt"),
    "new file content\n",
  );
  expect(fs.readFileSync(path.join(gitProject, "hello.txt"), "utf8")).toBe(
    "original\n",
  );
  await gitCard
    .getByRole("button", { name: "Değişiklikler", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Değişiklikler" }),
  ).toContainText("new file content");
  await expect(
    page.getByRole("dialog", { name: "Değişiklikler" }),
  ).toContainText("isolated change");
  await page.screenshot({
    path: path.join(screenshots, "05-git-degisiklikleri.png"),
  });
  expect(errors).toEqual([]);
  const snapshot = await page.evaluate(() => window.orbit.snapshot());
  console.log(
    JSON.stringify(
      {
        ok: true,
        projects: snapshot.projects.length,
        agents: snapshot.agents.length,
        runs: snapshot.runs.length,
        completedTasks: snapshot.tasks.filter((t) => t.status === "done")
          .length,
        sessions: snapshot.sessions.map((s) => ({
          status: s.status,
          engine: s.engine,
          outputOffset: s.outputOffset,
        })),
        isolatedTask: Boolean(isolated.worktreePath),
        rendererErrors: errors,
        screenshotDirectory: screenshots,
      },
      null,
      2,
    ),
  );
  await desktop.close();
  desktop = null;
  // Close completed and persisted SQLite can be reopened by the next desktop instance.
  const db = path.join(dataDir, "data", "orbitdesk.db");
  expect(fs.existsSync(db)).toBeTruthy();
})().catch(async (error) => {
  console.error(error);
  if (desktop) {
    try {
      const page = await desktop.firstWindow();
      await page.screenshot({
        path: path.join(screenshots, "test-failure.png"),
      });
    } catch {}
    await desktop.close().catch(() => {});
  }
  process.exitCode = 1;
});


