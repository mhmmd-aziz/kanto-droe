# KANTOR AI — 3D Virtual Multi-Agent Affiliate Office & Admin Panel

Kantor Virtual AI interaktif berbasis **3D WebGL (Three.js)** + **Admin Panel Manajemen** + **Orkestrator Multi-Agen** + **4 Server MCP Asli (`@modelcontextprotocol/sdk`)** untuk otomatisasi produksi 30 video affiliate per hari (durasi 10 detik).

## Arsitektur Alur Kerja

1. **Agen Analisis (`Gemini 2.5 Flash`)** — Mengambil produk viral, tren, harga, dan komisi melalui `shopee-tiktok-mcp` (~3.000–5.000 token/video).
2. **Agen Editor + Skill (`Claude 3.7 Sonnet` / Hybrid)** — Memuat *Skill Storyboard 12 Panel* & *Line-by-Line Subtitle*, meracik prompt visual anti-distorsi 10 detik, lalu memanggil `google-flow-mcp` (~6.000–10.000 token/video).
3. **Google Flow Account Rotation Pool (7 Akun)** — Merotasi akun otomatis ketika mendeteksi `insufficient_credits` atau `rate_limit_exceeded`, sekaligus menangani faktor retry 1.5x–2x (45–60 generasi/hari).
4. **Agen Upload (`Gemini 2.5 Flash`)** — Membuat caption non-repetitif & hashtag lalu menjalankan `affiliate-upload-mcp` dengan **Random Delay Jitter (Anti-Shadowban)**.
5. **Agen Manajer (`Gemini 2.5 Flash`)** — Melakukan QA siklus, mencatat total biaya token USD/IDR, dan **wajib mengeksekusi Memory Context Reset** di setiap akhir 1 siklus video agar context window tidak membengkak.

## Menjalankan Aplikasi

```bash
npm install
npm run dev
```

- Frontend 3D Virtual Office & Admin Panel: `http://localhost:5173`
- Backend API & WebSocket Server: `http://localhost:3001`
- Mode Produksi (`dist/`): `npm run build && npm start`

## Menjalankan Server MCP Secara Terpisah

Keempat server MCP berada di folder `mcp-servers/` dan mendukung transport `stdio`:

- `npm run mcp:shopee-tiktok`
- `npm run mcp:google-flow`
- `npm run mcp:affiliate-upload`
- `npm run mcp:office-manager`

Konfigurasi siap pakai untuk **Claude Desktop**, skrip **LangGraph (Python)**, dan workflow **n8n** dapat disalin langsung dari tab **Orkestrator** di dalam Admin Panel.
