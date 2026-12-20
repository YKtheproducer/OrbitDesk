"use strict";
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true, prompt: "demo> " });
console.log("OrbitDesk demo terminali — simülasyon, model bağlantısı yok. Komutlar: help, status, echo, exit.");
rl.prompt();
rl.on("line", (line) => {
  const input = line.trim();
  if (input === "exit") return rl.close();
  if (input === "help") console.log("help: komutları göster  |  status: durum  |  echo <metin>: metni tekrarla  |  exit: çık");
  else if (input === "status") console.log("Demo terminali hazır; gerçek ajan çalışmıyor.");
  else if (input === "echo" || input.startsWith("echo ")) console.log(input.slice(5));
  else if (input) console.log("Bilinmeyen komut. Komutları görmek için help yazın.");
  rl.prompt();
});
