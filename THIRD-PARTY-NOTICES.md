# Üçüncü taraf bileşenler

OrbitDesk arayüzü ve uygulama kodu bu çalışma için oluşturuldu. AgentSpace logosu, avatarları, sprite'ları veya uygulama kaynak kodu bu projeye aktarılmadı. Yerel kurulumda bulunan tanıtım ekranları yalnız görsel düzen referansı olarak incelendi.

- Electron: MIT ve beraberindeki Chromium/diğer bileşen lisansları. Dağıtım kökündeki `LICENSE` ve `LICENSES.chromium.html` korunur.
- React ve React DOM: MIT.
- Lucide React simgeleri: ISC.
- node-pty, node-addon-api, xterm ve fit addon: MIT; lisansları dağıtımın THIRD-PARTY-LICENSES.txt dosyasında korunur.
- Node.js konsol çalışma zamanı: Node.js ve beraberindeki bileşenlerin lisansları assets/NODE-LICENSE.txt ve dağıtımın lisans dosyasında yer alır.
- Qwen Code 0.30.0 ve Kimi Code 2.10.0: resmi npm dağıtımları ve bağımlılıkları `resources/app/node_modules/orbitdesk-providers` altında kendi LICENSE dosyalarıyla bulunur; ilgili sağlayıcı koşulları ayrıca geçerlidir.
- Vite, TypeScript, Playwright, Prettier ve ilgili geliştirme araçları kendi lisanslarına tabidir; bunlar geliştirme bağımlılıklarıdır.

Tam sürümler `package-lock.json` dosyasında sabitlenir. Kurulu bağımlılıkların lisansları ilgili `node_modules` paketlerinde bulunur.
