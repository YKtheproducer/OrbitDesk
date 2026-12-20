"use strict";
// Explicit simulation: no AI provider, no network, no changes in the selected project.
const fs = require("node:fs");
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
});
process.stdin.on("end", async () => {
  try {
    const task = JSON.parse(input);
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    console.log("[Demo motoru] Yerel iş akışı simülasyonu başladı.");
    console.log(`Görev: ${task.title}`);
    await wait(550);
    console.log(`Çalışma dizini: ${process.cwd()}`);
    const entries = fs.readdirSync(process.cwd(), { withFileTypes: true });
    console.log(
      `Kök dizin: ${entries.filter((e) => e.isDirectory()).length} klasör, ${entries.filter((e) => e.isFile()).length} dosya.`,
    );
    await wait(700);
    console.log(
      "Akış denetimi: süreç başlatma, çıktı aktarımı ve görev kaydı çalışıyor.",
    );
    await wait(700);
    console.log(
      "Bu çıktı bir dil modeli tarafından üretilmedi. Gerçek iş için Codex veya Claude ajanı seçin.",
    );
    console.log("Demo tamamlandı. Görev incelemeye hazır.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
});
