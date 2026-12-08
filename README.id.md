# AutoStreak — Bot DM & Streak TikTok

[English](README.md) | Bahasa Indonesia

Bot Direct Message (DM) dan penjaga streak harian TikTok multi-sesi yang ringan, ditulis dengan JavaScript murni (ESM) untuk **Node.js 22.5+**.

AutoStreak berkomunikasi langsung dengan API WebSocket dan REST internal TikTok menggunakan builder paket protobuf buatan tangan serta penanda tangan request (*request signer*) yang presisi (`X-Gnarly`, `X-Dynosaur`, `X-Bogus`) — tanpa automasi browser saat bot berjalan.

> **Peringatan (Disclaimer):** Proyek ini menggunakan API internal TikTok hasil *reverse-engineering* dan tidak berafiliasi dengan TikTok. Gunakan dengan risiko ditanggung sendiri.
>
> *Mencari versi lama berbasis Puppeteer + GitHub Actions? Lihat branch [`puppeteer-version`](https://github.com/KurniawanSatria/TikTok-Streak/tree/puppeteer-version).*

---

## Fitur Utama

- **Protokol WebSocket & REST Langsung** — Mengirim dan menerima DM, reaksi, penghapusan pesan, serta tanda dibaca (*read receipt*) melalui WebSocket protobuf biner TikTok (termasuk dekompresi frame LZ4) dan endpoint REST bertanda tangan.
- **Multi-Sesi ( Banyak Akun )** — Menjalankan banyak akun TikTok sekaligus dalam satu proses Node.js (`session/<nama>.json`), masing-masing dengan database SQLite terpisah (`db/<nama>.db`).
- **Login QR Langsung di Terminal** — Scan QR login TikTok langsung dari layar terminal (lengkap dengan dukungan input kode verifikasi 2FA secara *headless* lewat Chrome DevTools Protocol).
- **Impor Cookie Fleksibel** — Mendukung impor cookie dari format JSON (objek maupun array ekstensi browser), Netscape `cookies.txt`, atau teks header HTTP `Cookie:` mentah.
- **Scheduler Streak Harian Otomatis** — Otomatis menyinkronkan daftar chat DM pribadi yang sudah ada, mengirim pesan streak harian beserta kutipan motivasi pada jam WIB (`Asia/Jakarta`) yang ditentukan, memastikan konfirmasi terkirim (*delivery echo*) dari WebSocket, dan menghitung jumlah hari streak berturut-turut.
- **Auto-Read Pesan Masuk** — Otomatis menandai pesan masuk sebagai telah dibaca (`/v1/message/ack`) dengan pembatasan (*throttle*) per percakapan agar tidak spam request.
- **Plugin Hot-Reload** — Tambahkan file `.js` ke folder `src/plugins/` untuk menangani `onStart`, `onMessage`, `onReaction`, dan `onDelete` secara langsung tanpa perlu me-restart bot.

---

## Prasyarat

- **Node.js `>= 22.5.0`** (wajib karena menggunakan modul bawaan `node:sqlite`; mendukung Node 22.5+ dan Node 24).
- **Google Chrome atau Brave** *(opsional, hanya diperlukan jika menggunakan fitur `login` QR via terminal)*.
  - Untuk server Linux tanpa tampilan grafis (*headless*) yang belum terpasang browser, taruh binary Chrome portabel di `bin/chrome-linux64/chrome` atau isi environment variable `AUTOSTREAK_CHROME`.
  - Isi `AUTOSTREAK_BROWSER_WINDOW=1` jika ingin menampilkan jendela browser saat proses login QR.

---

## Instalasi

```bash
npm install
```

---

## Cara Memulai

### 1. Login atau impor cookie

**Opsi A — Login QR di Terminal (Direkomendasikan):**

```bash
npm run login
# atau beri nama sesi khusus:
node src/main.js login akunku
```

Scan QR yang muncul di terminal menggunakan aplikasi TikTok di HP, lalu ketik kode verifikasi 2FA di terminal jika diminta. Sesi akan tersimpan otomatis ke `session/<nama>.json`.

**Opsi B — Impor File Cookie:**

```bash
node src/main.js cookies cookies.json
```

Mendukung format JSON (`{"sessionid": "..."}` atau array ekspor ekstensi browser), format Netscape *tab-separated*, maupun string header `Cookie:` (wajib memiliki `sessionid`). File akan disimpan ke `session/_temp.json` — ubah namanya menjadi `session/<username>.json`.

### 2. Jalankan bot

```bash
npm start
# atau:
node src/main.js
# atau:
node index.js
```

Semua sesi di dalam `session/*.json` akan otomatis dijalankan bersamaan dengan konsol interaktif di terminal.

---

## Perintah Konsol Interaktif

Saat bot aktif di terminal, ketik perintah berikut untuk mengelola sesi secara langsung:

| Perintah | Fungsi |
| :--- | :--- |
| `login [nama]` | Membuka login QR di terminal lalu langsung menyalakan sesi baru tersebut |
| `list` | Menampilkan daftar sesi beserta statusnya (`active` / `stopped`) |
| `start [username]` | Menyalakan satu sesi tertentu, atau semua sesi tersimpan jika argumen dikosongkan |
| `close [username]` | Logout / menutup koneksi sesi TikTok yang sedang aktif (file sesi tetap disimpan) |
| `remove <username>` | Menghentikan, logout, dan menghapus `session/<username>.json` beserta `db/<username>.db` |
| `settings [username] [HH:MM]` | Melihat atau mengubah jam kirim streak harian dalam WIB (contoh: `settings akunku 22:00`) |
| `stop` | Menghentikan seluruh sesi aktif dan keluar dari program |

Untuk melihat daftar file sesi yang tersimpan tanpa menyalakan bot:

```bash
node src/main.js session
```

---

## Perintah Chat (DM ke Bot)

Kirim perintah berikut melalui DM TikTok ke akun bot yang sedang aktif:

| Perintah | Ruang Lingkup | Fungsi |
| :--- | :--- | :--- |
| `/autostreak on` | DM Pribadi | Mendaftarkan diri ke daftar pengiriman streak harian |
| `/autostreak off` | DM Pribadi | Berhenti dari pengiriman streak harian (tidak akan masuk lagi saat auto-sync) |
| `/liststreak` | DM Pribadi | Menampilkan daftar penerima, jumlah hari streak per akun, total hari streak, dan jadwal kirim |
| `/blast` | DM | Memicu pengiriman streak ke seluruh daftar penerima saat itu juga secara manual |

---

## Cara Kerja Scheduler Streak

1. **Sinkronisasi Otomatis Penerima:** Saat bot baru menyala (dan setiap 10 menit sekali), `src/plugins/scheduler.js` mengambil daftar percakapan DM pribadi (1-on-1) yang sudah ada di akun tersebut lalu memasukkannya ke tabel SQLite `recipients`, kecuali pengguna yang pernah memilih keluar (`optout`).
2. **Jadwal Harian:** Satu kali sehari pada jam WIB (`Asia/Jakarta`) yang dikonfigurasi (default `22:00` WIB; hanya jam pertama pada pengaturan yang digunakan), bot mengirim pesan streak ke semua penerima. Jika bot baru dinyalakan kurang dari 60 menit setelah jadwal lewat dan hari itu belum mengirim, bot tetap akan mengirimkannya.
3. **Isi Pesan & Kutipan Motivasi:** Mengambil kutipan motivasi dari `quotes.liupurnomo.com` dengan format `streak for today\n\n<quote>` (setiap penerima mendapat kutipan berbeda). Jika API kutipan gagal diakses, pesan otomatis kembali (*fallback*) ke teks acak `STRIK`, `STREAK`, atau `API`.
4. **Konfirmasi Pengiriman:** Setiap pesan keluar melalui WebSocket menunggu konfirmasi *server echo* dari TikTok sebelum dicatat ke tabel `sent` untuk perhitungan jumlah hari streak berturut-turut.

---

## Membuat Plugin

Setiap file `.js` di dalam folder `src/plugins/` (selain yang diawali garis bawah `_`) akan dimuat otomatis dan mendukung **hot-reload** setiap kali file disimpan.

Plugin dapat mengekspor fungsi *hook* async berikut:

```js
export async function onStart(bot) {
  // Dipanggil saat WebSocket terhubung atau saat plugin di-reload
}

export async function onMessage(bot, msg) {
  // Dipanggil setiap ada pesan DM masuk
  if (msg.text.trim() === "/ping") {
    await bot.sendMessage({ convId: msg.conv_id, text: "pong" });
  }
}

export async function onReaction(bot, event) {
  // Dipanggil saat ada reaksi emoji yang ditambahkan/dihapus
}

export async function onDelete(bot, event) {
  // Dipanggil saat ada pesan yang dihapus
}
```

---

## Struktur Proyek

```text
├── index.js                 # Entry point host (mengimpor src/main.js)
├── package.json
├── session/                 # File cookie per akun (<username>.json)
├── db/                      # Database SQLite per akun (<username>.db) & settings.json
└── src/
    ├── main.js              # Entry point CLI & konsol interaktif multi-sesi
    ├── client.js            # AutoStreakClient (WebSocket, LZ4, protobuf, SQLite, plugin)
    ├── browser_login.js     # Login QR & 2FA terminal via Chrome/Brave headless (CDP)
    ├── login.js             # Helper login QR & penyimpanan sesi
    ├── sessions.js          # Parser berbagai format cookie & manajemen file sesi
    ├── settings.js          # Konfigurasi jadwal kirim per sesi (db/settings.json)
    ├── config.js            # URL WebSocket, parameter perangkat, dan konfigurasi statis
    ├── log.js               # Logger terminal berwarna
    ├── core/
    │   ├── api.js           # Wrapper REST API TikTok bertanda tangan (profil, inbox, ack, dll.)
    │   ├── proto.js         # Builder paket protobuf (kirim pesan, react, hapus, share video)
    │   └── signer_client.js # Penanda tangan query/body signFull() (X-Gnarly, X-Dynosaur, X-Bogus)
    ├── signers/
    │   ├── xgnarly.js       # Signer X-Gnarly (ChaCha20)
    │   ├── xdynosaur.js     # Signer X-Dynosaur (ChaCha20)
    │   └── bogus.js         # Signer X-Bogus (RC4 + MD5)
    └── plugins/
        └── scheduler.js     # Scheduler auto-streak harian & perintah DM
```
