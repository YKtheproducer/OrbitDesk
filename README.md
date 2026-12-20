# OrbitDesk

OrbitDesk, yerel CLI ajanlarıyla projeleri ve görevleri yönetmek için Windows masaüstü çalışma alanıdır. Hareketli piksel ofisi, görev panosu, terminal oturumları ve isteğe bağlı Git worktree çalışma alanları sunar. Codex ajanlarından oluşan bir ekiple görevler yürütülebilir; otomatik alt ajan devri ve otomatik birleştirme özellikleri henüz bulunmaz.

OrbitDesk is a Windows desktop workspace with an animated pixel office, task board, terminals, and optional Git worktrees for CLI agents.

![Piksel ofisi örnek görünümü](screenshots/pixel-office-fixture.png)

*Örnek arayüz görünümü.*

## Başlarken

Windows x64, Node.js 24 ve Git gereklidir. Codex CLI kurun ve Codex hesabınızla oturum açın; uygulamada bir proje seçip ajanlar ve görevler oluşturun.

```powershell
npm ci
node node_modules/electron/install.js
node scripts/install-providers.cjs
npm run dev
```

Görev oturumunda terminali açın ve isteği gönderin. Ajanları görevler arasında düzenleyebilir, izin verilen paralellik sınırında çalıştırabilir ve sonuçları inceleyebilirsiniz. Ayrı Git worktree oluşturma seçeneği temiz, commit edilmiş bir depo gerektirir. Değişiklikleri incelemek ve birleştirmek kullanıcıya aittir.

## Sağlayıcılar

Codex ile gerçek model yanıtı ve sentetik dosya okuma testi doğrulanmıştır. Antigravity, DeepSeek, Qwen Code ve Kimi Code isteğe bağlı entegrasyonlardır; kullanılabilirlikleri ilgili CLI, hesap, yetkilendirme ve sağlayıcı koşullarına bağlıdır. Ayarlar ekranındaki bağlantı ve giriş yönergelerini izleyin. Antigravity için uygun yerel CLI kurulumu ve oturum gereklidir; bu belgede gerçek model başarısı iddia edilmez.

DeepSeek için resmi Harness veya `dsh` CLI kurulumu ve uygulama dışında `DEEPSEEK_API_KEY` ortam değişkeni gerekir; değişkeni ayarladıktan sonra uygulamayı yeniden açın. Qwen Code giriş akışında `/auth` ile hesabı veya sağlayıcı anahtarını yapılandırın. Kimi Code için Ayarlar ekranındaki komutu kullanıp açılan doğrulama akışını tamamlayın. Sağlayıcı erişimi ayrıca ücret veya kota gerektirebilir. Bağlantı kontrolü tek başına gerçek model görevinin başarıyla çalıştığını kanıtlamaz.

## Test ve paketleme

`npm test` birim ve entegrasyon testlerini, `npm run build` tür denetimini ve derlemeyi çalıştırır. `npm run test:desktop` Electron masaüstü testidir. `npm run package:win` Windows paketini oluşturur.

Kodun üçüncü taraf bağımlılıkları için [bildirimlere](THIRD-PARTY-NOTICES.md) bakın.
