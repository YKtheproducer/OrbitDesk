"use strict";
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const pkg = require("../package.json");
if (!/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(pkg.version))
  throw new Error("Geçersiz paket sürümü.");
const targetName = `OrbitDesk-${pkg.version}-win64`;
const target = path.join(root, "release", targetName);
const electronDist = path.join(root, "node_modules", "electron", "dist");
if (process.platform !== "win32")
  throw new Error("Bu paketleme komutu Windows içindir.");
if (!fs.existsSync(path.join(root, "dist", "index.html")))
  throw new Error("Önce npm run build çalıştırın.");
if (!fs.existsSync(path.join(electronDist, "electron.exe")))
  throw new Error(
    "Electron kurulumu eksik. node node_modules/electron/install.js komutunu çalıştırın.",
  );
// Only replace the single generated output directory beneath this project's release root.
const releaseRoot = path.resolve(root, "release") + path.sep;
if (
  !path.resolve(target).startsWith(releaseRoot) ||
  path.basename(target) !== targetName
)
  throw new Error("Güvensiz paketleme yolu.");
if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
fs.cpSync(electronDist, target, {
  recursive: true,
  filter(source) {
    const relative = path.relative(electronDist, source);
    return relative !== path.join("resources", "app");
  },
});
fs.renameSync(
  path.join(target, "electron.exe"),
  path.join(target, "OrbitDesk.exe"),
);
const appPath = path.join(target, "resources", "app");
fs.mkdirSync(appPath, { recursive: true });
for (const dir of ["dist", "core", "electron", "assets"])
  fs.cpSync(path.join(root, dir), path.join(appPath, dir), { recursive: true });
fs.mkdirSync(path.join(appPath, "scripts"), { recursive: true });
fs.copyFileSync(
  path.join(root, "scripts", "demo-worker.cjs"),
  path.join(appPath, "scripts", "demo-worker.cjs"),
);
fs.copyFileSync(
  path.join(root, "scripts", "demo-shell.cjs"),
  path.join(appPath, "scripts", "demo-shell.cjs"),
);
fs.copyFileSync(
  path.join(root, "scripts", "live-check.cjs"),
  path.join(appPath, "scripts", "live-check.cjs"),
);
for (const name of ["connect-antigravity.cjs", "antigravity-live-check.cjs"]) {
  fs.copyFileSync(path.join(root, "scripts", name), path.join(appPath, "scripts", name));
}
fs.copyFileSync(path.join(root, "OrbitDesk-Antigravity-Bagla.cmd"), path.join(target, "OrbitDesk-Antigravity-Bagla.cmd"));
// Bundle the managed official CLI distributions and their transitive license files.
const providers = path.join(root, "node_modules", "orbitdesk-providers");
for (const name of ["@qwen-code/qwen-code", "@moonshot-ai/kimi-code"]) {
  if (!fs.existsSync(path.join(providers, "node_modules", name, "package.json")))
    throw new Error(`Eksik yönetilen sağlayıcı: ${name}. Önce sağlayıcı kurulumunu çalıştırın.`);
}
fs.cpSync(providers, path.join(appPath, "node_modules", "orbitdesk-providers"), { recursive: true });
const providerHelper = path.join(root, "scripts", "provider-cli.cjs");
if (!fs.existsSync(providerHelper)) throw new Error("Sağlayıcı yardımcısı eksik.");
fs.copyFileSync(providerHelper, path.join(appPath, "scripts", "provider-cli.cjs"));
fs.writeFileSync(
  path.join(target, "OrbitDesk-Gercek-Test.cmd"),
  '@echo off\r\nsetlocal\r\ncd /d "%~dp0"\r\n"resources\\app\\node_modules\\node-win-x64\\bin\\node.exe" "resources\\app\\scripts\\live-check.cjs" --report "%~dp0OrbitDesk-live-check.json"\r\necho.\r\necho Sonuc: OrbitDesk-live-check.json\r\npause\r\n',
);
for (const dependency of ["node-pty", "node-addon-api", "node-win-x64"]) {
  fs.cpSync(
    path.join(root, "node_modules", dependency),
    path.join(appPath, "node_modules", dependency),
    { recursive: true },
  );
}
fs.writeFileSync(
  path.join(appPath, "package.json"),
  JSON.stringify(
    {
      name: pkg.name,
      productName: pkg.productName,
      version: pkg.version,
      description: pkg.description,
      main: pkg.main,
      private: true,
    },
    null,
    2,
  ),
);
for (const file of ["README.md", "THIRD-PARTY-NOTICES.md"]) {
  fs.copyFileSync(path.join(root, file), path.join(target, file));
}
const illustration = path.join("screenshots", "pixel-office-fixture.png");
fs.mkdirSync(path.join(target, "screenshots"), { recursive: true });
fs.copyFileSync(path.join(root, illustration), path.join(target, illustration));
console.log(`Windows uygulaması hazır: ${path.join(target, "OrbitDesk.exe")}`);
const licenseTexts = [
  "react",
  "react-dom",
  "lucide-react",
  "node-pty",
  "node-addon-api",
  "@xterm/xterm",
  "@xterm/addon-fit",
].map((name) => {
  const base = path.join(root, "node_modules", name);
  const file = path.join(
    base,
    fs.existsSync(path.join(base, "LICENSE")) ? "LICENSE" : "LICENSE.md",
  );
  return `${name}\n${"=".repeat(60)}\n${fs.readFileSync(file, "utf8")}\n`;
});
licenseTexts.push(
  `Node.js runtime\n${fs.readFileSync(path.join(root, "assets", "NODE-LICENSE.txt"), "utf8")}`,
);
fs.writeFileSync(
  path.join(target, "THIRD-PARTY-LICENSES.txt"),
  licenseTexts.join("\n"),
);
import("rcedit")
  .then(({ rcedit }) =>
    rcedit(path.join(target, "OrbitDesk.exe"), {
      icon: path.join(root, "assets", "orbitdesk.ico"),
      "file-version": pkg.version.split("-")[0],
      "product-version": pkg.version.split("-")[0],
      "version-string": {
        ProductName: "OrbitDesk",
        FileDescription: "OrbitDesk ajan çalışma alanı",
        CompanyName: "OrbitDesk",
        InternalName: "OrbitDesk",
        OriginalFilename: "OrbitDesk.exe",
        LegalCopyright:
          "OrbitDesk contributors. Electron and other third-party licenses apply.",
      },
      "requested-execution-level": "asInvoker",
    }),
  )
  .then(() => console.log("OrbitDesk simgesi ve uygulama bilgileri işlendi."))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
