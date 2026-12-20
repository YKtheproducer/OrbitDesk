"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { OrbitService } = require("../core/service.cjs");
const { launchSpec } = require("../core/engines.cjs");

function fixture(t, codexAvailable = true) {
  const parent = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "orbit-crew-"));
  const engineResolver = (id) => ({
    id,
    label: id,
    available: id !== "codex" || codexAvailable,
    command: "fake-provider",
    prefix: [],
    capabilities: { batch: true, interactive: true },
  });
  let service;
  t.after(async () => {
    await service?.close();
    const resolved = fs.realpathSync(root);
    assert.equal(path.dirname(resolved), parent);
    assert.ok(path.basename(resolved).startsWith("orbit-crew-"));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return {
    engineResolver,
    async open() {
      await service?.close();
      service = new OrbitService({
        dataDir: path.join(root, "data"),
        workspacePath: path.join(root, "workspace"),
        engineResolver,
        spawnImpl: () => assert.fail("Crew setup started a provider process"),
      });
      await service.initialize();
      return service;
    },
  };
}

test("crew setup adds only missing Codex agents and survives restart", async (t) => {
  const f = fixture(t);
  let service = await f.open();
  assert.equal(service.snapshot().hasCodexCrew, false);

  const terra = service.createAgent({
    name: "terra",
    engine: "codex",
    model: "gpt-5",
    accessMode: "workspace-write",
    color: "#112233",
  });
  const otherLuna = service.createAgent({ name: "Luna", engine: "antigravity" });
  const before = service.snapshot();
  service.createTask({
    title: "Existing assignment",
    projectId: before.projects[0].id,
    agentId: otherLuna.id,
  });
  service.saveSettings({ maxParallel: 1, autoRun: true });
  const configured = service.snapshot();

  assert.deepEqual(service.createCodexCrew(), { created: 1 });
  const installed = service.snapshot();
  assert.equal(installed.hasCodexCrew, true);
  assert.equal(installed.agents.length, configured.agents.length + 1);
  assert.ok(installed.agents.some((agent) => agent.id === otherLuna.id));
  assert.deepEqual(installed.agents.find((agent) => agent.id === terra.id), terra);
  const luna = installed.agents.find((agent) => agent.name === "Luna" && agent.engine === "codex");
  assert.equal(luna.accessMode, "read-only");
  assert.equal(luna.model, "");
  const spec = launchSpec(f.engineResolver("codex"), luna, configured.tasks[0], configured.projects[0].path);
  assert.equal(spec.args.includes("--model"), false);

  for (const key of ["tasks", "settings", "runs", "sessions"])
    assert.deepEqual(installed[key], configured[key]);
  assert.deepEqual(service.createCodexCrew(), { created: 0 });
  assert.deepEqual(service.snapshot().events, installed.events);

  service = await f.open();
  assert.deepEqual(service.snapshot().agents, installed.agents);
  assert.deepEqual(service.createCodexCrew(), { created: 0 });
  service.updateAgent({ id: luna.id, name: "Luna renamed" });
  service = await f.open();
  assert.equal(service.snapshot().hasCodexCrew, false);
  assert.equal(service.snapshot().agents.length, installed.agents.length);
  assert.equal(service.getAgent(luna.id).name, "Luna renamed");
});

test("unavailable Codex CLI leaves agents, activity, and tasks unchanged", async (t) => {
  const service = await fixture(t, false).open();
  service.createAgent({ name: "Terra", engine: "demo" });
  const before = service.snapshot();
  assert.throws(() => service.createCodexCrew(), /Codex CLI bulunamadı/);
  const after = service.snapshot();
  for (const key of ["hasCodexCrew", "agents", "events", "tasks", "settings", "runs"])
    assert.deepEqual(after[key], before[key]);
});
