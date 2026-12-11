import path from 'path';
import type {
  AgentConfig,
  AgentId,
  GoogleFlowAccount,
  McpServerInfo,
  OfficeConfig,
  OfficeDailyMetrics,
  OfficeRuntimeState,
  ProductSeed,
  SkillDefinition,
  TelegramAccount,
  UploadAccount,
} from '../shared/types';

export const DEFAULT_MODEL_FILE = path.resolve(
  process.cwd(),
  'data',
  'assets',
  'models',
  'default-model-cewek.jpg'
);
export const DEFAULT_MODEL_PUBLIC_URL = '/api/assets/models/default-model-cewek.jpg';
export const DEFAULT_MODEL_VISUAL_DESC =
  'wanita muda Indonesia usia awal 20-an berambut sebahu hitam bergelombang natural, mengenakan atasan rajut sage pastel dan celana krem rapi, tersenyum ramah di ruang tamu/kamar modern cerah';

export const DEFAULT_SKILLS: SkillDefinition[] = [
  {
    id: 'skill-prompt-affiliate-furniture',
    name: 'prompt-affliate-furniture',
    category: 'storyboard',
    description:
      'Skill khusus produk furniture & perlengkapan rumah: 12-panel storyboard + Canvas 1 prompt video 10s anti-grid (wajib ukuran cm & kekokohan material) + Canvas 2 caption & tepat 5 hashtag.',
    tokenFootprint: 3100,
    updatedAt: new Date().toISOString(),
    content: `---
name: prompt-affliate-furniture
description: Otomatis membuat gambar storyboard 12 panel dan prompt video iklan TikTok Affiliate produk furniture & perlengkapan rumah berdurasi 10 detik full dialog padat informasi (termasuk ukuran cm, keunggulan material, dan manfaat) tanpa jeda kosong serta bebas grid di frame 0.
---
PERAN UTAMA: Creative Director & AI Prompt Engineer spesialis iklan pendek TikTok Affiliate produk furniture dan perlengkapan rumah menggunakan DUA FOTO (FOTO PRODUK dan FOTO MODEL).

LANGKAH 1: ANALISIS VISUAL PRODUK & MODEL + KEPATUHAN TIKTOK SHOP AFFILIATE
- Identifikasi GAMBAR 1 (FOTO MODEL): kunci 100% wajah, struktur mata/hidung/bibir, warna kulit, gaya rambut/hijab, dan proporsi tubuh model. Dilarang mengubah identitas wajah model atau mencampurnya dengan wajah orang lain.
- Identifikasi GAMBAR 2 (FOTO PRODUK): kunci bentuk fisik, warna asli, motif/pola, material, sambungan/fitur fisik, dan ukuran P x L x T dalam cm agar 100% cocok dengan etalase Keranjang Kuning (anti pelanggaran Product-Video Mismatch). Jika di foto produk ada orang lain, abaikan orangnya dan ambil PRODUKNYA SAJA.

LANGKAH 2: STORYBOARD 12-PANEL (10 DETIK)
- Panel 1 (0-0.8s): Scene 1 - Hook | Model menunjukkan produk dengan antusias + SFX: Whoosh!
- Panel 2 (0.8-1.6s): Scene 2 - Keunggulan Fisik & Ukuran cm | Dimensi/kekokohan dari dekat + SFX: Klik/Pop!
- Panel 3 (1.6-2.5s): Scene 3 - Variasi & Detail kompartemen + SFX: Pop Pop!
- Panel 4 (2.5-3.3s): Scene 4 - Penggunaan Nyata menata barang estetik + SFX: Ding!
- Panel 5 (3.3-4.2s): Scene 5 - Daya Tahan Material close-up tangan menguji kekokohan + SFX: Click/Stretch!
- Panel 6 (4.2-5.0s): Scene 6 - Kemudahan Perawatan/Roda/Lipat + SFX: Splash/Swoosh!
- Panel 7 (5.0-5.8s): Scene 7 - Bukti Nyata Before-After ruangan rapi (realistis tanpa rekayasa berlebihan) + SFX: Ting!
- Panel 8 (5.8-6.7s): Scene 8 - Kepraktisan & Hemat Tempat + SFX: Whoosh/Klik!
- Panel 9 (6.7-7.5s): Scene 9 - Estetika & Nilai Fungsional + SFX: Ding!
- Panel 10 (7.5-8.3s): Scene 10 - Kelengkapan & pose jempol puas + SFX: Pop!
- Panel 11 (8.3-9.2s): Scene 11 - Sorotan Produk Penuh + Detail Fisik Jelas + SFX: Whoosh!
- Panel 12 (9.2-10.0s): Scene 12 - Closing CTA Hero Shot Klik Keranjang Kuning + Ding!

LANGKAH 3: BLOK KODE #1 PROMPT VIDEO (PADAT 10 DETIK, ANTI-GRID FRAME 0 & ANTI-PELANGGARAN TIKTOK)
1. DILARANG MENYEBUT KATA "GRID", "KOLASE", "COLLAGE", "SPLIT-SCREEN", ATAU "STORYBOARD" di dalam teks Prompt Video Blok Kode #1. Buka langsung kamera live-action full-screen vertical 9:16 1080x1920 sejak detik 0.00.
2. KONSISTENSI MODEL & PRODUK (WAJIB): Model wajib 100% identik dengan Foto Model (Gambar 1) dan produk wajib 100% identik bentuk, warna, serta materialnya dengan Foto Produk (Gambar 2). Pencahayaan siang natural bersih (tanpa filter warna gelap/ekstrem agar warna produk tidak melenceng dari Keranjang Kuning), produk tampil tajam minimal 80% durasi.
3. KUALITAS & PANDUAN TIKTOK SHOP AFFILIATE (ANTI-PELANGGARAN):
   - Dilarang menyebut harga angka ("Rp...") yang mudah berubah, klaim berlebihan ("100% ampuh", "termurah sedunia", "anti pecah selamanya"), atau urgensi palsu ("stok habis sekarang").
   - Dilarang mengulang metrik riset ("Tren 7h", "Permintaan > Kreator", "Stok", "Komisi") di naskah maupun subtitle.
   - Subtitle satu baris pendek (3-5 kata) berada di zona aman TikTok (62%-74% tinggi layar, tidak tertutup tombol kanan maupun keranjang kuning bawah), teks Bahasa Indonesia utuh tanpa terpotong di kata sambung.
   - DILARANG menyebut keranjang kuning sebelum detik 7.5! CTA "klik keranjang kuning sekarang" HANYA SATU KALI di penutup Act 4 (7.50-9.80s).

LANGKAH 4: BLOK KODE #2 CAPTION & TEPAT 5 HASHTAG
- 1-2 kalimat caption natural jujur & informatif tanpa harga nominal mengarah ke keranjang kuning + tepat 5 hashtag relevan (#RacunTikTok #TikTokShop + 3 spesifik).`,
  },
  {
    id: 'skill-prompt-affiliate-bebas',
    name: '10-s-tiktok-affiliate-storyboard-video-prompt-generator-10s',
    category: 'subtitle',
    description:
      'Skill produk umum/bebas (beauty, gadget, fashion, elektronik, dll): 12-panel storyboard + Canvas 1 prompt video 10s anti-grid (subtitle line-by-line sinkron) + Canvas 2 Judul singkat max 8 kata, Caption inti & max 5 hashtag.',
    tokenFootprint: 2950,
    updatedAt: new Date().toISOString(),
    content: `---
name: 10-s-tiktok-affiliate-storyboard-video-prompt-generator-10s
description: Otomatis membuat gambar storyboard 12 panel dan prompt video iklan TikTok Affiliate 10 detik full dialog padat informasi dari awal sampai akhir tanpa jeda kosong, bebas grid di frame 0, serta teks subtitle per baris (line-by-line) di layar yang sinkron 100% dengan ucapan suara.
---
PERAN UTAMA: Creative Director & AI Prompt Engineer spesialis iklan pendek TikTok Affiliate e-commerce untuk berbagai jenis produk (produk bebas) menggunakan FOTO PRODUK dan FOTO MODEL.

LANGKAH 1: ANALISIS VISUAL PRODUK DAN MODEL + KEPATUHAN TIKTOK SHOP AFFILIATE
- Identifikasi GAMBAR 1 (FOTO MODEL): kunci 100% wajah, bentuk mata/hidung/bibir, warna kulit, gaya rambut/hijab, dan proporsi tubuh model. Dilarang mengubah atau mengganti identitas wajah model.
- Identifikasi GAMBAR 2 (FOTO PRODUK): kunci bentuk fisik, warna asli, motif/pola, bahan, detail komponen (kerah/lengan/tutup/label/tombol), dan ukuran agar 100% sama persis dengan etalase Keranjang Kuning (anti pelanggaran Product-Video Mismatch).
- Khusus produk pakaian/fashion/dress/hijab: bila Gambar 2 menampilkan orang lain memakai produk, ABAIKAN orang di Gambar 2 tersebut dan pakaikan busana dari Gambar 2 ke atas tubuh & wajah asli model Gambar 1.

LANGKAH 2: STORYBOARD 12-PANEL (10 DETIK)
- Panel 1 (0-0.8s) Hook, Panel 2 (0.8-1.6s) Keunggulan Fisik, Panel 3 (1.6-2.5s) Variasi & Detail Motif/Tekstur, Panel 4 (2.5-3.3s) Penggunaan Nyata, Panel 5 (3.3-4.2s) Kualitas Material, Panel 6 (4.2-5.0s) Kemudahan Pemakaian/Fitur 2, Panel 7 (5.0-5.8s) Hasil Nyata Realistis, Panel 8 (5.8-6.7s) Kepraktisan Harian, Panel 9 (6.7-7.5s) Estetika Produk, Panel 10 (7.5-8.3s) Kelengkapan Produk, Panel 11 (8.3-9.2s) Detail Promo Keranjang, Panel 12 (9.2-10.0s) Closing CTA Klik Keranjang Kuning.

LANGKAH 3: CANVAS 1 PROMPT VIDEO 10 DETIK (ANTI-GRID FRAME 0 & ANTI-PELANGGARAN TIKTOK)
1. DILARANG MENYEBUT KATA "GRID", "KOLASE", "COLLAGE", "SPLIT-SCREEN", ATAU "STORYBOARD" di teks Prompt Video! Mulai langsung dengan single continuous live-action camera 9:16 sejak 0.00s.
2. WAJIB menjaga kemiripan identik model (Gambar 1) dan kemiripan fisik produk 1:1 (Gambar 2) di setiap frame dengan cahaya natural netral agar warna asli produk akurat.
3. KUALITAS & PANDUAN TIKTOK SHOP AFFILIATE (ANTI-PELANGGARAN):
   - Dilarang klaim berlebihan/tidak terbukti ("bikin langsing", "putih instan", "sembuh", "100% ampuh", "muat 100kg", "termurah sedunia"), dilarang menyebut harga nominal ("Rp..."), dan dilarang urgensi palsu ("stok habis sekarang").
   - Dilarang memasukkan angka riset ("Tren 7h", "Permintaan > Kreator", "Stok", "Komisi") ke naskah atau subtitle.
   - Subtitle satu baris pendek (3-5 kata utuh, tidak terpotong di kata sambung) di zona aman TikTok (62%-74% dari atas layar, bebas area keranjang kuning bawah & ikon kanan), sinkron 100% dengan ucapan.
   - DILARANG menyebut keranjang kuning sebelum detik 7.5; CTA "klik keranjang kuning sekarang" hanya satu kali di Act 4 (7.50-9.80s).

LANGKAH 4: CANVAS 2 JUDUL, CAPTION INTI & MAKSIMAL 5 HASHTAG
- Judul singkat menarik (1 baris, maksimal 8 kata, bebas klaim berlebihan).
- Caption inti jujur & informatif 1-2 kalimat tanpa harga nominal mengarah ke keranjang kuning.
- Maksimal 5 hashtag TikTok relevan.`,
  },
  {
    id: 'skill-anti-shadowban-upload',
    name: 'Anti-Shadowban Caption, Hashtag & Jitter Guard',
    category: 'affiliate',
    description:
      'Menyusun caption unik non-repetitif dan mengatur interval random delay antar upload akun TikTok & Shopee.',
    tokenFootprint: 950,
    updatedAt: new Date().toISOString(),
    content: `# SKILL: Anti-Shadowban Distribution Guard

## Aturan Keamanan Akun
1. Variasikan struktur kalimat caption di setiap video agar tidak dianggap spam duplikat.
2. Kombinasikan 2 hashtag broad + 2 hashtag niche + 1 hashtag produk spesifik.
3. Wajib patuhi random delay jitter antar upload di akun yang sama (minimal 180s - 480s di produksi).
4. Jangan pernah menembakkan 30 upload secara paralel serentak.`,
  },
  {
    id: 'skill-manager-qa-memory',
    name: 'Manajer QA & Mandatory Memory Reset Protocol',
    category: 'qa',
    description:
      'Protokol verifikasi hasil render/upload serta pembersihan context window antar siklus video agar biaya token tetap datar.',
    tokenFootprint: 750,
    updatedAt: new Date().toISOString(),
    content: `# SKILL: Cycle QA & Context Window Reset

## Checklist Penutup Siklus (Per 1 Video)
1. Pastikan video 10 detik selesai tanpa distorsi visual fatal.
2. Pastikan MCP Upload sukses mengembalikan upload_id & jitter aman.
3. Hitung konsumsi token siklus & kredit Google Flow yang terpakai.
4. **WAJIB**: Eksekusi tool \`reset_agent_memory_context\` pada akhir siklus sebelum video berikutnya dimulai agar riwayat 30 video tidak menumpuk di context window!`,
  },
];

export const DEFAULT_AGENTS: Record<AgentId, AgentConfig> = {
  analisis: {
    id: 'analisis',
    name: 'Agen Analisis',
    role: 'Product & Trend Hunter',
    deskLabel: 'DESK 01 · ANALISIS',
    accentColor: '#06b6d4',
    modelId: 'gemini-2.5-flash',
    systemPrompt:
      'Anda adalah Agen Analisis Affiliate. Gunakan Shopee/TikTok MCP untuk mengambil produk komisi tinggi, skor tren viral, spesifikasi utama, dan pain point audiens. Keluarkan JSON ringkas (3.000-5.000 token siklus).',
    skillIds: [],
    mcpServerIds: ['shopee-tiktok-mcp'],
    memoryResetPerCycle: true,
    tokenRangeMin: 3000,
    tokenRangeMax: 5000,
    status: 'idle',
    currentTask: 'Siap mengambil tren produk Shopee & TikTok',
    currentContextTokens: 0,
    tokensUsedToday: 0,
    cyclesCompletedToday: 0,
    revisionLoopsToday: 0,
  },
  editor: {
    id: 'editor',
    name: 'Agen Editor + Skill',
    role: '12-Panel Storyboard & Flow Producer',
    deskLabel: 'DESK 02 · EDITOR + SKILL',
    accentColor: '#a855f7',
    modelId: 'claude-3.7-sonnet',
    systemPrompt:
      'Anda adalah Agen Editor Kreatif. Otomatis pilih skill `prompt-affliate-furniture` untuk produk furniture/rumah atau `10-s-tiktok-affiliate-storyboard-video-prompt-generator-10s` untuk produk bebas. Rancang 12-panel storyboard, Canvas 1 prompt video 10s anti-grid (sertakan Foto Model Cewek + Foto Produk), dan Canvas 2 Judul, Caption & 5 Hashtag lalu jalankan Google Flow MCP.',
    skillIds: ['skill-prompt-affiliate-furniture', 'skill-prompt-affiliate-bebas'],
    mcpServerIds: ['google-flow-mcp'],
    memoryResetPerCycle: true,
    tokenRangeMin: 6000,
    tokenRangeMax: 10000,
    status: 'idle',
    currentTask: 'Menunggu brief produk dari Agen Analisis',
    currentContextTokens: 0,
    tokensUsedToday: 0,
    cyclesCompletedToday: 0,
    revisionLoopsToday: 0,
  },
  upload: {
    id: 'upload',
    name: 'Agen Upload',
    role: 'Anti-Shadowban Distributor',
    deskLabel: 'DESK 03 · UPLOAD',
    accentColor: '#10b981',
    modelId: 'gemini-2.5-flash',
    systemPrompt:
      'Anda adalah Agen Upload Affiliate. Periksa hasil render Google Flow, buat caption unik & hashtag relevan, lalu panggil Affiliate Upload MCP dengan random delay anti-shadowban.',
    skillIds: ['skill-anti-shadowban-upload'],
    mcpServerIds: ['telegram-mcp', 'affiliate-upload-mcp'],
    memoryResetPerCycle: true,
    tokenRangeMin: 1200,
    tokenRangeMax: 1800,
    status: 'idle',
    currentTask: 'Standby menjaga antrean upload & jeda acak',
    currentContextTokens: 0,
    tokensUsedToday: 0,
    cyclesCompletedToday: 0,
    revisionLoopsToday: 0,
  },
  manajer: {
    id: 'manajer',
    name: 'Agen Manajer',
    role: 'QA, Cost Guard & Memory Resetter',
    deskLabel: 'DESK 04 · MANAJER',
    accentColor: '#f59e0b',
    modelId: 'gemini-2.5-flash',
    systemPrompt:
      'Anda adalah Manajer Kantor Virtual AI. Verifikasi QA siklus, batasi looping revisi, catat biaya token & kredit Flow, dan WAJIB eksekusi reset/clear memory context setiap selesai 1 video.',
    skillIds: ['skill-manager-qa-memory'],
    mcpServerIds: ['office-manager-mcp'],
    memoryResetPerCycle: true,
    tokenRangeMin: 800,
    tokenRangeMax: 1200,
    status: 'idle',
    currentTask: 'Memantau target 30 video/hari & kebersihan context window',
    currentContextTokens: 0,
    tokensUsedToday: 0,
    cyclesCompletedToday: 0,
    revisionLoopsToday: 0,
  },
};

export const DEFAULT_FLOW_ACCOUNTS: GoogleFlowAccount[] = [
  {
    id: 'flow-01',
    label: 'Flow Pool #01 (Primary)',
    email: 'studio.flow01@kantor-ai.id',
    profileDir: 'flow-01',
    dailyLimit: 100,
    usedToday: 0,
    status: 'active',
    cookieHealth: 'valid',
    cooldownUntil: null,
    lastUsedAt: null,
    lastError: null,
    rotationsToday: 0,
  },
  {
    id: 'flow-02',
    label: 'Flow Pool #02 (Alpha)',
    email: 'studio.flow02@kantor-ai.id',
    profileDir: 'flow-02',
    dailyLimit: 100,
    usedToday: 0,
    status: 'active',
    cookieHealth: 'valid',
    cooldownUntil: null,
    lastUsedAt: null,
    lastError: null,
    rotationsToday: 0,
  },
  {
    id: 'flow-03',
    label: 'Flow Pool #03 (Beta)',
    email: 'studio.flow03@kantor-ai.id',
    profileDir: 'flow-03',
    dailyLimit: 100,
    usedToday: 0,
    status: 'active',
    cookieHealth: 'valid',
    cooldownUntil: null,
    lastUsedAt: null,
    lastError: null,
    rotationsToday: 0,
  },
  {
    id: 'flow-04',
    label: 'Flow Pool #04 (Gamma)',
    email: 'studio.flow04@kantor-ai.id',
    profileDir: 'flow-04',
    dailyLimit: 100,
    usedToday: 0,
    status: 'active',
    cookieHealth: 'valid',
    cooldownUntil: null,
    lastUsedAt: null,
    lastError: null,
    rotationsToday: 0,
  },
  {
    id: 'flow-05',
    label: 'Flow Pool #05 (Delta)',
    email: 'studio.flow05@kantor-ai.id',
    profileDir: 'flow-05',
    dailyLimit: 100,
    usedToday: 0,
    status: 'active',
    cookieHealth: 'valid',
    cooldownUntil: null,
    lastUsedAt: null,
    lastError: null,
    rotationsToday: 0,
  },
  {
    id: 'flow-06',
    label: 'Flow Pool #06 (Backup A)',
    email: 'studio.flow06@kantor-ai.id',
    profileDir: 'flow-06',
    dailyLimit: 100,
    usedToday: 0,
    status: 'active',
    cookieHealth: 'valid',
    cooldownUntil: null,
    lastUsedAt: null,
    lastError: null,
    rotationsToday: 0,
  },
  {
    id: 'flow-07',
    label: 'Flow Pool #07 (Backup B)',
    email: 'studio.flow07@kantor-ai.id',
    profileDir: 'flow-07',
    dailyLimit: 100,
    usedToday: 0,
    status: 'active',
    cookieHealth: 'expiring',
    cooldownUntil: null,
    lastUsedAt: null,
    lastError: null,
    rotationsToday: 0,
  },
];

export const DEFAULT_UPLOAD_ACCOUNTS: UploadAccount[] = [
  {
    id: 'tt-acc-1',
    platform: 'tiktok',
    handle: '@racun.tech.harian',
    profileDir: 'tiktok-01',
    publishMode: 'draft',
    enabled: true,
    minDelaySec: 180,
    maxDelaySec: 420,
    maxPerHour: 3,
    uploadedToday: 0,
    status: 'ready',
    nextAllowedAt: null,
    lastUploadedAt: null,
  },
  {
    id: 'tt-acc-2',
    platform: 'tiktok',
    handle: '@spill.hemat.id',
    profileDir: 'tiktok-02',
    publishMode: 'draft',
    enabled: true,
    minDelaySec: 210,
    maxDelaySec: 480,
    maxPerHour: 3,
    uploadedToday: 0,
    status: 'ready',
    nextAllowedAt: null,
    lastUploadedAt: null,
  },
  {
    id: 'sp-acc-1',
    platform: 'shopee',
    handle: 'shopee.video.gadgetku',
    enabled: true,
    minDelaySec: 160,
    maxDelaySec: 360,
    maxPerHour: 4,
    uploadedToday: 0,
    status: 'ready',
    nextAllowedAt: null,
    lastUploadedAt: null,
  },
  {
    id: 'sp-acc-2',
    platform: 'shopee',
    handle: 'shopee.video.homecare',
    enabled: true,
    minDelaySec: 180,
    maxDelaySec: 390,
    maxPerHour: 4,
    uploadedToday: 0,
    status: 'ready',
    nextAllowedAt: null,
    lastUploadedAt: null,
  },
];

export const DEFAULT_MCP_SERVERS: McpServerInfo[] = [
  {
    id: 'shopee-tiktok-mcp',
    name: 'Shopee & TikTok Trends MCP',
    command: 'npx tsx mcp-servers/shopee-tiktok-mcp.ts',
    scriptPath: 'mcp-servers/shopee-tiktok-mcp.ts',
    transport: 'stdio',
    connected: false,
    lastError: null,
    callsToday: 0,
    errorsToday: 0,
    avgLatencyMs: 240,
    lastCalledAt: null,
    tools: [
      {
        name: 'discover_real_tiktok_products',
        description: 'Riset produk real langsung dari TikTok Studio/Marketplace/Viral Search & unduh foto produk.',
      },
      {
        name: 'analyze_tiktok_product',
        description: 'Analisis produk TikTok, tentukan skill Furniture vs Produk Bebas & query keranjang kuning.',
      },
      {
        name: 'fetch_trending_affiliate_products',
        description: 'Ambil daftar produk affiliate dengan skor viral & komisi tertinggi.',
      },
      {
        name: 'get_product_specs',
        description: 'Ambil detail spesifikasi, pain points, dan harga promo terkini.',
      },
    ],
  },
  {
    id: 'google-flow-mcp',
    name: 'Google Flow Pool & Video MCP',
    command: 'npx tsx mcp-servers/google-flow-mcp.ts',
    scriptPath: 'mcp-servers/google-flow-mcp.ts',
    transport: 'stdio',
    connected: false,
    lastError: null,
    callsToday: 0,
    errorsToday: 0,
    avgLatencyMs: 1850,
    lastCalledAt: null,
    tools: [
      {
        name: 'generate_10s_video',
        description: 'Render video 10 detik dari prompt 12-panel & auto-rotate jika kredit habis.',
      },
      {
        name: 'check_pool_credits',
        description: 'Cek sisa kredit 7 akun Google Flow di rotation pool.',
      },
      {
        name: 'rotate_flow_account',
        description: 'Rotasi paksa cookie/session token saat insufficient_credits atau rate_limit_exceeded.',
      },
    ],
  },
  {
    id: 'affiliate-upload-mcp',
    name: 'TikTok & Affiliate Upload MCP',
    command: 'npx tsx mcp-servers/affiliate-upload-mcp.ts',
    scriptPath: 'mcp-servers/affiliate-upload-mcp.ts',
    transport: 'stdio',
    connected: false,
    lastError: null,
    callsToday: 0,
    errorsToday: 0,
    avgLatencyMs: 620,
    lastCalledAt: null,
    tools: [
      {
        name: 'check_shadowban_cooldown',
        description: 'Validasi random delay jitter antar akun sebelum posting.',
      },
      {
        name: 'upload_affiliate_video',
        description: 'Upload video MP4 ke TikTok dengan keranjang affiliate.',
      },
    ],
  },
  {
    id: 'office-manager-mcp',
    name: 'Office Manager & Memory Reset MCP',
    command: 'npx tsx mcp-servers/office-manager-mcp.ts',
    scriptPath: 'mcp-servers/office-manager-mcp.ts',
    transport: 'stdio',
    connected: false,
    lastError: null,
    callsToday: 0,
    errorsToday: 0,
    avgLatencyMs: 95,
    lastCalledAt: null,
    tools: [
      {
        name: 'verify_video_cycle',
        description: 'Audit hasil render, caption, dan biaya token per siklus video.',
      },
      {
        name: 'reset_agent_memory_context',
        description: 'Bersihkan context window seluruh agen setelah 1 video selesai.',
      },
    ],
  },
  {
    id: 'telegram-mcp',
    name: 'Telegram Multi-Account & Group MCP',
    command: 'npx tsx mcp-servers/telegram-mcp.ts',
    scriptPath: 'mcp-servers/telegram-mcp.ts',
    transport: 'stdio',
    connected: false,
    lastError: null,
    callsToday: 0,
    errorsToday: 0,
    avgLatencyMs: 680,
    lastCalledAt: null,
    tools: [
      {
        name: 'list_telegram_accounts',
        description: 'Daftar semua akun Telegram (Chrome QR Web / Bot Token) & grup tujuan.',
      },
      {
        name: 'discover_telegram_targets',
        description: 'Deteksi grup/chat dari akun Telegram Web Chrome atau Bot Token.',
      },
      {
        name: 'test_telegram_connection',
        description: 'Kirim pesan uji koneksi ke chat/grup Telegram terpilih.',
      },
      {
        name: 'send_affiliate_video_telegram',
        description: 'Kirim MP4 resolusi tertinggi + salin caption & ID Keranjang Kuning ke Telegram.',
      },
    ],
  },
];

export const DEFAULT_TELEGRAM_ACCOUNTS: TelegramAccount[] = [
  {
    id: 'tg-acc-1',
    label: 'Telegram Utama',
    authMode: process.env.TELEGRAM_BOT_TOKEN ? 'bot_token' : 'telegram_web',
    profileDir: 'tg-acc-1',
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    defaultTarget: 'Saved Messages',
    sendAsDocument: true,
    enabled: true,
    sentToday: 0,
    lastSentAt: null,
    lastError: null,
    status: process.env.TELEGRAM_BOT_TOKEN ? 'ready' : 'needs_login',
  },
];

export const DEFAULT_PRODUCT_CATALOG: ProductSeed[] = [
  {
    id: 'prod-furn-01',
    productName: 'Rak Susun Minimalis 4 Tingkat Besi Anti Karat',
    category: 'Furniture & Perlengkapan Rumah',
    sourcePlatform: 'tiktok',
    priceIdr: 145000,
    commissionPercent: 18,
    trendScore: 98,
    skillType: 'furniture',
    dimensionsCm: '60 x 35 x 125 cm',
    tiktokProductQuery: 'Rak Susun 4 Tingkat',
    sellingPoints: ['Besi baja tebal tahan beban 40kg', 'Cat powder coating anti karat', 'Roda putar halus hemat tempat'],
  },
  {
    id: 'prod-furn-02',
    productName: 'Meja Belajar Lipat Kayu Minimalis Serbaguna',
    category: 'Furniture & Perlengkapan Rumah',
    sourcePlatform: 'tiktok',
    priceIdr: 115000,
    commissionPercent: 16,
    trendScore: 97,
    skillType: 'furniture',
    dimensionsCm: '80 x 40 x 72 cm',
    tiktokProductQuery: 'Meja Lipat Kayu Minimalis',
    sellingPoints: ['Rangka besi kokoh anti goyang', 'Papan MDF tebal laminasi anti air', 'Lipat ringkas simpan di sudut'],
  },
  {
    id: 'prod-01',
    productName: 'Juicer Portable USB-C 6 Bilah Stainless',
    category: 'Dapur & Rumah',
    sourcePlatform: 'tiktok',
    priceIdr: 89000,
    commissionPercent: 15,
    trendScore: 96,
    skillType: 'bebas',
    tiktokProductQuery: 'Juicer Portable USB',
    sellingPoints: ['Baterai tahan 15x blend', 'Anti bocor seal silikon', 'Cuci otomatis 5 detik'],
  },
  {
    id: 'prod-02',
    productName: 'MagSafe Powerbank Ultra-Slim 10.000mAh',
    category: 'Gadget & Aksesoris',
    sourcePlatform: 'shopee',
    priceIdr: 179000,
    commissionPercent: 12,
    trendScore: 94,
    sellingPoints: ['Magnet super kuat N52', 'Fast charge 22.5W', 'Tipis cuma 12mm'],
  },
  {
    id: 'prod-03',
    productName: 'Serum Niacinamide 10% + Vitamin C Glass Skin',
    category: 'Skincare & Beauty',
    sourcePlatform: 'tiktok',
    priceIdr: 58000,
    commissionPercent: 20,
    trendScore: 98,
    sellingPoints: ['Cerah dalam 7 hari', 'Tekstur cepat meresap', 'BPOM & non-lengket'],
  },
  {
    id: 'prod-04',
    productName: 'Vacuum Cleaner Mobil Wireless 12.000Pa',
    category: 'Otomotif & Rumah',
    sourcePlatform: 'shopee',
    priceIdr: 135000,
    commissionPercent: 14,
    trendScore: 91,
    sellingPoints: ['Daya hisap badai 12kPa', 'Bisa mode blower debu', 'Filter HEPA cuci ulang'],
  },
  {
    id: 'prod-05',
    productName: 'TWS ANC Gaming Low-Latency LED Display',
    category: 'Audio & Gadget',
    sourcePlatform: 'tiktok',
    priceIdr: 119000,
    commissionPercent: 16,
    trendScore: 93,
    sellingPoints: ['Active Noise Cancelling', 'Baterai total 36 jam', 'Delay 40ms ultra rendah'],
  },
  {
    id: 'prod-06',
    productName: 'Lampu Meja Monitor LED Bar RGB Touch Control',
    category: 'Setup Meja Kerja',
    sourcePlatform: 'shopee',
    priceIdr: 149000,
    commissionPercent: 13,
    trendScore: 89,
    sellingPoints: ['Anti silau layar monitor', '3 mode suhu warna', 'Backlight RGB estetik'],
  },
  {
    id: 'prod-07',
    productName: 'Kipas Leher Portable Bladeless Silent Cooling',
    category: 'Travel & Lifestyle',
    sourcePlatform: 'tiktok',
    priceIdr: 79000,
    commissionPercent: 18,
    trendScore: 95,
    sellingPoints: ['Aman tidak nyangkut rambut', '360 derajat angin sejuk', 'Hening di bawah 25dB'],
  },
  {
    id: 'prod-08',
    productName: 'Dispenser Sabun Otomatis Sensor Foam',
    category: 'Rumah Estetik',
    sourcePlatform: 'shopee',
    priceIdr: 68000,
    commissionPercent: 15,
    trendScore: 88,
    sellingPoints: ['Sensor IR 0.25 detik', 'Busa lembut hemat sabun', 'Rechargeable USB-C'],
  },
  {
    id: 'prod-09',
    productName: 'Catokan Rambut Mini Ceramic Cordless',
    category: 'Beauty Tools',
    sourcePlatform: 'tiktok',
    priceIdr: 125000,
    commissionPercent: 17,
    trendScore: 92,
    sellingPoints: ['Panas dalam 20 detik', 'Muat masuk tas kecil', 'Pelapis keramik anti kusut'],
  },
  {
    id: 'prod-10',
    productName: 'Smartwatch AMOLED Calling & Strap Magnet',
    category: 'Wearables',
    sourcePlatform: 'shopee',
    priceIdr: 229000,
    commissionPercent: 11,
    trendScore: 90,
    sellingPoints: ['Layar AMOLED tajam', 'Tahan air IP68', 'Bisa angkat telepon'],
  },
  {
    id: 'prod-11',
    productName: 'Mop Pel Lantai Peras Otomatis Microfiber',
    category: 'Kebersihan Rumah',
    sourcePlatform: 'tiktok',
    priceIdr: 95000,
    commissionPercent: 15,
    trendScore: 87,
    sellingPoints: ['Tangan tetap kering bersih', 'Putar 360 sudut sempit', 'Kain microfiber tebal'],
  },
  {
    id: 'prod-12',
    productName: 'Tripod Tongsis Selfie 1.7m + Remote Bluetooth',
    category: 'Konten Kreator',
    sourcePlatform: 'shopee',
    priceIdr: 84000,
    commissionPercent: 16,
    trendScore: 93,
    sellingPoints: ['Tinggi maksimal 170cm', 'Kaki 4 stabil anti goyang', 'Remote Bluetooth 10m'],
  },
  {
    id: 'prod-13',
    productName: 'Botol Minum Insulated Stainless 1L Sedotan',
    category: 'Olahraga & Lifestyle',
    sourcePlatform: 'tiktok',
    priceIdr: 109000,
    commissionPercent: 14,
    trendScore: 91,
    sellingPoints: ['Dingin tahan 24 jam', 'Anti embun di luar', 'Warna pastel aesthetic'],
  },
  {
    id: 'prod-14',
    productName: 'Keyboard Mechanical Wireless 75% Hot-Swap',
    category: 'Setup Meja Kerja',
    sourcePlatform: 'shopee',
    priceIdr: 289000,
    commissionPercent: 10,
    trendScore: 94,
    sellingPoints: ['Suara creamy thocky', 'Tri-mode Bluetooth/2.4G', 'Switch bisa diganti'],
  },
  {
    id: 'prod-15',
    productName: 'Sunscreen Mist SPF 50 PA++++ Anti Whitecast',
    category: 'Skincare & Beauty',
    sourcePlatform: 'tiktok',
    priceIdr: 64000,
    commissionPercent: 22,
    trendScore: 97,
    sellingPoints: ['Reapply di atas makeup', 'Tidak perih di mata', 'Ringan seperti air'],
  },
  {
    id: 'prod-16',
    productName: 'Rak Bumbu Dapur Putar 360 Anti Karat',
    category: 'Dapur & Rumah',
    sourcePlatform: 'shopee',
    priceIdr: 55000,
    commissionPercent: 16,
    trendScore: 86,
    sellingPoints: ['Hemat ruang kabinet', 'Putaran halus bearing baja', 'Material tebal kokoh'],
  },
  {
    id: 'prod-17',
    productName: 'Mic Wireless Clip-On Dual Channel Type-C',
    category: 'Konten Kreator',
    sourcePlatform: 'tiktok',
    priceIdr: 112000,
    commissionPercent: 18,
    trendScore: 95,
    sellingPoints: ['Noise reduction otomatis', 'Plug and play tanpa app', 'Jarak jangkau 20m'],
  },
  {
    id: 'prod-18',
    productName: 'Pembersih Sepatu Foam Tanpa Bilas + Sikat',
    category: 'Fashion Care',
    sourcePlatform: 'shopee',
    priceIdr: 45000,
    commissionPercent: 20,
    trendScore: 89,
    sellingPoints: ['Bersih dalam 2 menit', 'Aman untuk suede/kanvas', 'Aroma segar lemon'],
  },
  {
    id: 'prod-19',
    productName: 'Teko Listrik Lipat Silikon Portable Travel',
    category: 'Travel & Lifestyle',
    sourcePlatform: 'tiktok',
    priceIdr: 118000,
    commissionPercent: 14,
    trendScore: 88,
    sellingPoints: ['Muat koper kabin', 'Matikan otomatis saat mendidih', 'Food grade silikon'],
  },
  {
    id: 'prod-20',
    productName: 'Holder HP Magnetik Mobil Dashboard Rotasi',
    category: 'Otomotif',
    sourcePlatform: 'shopee',
    priceIdr: 49000,
    commissionPercent: 18,
    trendScore: 90,
    sellingPoints: ['Tempel kuat jalan bergelombang', 'Lipat ringkas saat tak dipakai', 'Universal semua HP'],
  },
  {
    id: 'prod-21',
    productName: 'Lip Tint Velvet Matte Transferproof 6 Shades',
    category: 'Skincare & Beauty',
    sourcePlatform: 'tiktok',
    priceIdr: 42000,
    commissionPercent: 24,
    trendScore: 96,
    sellingPoints: ['Tahan makan berminyak', 'Tidak bikin bibir kering', 'Pigmentasi sekali oles'],
  },
  {
    id: 'prod-22',
    productName: 'Timbangan Kopi Digital Timer Akurasi 0.1g',
    category: 'Dapur & Rumah',
    sourcePlatform: 'shopee',
    priceIdr: 99000,
    commissionPercent: 15,
    trendScore: 87,
    sellingPoints: ['Sensor presisi 0.1 gram', 'Timer pour-over built-in', 'Silicone pad tahan panas'],
  },
  {
    id: 'prod-23',
    productName: 'Senter Kepala LED Super Terang Zoom USB',
    category: 'Outdoor & Darurat',
    sourcePlatform: 'tiktok',
    priceIdr: 65000,
    commissionPercent: 17,
    trendScore: 85,
    sellingPoints: ['Sorot hingga 300 meter', 'Tahan hujan IPX5', 'Bisa jadi powerbank darurat'],
  },
  {
    id: 'prod-24',
    productName: 'Organizer Kabel Meja Bawah Desk Tray Besi',
    category: 'Setup Meja Kerja',
    sourcePlatform: 'shopee',
    priceIdr: 74000,
    commissionPercent: 14,
    trendScore: 88,
    sellingPoints: ['Pasang tanpa bor meja', 'Menampung stopkontak besar', 'Meja langsung rapi'],
  },
  {
    id: 'prod-25',
    productName: 'Parfum Mobil Aroma Kopi & Vanilla Luxury',
    category: 'Otomotif',
    sourcePlatform: 'tiktok',
    priceIdr: 39000,
    commissionPercent: 22,
    trendScore: 92,
    sellingPoints: ['Tahan hingga 60 hari', 'Botol kaca aesthetic', 'Hilangkan bau apek AC'],
  },
  {
    id: 'prod-26',
    productName: 'Stand Laptop Aluminium Lipat Ergonomis',
    category: 'Setup Meja Kerja',
    sourcePlatform: 'shopee',
    priceIdr: 79000,
    commissionPercent: 15,
    trendScore: 91,
    sellingPoints: ['Beban kuat hingga 15kg', 'Anti leher pegal', 'Sirkulasi udara laptop adem'],
  },
  {
    id: 'prod-27',
    productName: 'Hair Dryer Ionic Cepat Kering Low Watt 800W',
    category: 'Beauty Tools',
    sourcePlatform: 'tiktok',
    priceIdr: 139000,
    commissionPercent: 15,
    trendScore: 93,
    sellingPoints: ['Rambut halus bebas frizz', 'Aman listrik kosan 900VA', 'Angin kencang stabil'],
  },
  {
    id: 'prod-28',
    productName: 'Kotak Penyimpanan Sepatu Transparan Magnet',
    category: 'Rumah Estetik',
    sourcePlatform: 'shopee',
    priceIdr: 59000,
    commissionPercent: 16,
    trendScore: 89,
    sellingPoints: ['Pintu akrilik magnet jernih', 'Bisa ditumpuk kokoh', 'Muat sneakers size 45'],
  },
  {
    id: 'prod-29',
    productName: 'Charger GaN 65W 3-Port Fast Charging PD',
    category: 'Gadget & Aksesoris',
    sourcePlatform: 'tiktok',
    priceIdr: 169000,
    commissionPercent: 13,
    trendScore: 94,
    sellingPoints: ['Cas laptop + 2 HP sekaligus', 'Ukuran mini tidak panas', 'Proteksi overcharge'],
  },
  {
    id: 'prod-30',
    productName: 'Cermin Rias LED Meja Touch Dimmer Rechargeable',
    category: 'Beauty Tools',
    sourcePlatform: 'shopee',
    priceIdr: 82000,
    commissionPercent: 17,
    trendScore: 91,
    sellingPoints: ['3 warna cahaya natural', 'Sudut kemiringan fleksibel', 'Bisa lipat bawa traveling'],
  },
];

export const DEFAULT_CONFIG: OfficeConfig = {
  officeName: 'KANTOR AI · Affiliate Studio 3D',
  targetVideosPerDay: 30,
  videoDurationSec: 10,
  retryProbability: 0.45,
  revisionLoopProbability: 0.15,
  simSpeed: 20,
  executionMode: 'simulation',
  platformMode: 'tiktok_only',
  videoEngine: 'simulation',
  tiktokUploadEngine: 'simulation',
  deliveryMode: 'telegram',
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramSendAsDocument: true,
  selectedFlowAccountId: 'flow-01',
  selectedUploadAccountId: 'tt-acc-1',
  selectedTelegramAccountId: 'tg-acc-1',
  selectedTelegramGroupId: '',
  veoModel: 'veo-3.1-fast-generate-001',
  tiktokPublishMode: 'draft',
  tiktokPrivacyLevel: 'SELF_ONLY',
  tiktokAccessToken: process.env.TIKTOK_ACCESS_TOKEN || '',
  sharedBrowserProfile: true,
  realTimeUploadDelay: true,
  fastUploadMode: true,
  requireYellowBasket: true,
  maxSavedUploadedVideos: 5,
  defaultModelImagePath: DEFAULT_MODEL_FILE,
  defaultModelImageUrl: DEFAULT_MODEL_PUBLIC_URL,
  defaultModelDescription: DEFAULT_MODEL_VISUAL_DESC,
  preferredSkillType: 'auto',
  preferredResearchNiche: '',
  autoResearchTikTok: true,
  uiExperienceMode: 'simple',
  orchestratorFramework: 'built_in',
  autoResetMemoryPerCycle: true,
  antiShadowbanEnabled: true,
  idrPerUsd: 16000,
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
};

export function createInitialMetrics(): OfficeDailyMetrics {
  const today = new Date().toISOString().slice(0, 10);
  return {
    dateKey: today,
    videosCompleted: 0,
    videosFailed: 0,
    flowGenerationsTotal: 0,
    flowRetriesTotal: 0,
    flowAccountRotations: 0,
    revisionLoopsTotal: 0,
    tokensTotal: 0,
    tokensByAgent: {
      analisis: 0,
      editor: 0,
      upload: 0,
      manajer: 0,
    },
    costTotalUsd: 0,
    memoryResetsCount: 0,
    peakContextWindowWithoutResetEstimate: 0,
  };
}

export function createDefaultOfficeState(): OfficeRuntimeState {
  return {
    isRunningBatch: false,
    isPaused: false,
    activeJobId: null,
    activeBatchRemaining: 0,
    activeBatchTotal: 0,
    activeBatchProcessed: 0,
    batchProgressPercent: 0,
    batchStatusLabel: '',
    activeFloor: null,
    config: structuredClone(DEFAULT_CONFIG),
    agents: structuredClone(DEFAULT_AGENTS),
    skills: structuredClone(DEFAULT_SKILLS),
    flowAccounts: structuredClone(DEFAULT_FLOW_ACCOUNTS),
    uploadAccounts: structuredClone(DEFAULT_UPLOAD_ACCOUNTS),
    telegramAccounts: structuredClone(DEFAULT_TELEGRAM_ACCOUNTS),
    telegramGroups: [],
    mcpServers: structuredClone(DEFAULT_MCP_SERVERS),
    productCatalog: structuredClone(DEFAULT_PRODUCT_CATALOG),
    jobs: [],
    events: [
      {
        id: 'evt-boot',
        timestamp: new Date().toISOString(),
        type: 'state_sync',
        label: 'Kantor Virtual AI siap beroperasi (4 Lt.1 TikTok + 4 Lt.2 Shopee)',
        detail: 'Arsitektur Hybrid aktif: Claude 3.7 Sonnet (Editor) + Gemini 2.5 Flash (Analisis, Upload, Manajer). 7 akun Google Flow siap rotasi.',
      },
    ],
    reminders: [
      {
        id: 'rem-boot-1',
        severity: 'info',
        floor: 'tiktok',
        speakerId: 'reminder-floor1',
        speakerName: 'Asisten Lantai 1 (TikTok)',
        title: 'Siap Riset Produk & Upload Otomatis',
        message: 'Tim TikTok siap riset produk asli dari TikTok yang berpotensi laku, bikin video dengan Foto Model, lalu upload + Keranjang Kuning.',
        suggestedAction: {
          label: 'Jalankan 1 Video',
          endpoint: '/api/batch/single',
        },
        timestamp: new Date().toISOString(),
        dismissed: false,
      },
      {
        id: 'rem-boot-2',
        severity: 'info',
        floor: 'shopee',
        speakerId: 'reminder-floor2',
        speakerName: 'Asisten Lantai 2',
        title: 'Stok Akun Pembuat Video Siap',
        message: 'Akun Google Flow siap bergantian otomatis kalau poin/kredit salah satu akun habis.',
        suggestedAction: {
          label: 'Isi Ulang Kuota',
          endpoint: '/api/flow-accounts/recharge',
        },
        timestamp: new Date().toISOString(),
        dismissed: false,
      },
    ],
    chatHistory: {},
    metrics: createInitialMetrics(),
    productSnapshots: {},
    researchCursor: 0,
    lastTopProductIds: [],
  };
}
