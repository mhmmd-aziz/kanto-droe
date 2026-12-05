import type { AgentId, ChatMessage, FloorId, OfficeRuntimeState, VideoJob, WorkerNodeId } from '../shared/types';
import { MODEL_SPECS, formatIdr } from '../shared/models';
import { officeStore } from './store';
import { officeOrchestrator } from './orchestrator';
import { callLiveLlmIfConfigured, type LiveLlmTurn } from './liveLlm';
import { getBrowserProfileStatus, type ProfileSessionStatus } from './providers/browserSession';
import { getVideoStorageSummary } from './videoStorage';

export interface WorkerPersona {
  id: WorkerNodeId;
  name: string;
  roleTitle: string;
  floor: FloorId | 'cross';
  floorLabel: string;
  agentRole?: AgentId;
  isReminder: boolean;
}

export const WORKER_PERSONAS: Record<WorkerNodeId, WorkerPersona> = {
  'tiktok-analisis': {
    id: 'tiktok-analisis',
    name: 'Raka (Analisis TikTok)',
    roleTitle: 'Trend & Product Hunter',
    floor: 'tiktok',
    floorLabel: 'Lantai 1: TikTok Studio',
    agentRole: 'analisis',
    isReminder: false,
  },
  'tiktok-editor': {
    id: 'tiktok-editor',
    name: 'Nadia (Editor TikTok)',
    roleTitle: '12-Panel Storyboard & Flow Producer',
    floor: 'tiktok',
    floorLabel: 'Lantai 1: TikTok Studio',
    agentRole: 'editor',
    isReminder: false,
  },
  'tiktok-upload': {
    id: 'tiktok-upload',
    name: 'Bagas (Upload TikTok)',
    roleTitle: 'TikTok Anti-Shadowban Distributor',
    floor: 'tiktok',
    floorLabel: 'Lantai 1: TikTok Studio',
    agentRole: 'upload',
    isReminder: false,
  },
  'tiktok-manajer': {
    id: 'tiktok-manajer',
    name: 'Sinta (Manajer TikTok)',
    roleTitle: 'QA, Biaya & Memory Resetter',
    floor: 'tiktok',
    floorLabel: 'Lantai 1: TikTok Studio',
    agentRole: 'manajer',
    isReminder: false,
  },
  'shopee-analisis': {
    id: 'shopee-analisis',
    name: 'Damar (Analisis Shopee)',
    roleTitle: 'Shopee Commission & Spec Hunter',
    floor: 'shopee',
    floorLabel: 'Lantai 2: Shopee Studio',
    agentRole: 'analisis',
    isReminder: false,
  },
  'shopee-editor': {
    id: 'shopee-editor',
    name: 'Tara (Editor Shopee)',
    roleTitle: '12-Panel Storyboard & Flow Producer',
    floor: 'shopee',
    floorLabel: 'Lantai 2: Shopee Studio',
    agentRole: 'editor',
    isReminder: false,
  },
  'shopee-upload': {
    id: 'shopee-upload',
    name: 'Fajar (Upload Shopee)',
    roleTitle: 'Shopee Video Anti-Shadowban',
    floor: 'shopee',
    floorLabel: 'Lantai 2: Shopee Studio',
    agentRole: 'upload',
    isReminder: false,
  },
  'shopee-manajer': {
    id: 'shopee-manajer',
    name: 'Laras (Manajer Shopee)',
    roleTitle: 'QA, Biaya & Memory Resetter',
    floor: 'shopee',
    floorLabel: 'Lantai 2: Shopee Studio',
    agentRole: 'manajer',
    isReminder: false,
  },
  'reminder-floor1': {
    id: 'reminder-floor1',
    name: 'Kiki (Pengingat Lt. 1 & Tangga)',
    roleTitle: 'Patroli Pengingat & Koordinator TikTok',
    floor: 'tiktok',
    floorLabel: 'Lantai 1 & Tangga',
    isReminder: true,
  },
  'reminder-floor2': {
    id: 'reminder-floor2',
    name: 'Bima (Pengingat Lt. 2 Shopee)',
    roleTitle: 'Patroli Pengingat & Audit Kredit Flow',
    floor: 'shopee',
    floorLabel: 'Lantai 2: Shopee Studio',
    isReminder: true,
  },
};

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function summarizeRawError(raw?: string | null): string {
  if (!raw) return '';
  const clean = raw.replace(/\u001b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').trim();
  if (/react-joyride|TUXModal-overlay|floating-ui-portal/i.test(clean)) {
    return 'Popup onboarding/modal di TikTok Studio menutupi tombol saat upload (perlu tutup popup sebelum klik).';
  }
  if (/glue-cookie-notification-bar/i.test(clean)) {
    return 'Banner cookie Google Flow di bawah layar menutupi tombol submit.';
  }
  if (/"videoFilePath":\s*null|"videoAssetId":/i.test(clean)) {
    return 'Google Flow MCP sempat membaca mode simulasi sehingga file MP4 belum dihasilkan.';
  }
  return clean.split(/Call log:/i)[0].trim().slice(0, 260);
}

function resolveTargetJob(state: OfficeRuntimeState, lower: string): VideoJob | undefined {
  const numMatch = lower.match(/(?:#|video\s*(?:ke[-\s]*)?|proses\s*(?:video\s*)?#?)(\d{1,3})/i);
  if (numMatch) {
    const num = Number(numMatch[1]);
    const exactCycle = state.jobs.find((j) => j.cycleNumber === num);
    if (exactCycle) return exactCycle;
  }
  for (const job of state.jobs.slice(0, 12)) {
    const tokens = job.productName
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    if (tokens.some((w) => lower.includes(w))) {
      return job;
    }
  }
  if (state.activeJobId) {
    return state.jobs.find((j) => j.id === state.activeJobId) ?? state.jobs[0];
  }
  return state.jobs[0];
}

const INDONESIAN_NUMBERS: Record<string, number> = {
  satu: 1,
  sebuah: 1,
  dua: 2,
  tiga: 3,
  empat: 4,
  lima: 5,
  enam: 6,
  tujuh: 7,
  delapan: 8,
  sembilan: 9,
  sepuluh: 10,
};

function parseRequestedCount(lower: string): number | null {
  const numProductMatch = lower.match(
    /\b(\d{1,2})\s*(?:produk|video|tiket|konten|barang|item|klip|buah)\b/i
  );
  if (numProductMatch) {
    return Math.max(1, Math.min(20, Number(numProductMatch[1])));
  }
  const wordMatch = lower.match(
    /\b(satu|sebuah|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh)\s*(?:produk|video|tiket|konten|barang|item|klip)?\b/i
  );
  if (wordMatch) {
    return INDONESIAN_NUMBERS[wordMatch[1].toLowerCase()] ?? null;
  }
  const bareNum = lower.match(/\b(?:edit|buat|buatkan|bikin|bikinkan|bikinin|produksi|garap|garapin|kerjakan|kerjain|render|siapkan|siapin|jalankan|mulai)\s+(\d{1,2})\b/i);
  if (bareNum) {
    return Math.max(1, Math.min(20, Number(bareNum[1])));
  }
  return null;
}

function parseNicheHint(lower: string): string | undefined {
  if (/(furniture|furnitur|meja|kursi|rak|lemari|rumah|dekorasi)/i.test(lower)) {
    return 'furniture rumah minimalis estetik';
  }
  if (/(skincare|serum|sunscreen|kecantikan|beauty|wajah)/i.test(lower)) {
    return 'skincare kecantikan viral';
  }
  if (/(dapur|masak|panci|blender|juicer)/i.test(lower)) {
    return 'alat dapur praktis viral';
  }
  if (/(gadget|hp|elektronik|tws|charger|powerbank)/i.test(lower)) {
    return 'aksesoris hp gadget unik';
  }
  return undefined;
}

function parseDurationHint(lower: string): number | undefined {
  const m = lower.match(/(?:durasi|panjang|lama)?\s*(\d{1,2})\s*(?:detik|dtk|sec)\b/i);
  if (!m) return undefined;
  return Math.max(8, Math.min(15, Number(m[1])));
}

interface ChatCommandOutcome {
  actionExecuted: string;
  customReply: string;
}

function tryExecuteChatCommand(
  persona: WorkerPersona,
  rawMessage: string,
  lower: string
): ChatCommandOutcome | undefined {
  const state = officeStore.getState();

  const hasExplicitActionVerb =
    /\b(edit|buat|buatkan|bikin|bikinkan|bikinin|produksi|garap|garapin|kerjakan|kerjain|olah|render|siapkan|siapin|eksekusi|upload|posting|jalankan|mulai|start|riset\s+ulang|perbarui\s+riset|isi\s+ulang|recharge|rotasi|rotate|jeda|pause|lanjutkan|resume|stop|hentikan|berhenti|aktifkan|ubah|set|ganti)\b/i.test(
      lower
    );

  // Never fire commands for pure informational questions
  const isPureQuestion =
    /^(apa|apakah|kenapa|mengapa|kok|gimana|bagaimana|berapa|kapan|mana|siapa|sudahkah)\b/i.test(lower) ||
    (/\b(kenapa|mengapa|kok|gimana|bagaimana|apa saja|berapa|status|jelaskan|penyebab|alasan)\b/i.test(lower) &&
      !hasExplicitActionVerb);
  if (isPureQuestion) return undefined;

  // Immediate execution stop / pause / resume / pool controls
  if (/^(tolong\s+)?(lanjutkan|resume|teruskan)(\s+batch|\s+proses)?$/i.test(lower)) {
    officeOrchestrator.resumeBatch();
    return {
      actionExecuted: 'Batch dilanjutkan kembali',
      customReply: `Siap (${persona.name}), produksi batch sudah dilanjutkan kembali. Pantau progres persen (%) di atas.`,
    };
  }
  if (/^(tolong\s+)?(jeda|pause)(\s+batch|\s+dulu|\s+sebentar)?$/i.test(lower)) {
    officeOrchestrator.pauseBatch();
    return {
      actionExecuted: 'Batch dijeda sementara',
      customReply: `Siap (${persona.name}), antrean batch dijeda sementara di ${state.batchProgressPercent ?? 0}%. Ketik "lanjutkan" kapan saja untuk meneruskan.`,
    };
  }
  if (/^(tolong\s+)?(stop|hentikan|berhenti|batalkan)(\s+batch|\s+produksi|\s+sekarang)?$/i.test(lower)) {
    officeOrchestrator.stopBatch();
    return {
      actionExecuted: 'Batch dihentikan',
      customReply: `Siap (${persona.name}), proses batch dihentikan sekarang.`,
    };
  }
  if (/(isi ulang|recharge|topup|reset kredit|penuh)/i.test(lower)) {
    state.flowAccounts.forEach((acc) => {
      if (acc.status !== 'disabled') {
        acc.usedToday = 0;
        acc.status = 'active';
        acc.lastError = null;
      }
    });
    officeStore.scheduleSave();
    officeOrchestrator.broadcastState();
    return {
      actionExecuted: 'Kredit akun Google Flow diisi ulang',
      customReply: `Siap (${persona.name}), kredit seluruh akun Google Flow Pool sudah di-reset penuh.`,
    };
  }
  if (/^(tolong\s+)?(rotasi|ganti akun flow|rotate)\b/i.test(lower)) {
    const next = officeOrchestrator.triggerManualFlowRotation('Permintaan lewat chat pekerja');
    const txt = next ? `Rotasi ke ${next.label}` : 'Pool akun Google Flow penuh';
    return {
      actionExecuted: txt,
      customReply: `Siap (${persona.name}): ${txt}.`,
    };
  }

  // Storage / auto-prune shortcuts via agent chat
  const zeroKeepMatch = /(langsung\s+hapus(?:\s+semua)?\s+(?:video\s+)?(?:setelah|sesudah|habis|pas)\s+(?:di)?upload|simpan\s*0\s*video)/i.test(
    lower
  );
  const maxKeepMatch = lower.match(
    /(?:simpan|sisakan|batas(?:i)?|maks(?:imal)?)\s*(?:simpan\s*)?(?:maks(?:imal)?\s*)?(\d+)\s*(?:video|mp4|file)/i
  );
  if (zeroKeepMatch || maxKeepMatch) {
    const maxKeep = zeroKeepMatch
      ? 0
      : Math.max(0, Math.min(50, parseInt(maxKeepMatch![1], 10) || 5));
    const pruned = officeOrchestrator.pruneVideosNow(maxKeep);
    const freedMb = (pruned.freedBytes / (1024 * 1024)).toFixed(1);
    const remMb = (pruned.totalRemainingBytes / (1024 * 1024)).toFixed(1);
    return {
      actionExecuted: `Batas simpan video diset ke ${maxKeep} MP4 (${pruned.deletedFiles.length} file lama dihapus)`,
      customReply: `Siap (${persona.name}), batas penyimpanan video setelah upload diatur ke maksimal ${maxKeep} MP4 terbaru.\n- Dihapus sekarang: ${pruned.deletedFiles.length} file lama (${freedMb} MB dibebaskan)\n- Tersisa di folder data/videos: ${pruned.keptMp4Files.length} MP4 (${remMb} MB).`,
    };
  }

  if (
    /((hapus|bersihkan|buang|rapikan|clean|prune)\s+(?:video\s+lama|storage|disk|cache\s+video|mp4)|hemat\s+storage)/i.test(
      lower
    )
  ) {
    const pruned = officeOrchestrator.pruneVideosNow();
    const freedMb = (pruned.freedBytes / (1024 * 1024)).toFixed(1);
    const remMb = (pruned.totalRemainingBytes / (1024 * 1024)).toFixed(1);
    const maxKeep = state.config.maxSavedUploadedVideos ?? 5;
    return {
      actionExecuted: `Storage video dibersihkan (${pruned.deletedFiles.length} file dihapus)`,
      customReply: `Siap (${persona.name}), pembersihan storage selesai (aturan simpan maks. ${maxKeep} MP4 terbaru).\n- Dihapus: ${pruned.deletedFiles.length} file (${freedMb} MB dibebaskan)\n- Tersisa: ${pruned.keptMp4Files.length} MP4 (${remMb} MB).`,
    };
  }

  // Configuration shortcuts via agent chat
  if (/(aktifkan|pakai|ubah|set).*(mode\s*)?cepat|upload\s+cepat/i.test(lower) && !/(edit|buat|buatkan|produksi|garap)\s+\d+/i.test(lower)) {
    state.config.fastUploadMode = true;
    officeStore.persistNow();
    officeOrchestrator.broadcastState();
    return {
      actionExecuted: 'Mode Upload Cepat diaktifkan (Video #1 langsung upload)',
      customReply: `Siap (${persona.name}), Mode Upload Cepat diaktifkan: Video #1 langsung upload (0s jeda) dan antar-video batch cukup 20-45 detik.`,
    };
  }

  // Re-research showcase products only
  if (
    /^(tolong\s+|coba\s+)?(perbarui\s+riset|riset\s+(?:ulang\s+)?produk|cari\s+produk\s+(?:laris|etalase|teratas))/i.test(
      lower
    ) &&
    !/(edit|buat|buatkan|bikinkan|produksi|garap|upload)/i.test(lower)
  ) {
    const niche = parseNicheHint(lower);
    void officeOrchestrator.runRealTikTokResearch(niche, 12);
    return {
      actionExecuted: `Riset produk Etalase TikTok dijalankan${niche ? ` (${niche})` : ''}`,
      customReply: `Siap (${persona.name}), agen analisis sedang memindai produk teratas Etalase TikTok langsung di Chrome${
        niche ? ` untuk kategori ${niche}` : ''
      }.`,
    };
  }

  // Top-N products or multi-video affiliate production command (e.g. "edit 5 produk teratas dan upload ada keranjangnya")
  const requestedCount = parseRequestedCount(lower);
  const mentionsTopProducts = /(teratas|terlaris|paling\s+laku|etalase|showcase|top\s*\d*|unggulan|laris)/i.test(lower);
  const mentionsBatchDaily = /(30|batch|harian)/i.test(lower);
  const wantsEditOrProduce = /(edit|buat|buatkan|bikin|bikinkan|bikinin|produksi|garap|garapin|kerjakan|kerjain|olah|render|siapkan|siapin|eksekusi|proses|jalankan|mulai|start)/i.test(
    lower
  );

  if (wantsEditOrProduce && (requestedCount !== null || mentionsTopProducts || mentionsBatchDaily)) {
    const count =
      requestedCount ??
      (mentionsBatchDaily ? state.config.targetVideosPerDay : 5);
    const durationSec = parseDurationHint(lower) ?? state.config.videoDurationSec ?? 10;
    const wantsYellowBasket =
      /(keranjang|etalase|showcase|taut)/i.test(lower) || state.config.requireYellowBasket !== false;
    const publishMode: 'draft' | 'publish' | undefined = /(draft|draf)/i.test(lower)
      ? 'draft'
      : /(posting\s+langsung|langsung\s+posting|publish|terbit)/i.test(lower)
      ? 'publish'
      : undefined;
    const niche = parseNicheHint(lower);

    // Pre-flight check Chrome login in real browser mode
    const browserStatus = getBrowserProfileStatus('flow-01');
    if (state.config.videoEngine === 'google_flow_browser' && !browserStatus.flowLoggedIn) {
      return {
        actionExecuted: 'Perlu login Google Flow terlebih dahulu',
        customReply: `${persona.name}: Sebelum saya jalankan ${count} video di Google Flow (${durationSec} detik), akun Google Flow belum login di Chrome Studio. Silakan klik "Masuk Google Flow & TikTok" di tab Mulai Otomatis / Akun & Login dulu ya.`,
      };
    }
    if (state.config.tiktokUploadEngine === 'tiktok_studio_browser' && !browserStatus.tiktokLoggedIn) {
      return {
        actionExecuted: 'Perlu login TikTok Studio terlebih dahulu',
        customReply: `${persona.name}: Sebelum saya upload ${count} produk dengan keranjang kuning, akun TikTok Studio belum login di Chrome Studio. Silakan klik "Masuk Google Flow & TikTok" di tab Mulai Otomatis / Akun & Login dulu.`,
      };
    }

    const res = officeOrchestrator.startTopProductsBatch({
      count,
      niche,
      requireYellowBasket: wantsYellowBasket,
      publishMode,
      durationSec,
      refreshResearch: /(riset\s+ulang|scan\s+ulang|perbarui)/i.test(lower),
    });

    if (!res.started) {
      return {
        actionExecuted: 'Batch sedang berjalan',
        customReply: `${persona.name}: ${res.message} Saat ini progres berjalan di ${state.batchProgressPercent ?? 0}%.`,
      };
    }

    const effectivePublish = publishMode ?? state.config.tiktokPublishMode;
    const previewLines = res.predictedProducts
      .map(
        (p, idx) =>
          `${idx + 1}. ${p.productName}${p.tiktokProductId ? ` (ID Keranjang ${p.tiktokProductId})` : ''}`
      )
      .join('\n');

    return {
      actionExecuted: `Batch ${count} produk teratas dimulai (${durationSec}s Flow + Keranjang Kuning)`,
      customReply:
        `Siap! (${persona.name}) Tim langsung memproses ${count} produk teratas:\n` +
        `- Video AI: Google Flow (${durationSec} detik · 9:16)\n` +
        `- Upload TikTok: ${effectivePublish === 'publish' ? 'Langsung Posting' : 'Simpan Draft'} + Wajib Keranjang Kuning\n` +
        (previewLines
          ? `- Antrean produk:\n${previewLines}\n`
          : `- Status awal: sedang memindai ${count} produk Etalase TikTok...\n`) +
        `Progres realtime (%) berjalan live di panel atas chat & tab Mulai Otomatis.`,
    };
  }

  // Specific product by exact/partial catalog title when user commands "edit/buatkan [nama produk]"
  if (wantsEditOrProduce) {
    const matchedProd = state.productCatalog.find((p) => {
      const words = p.productName
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4);
      return words.length >= 2 && words.filter((w) => lower.includes(w)).length >= 2;
    });
    if (matchedProd) {
      const durationSec = parseDurationHint(lower) ?? state.config.videoDurationSec ?? 10;
      state.config.videoDurationSec = durationSec;
      officeOrchestrator.enqueuePriorityProduct(matchedProd.id);
      officeOrchestrator.startBatch(1, `Memproses 1 produk pilihan: ${matchedProd.productName}`);
      return {
        actionExecuted: `1 video dimulai untuk ${matchedProd.productName}`,
        customReply: `Siap (${persona.name}), saya jalankan 1 video (${durationSec} detik + keranjang kuning) untuk "${matchedProd.productName}"${
          matchedProd.tiktokProductId ? ` (ID Showcase ${matchedProd.tiktokProductId})` : ''
        }. Pantau persen progresnya secara realtime di atas!`,
      };
    }

    const urlMatch = rawMessage.match(/https?:\/\/\S+/i);
    if (urlMatch) {
      return {
        actionExecuted: 'Link produk terdeteksi — arahkan ke input Produk Pilihan Sendiri',
        customReply: `${persona.name}: Untuk link baru (${urlMatch[0]}), pastikan produknya sudah masuk Etalase TikTok akun Anda agar keranjang kuning tertaut akurat, atau tempelkan di "Pilih Produk Sendiri" lalu saya proses otomatis.`,
      };
    }
  }

  // Standalone duration setting command ("set/ubah durasi 10 detik")
  const explicitDur = parseDurationHint(lower);
  if (explicitDur && /(durasi|detik|flow)/i.test(lower)) {
    state.config.videoDurationSec = explicitDur;
    officeStore.persistNow();
    officeOrchestrator.broadcastState();
    return {
      actionExecuted: `Durasi video Google Flow diatur ke ${explicitDur} detik`,
      customReply: `Siap (${persona.name}), durasi video Google Flow sudah diatur ke ${explicitDur} detik untuk proses berikutnya.`,
    };
  }

  return undefined;
}

function buildRoleSpecificContext(
  persona: WorkerPersona,
  state: OfficeRuntimeState,
  targetJob: VideoJob | undefined,
  browserStatus: ProfileSessionStatus
): string {
  const totalFlowRemaining = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status === 'active' ? Math.max(0, a.dailyLimit - a.usedToday) : 0),
    0
  );
  const totalFlowLimit = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status !== 'disabled' ? a.dailyLimit : 0),
    0
  );
  const activeFlow = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
  const activeReminders = state.reminders.filter((r) => !r.dismissed);
  const costIdr = Math.round(state.metrics.costTotalUsd * state.config.idrPerUsd);
  const maxSavedVideos = state.config.maxSavedUploadedVideos ?? 5;
  const storageSummary = getVideoStorageSummary(maxSavedVideos);
  const storageMb = (storageSummary.totalBytes / (1024 * 1024)).toFixed(1);

  const lines: string[] = [
    `=== KONTEKS NYATA KANTOR SAAT INI ===`,
    `- Status Produksi: ${state.isRunningBatch ? (state.isPaused ? 'DIJEDA (Paused)' : 'SEDANG BERJALAN') : 'STAND-BY (Tidak sedang running)'} | Progres Batch: ${state.batchProgressPercent ?? 0}% (${state.activeBatchProcessed ?? 0}/${state.activeBatchTotal ?? 0}) | Sisa antrean: ${state.activeBatchRemaining}`,
    `- Label Live Proses: ${state.batchStatusLabel || '-'}`,
    `- Progres Harian: ${state.metrics.videosCompleted} selesai, ${state.metrics.videosFailed} gagal, target ${state.config.targetVideosPerDay} video/hari`,
    `- Total Token & Biaya Hari Ini: ${state.metrics.tokensTotal.toLocaleString()} tok (${formatIdr(costIdr)} / $${state.metrics.costTotalUsd.toFixed(4)})`,
    `- Storage Video Lokal (data/videos): ${storageSummary.mp4Count} file MP4 & ${storageSummary.pngCount} screenshot PNG (${storageMb} MB). Otomatis hapus video lama setelah upload aktif dengan batas simpan maksimal ${maxSavedVideos} MP4 terbaru.`,
    `- Status Login Chrome (profil flow-01): Google Flow=${browserStatus.flowLoggedIn ? 'SUDAH LOGIN' : 'BELUM LOGIN'}, TikTok=${browserStatus.tiktokLoggedIn ? 'SUDAH LOGIN' : 'BELUM LOGIN'}`,
    `- Pengaturan Aktif: Video=${state.config.videoEngine} (Durasi ${state.config.videoDurationSec || 10}s), Upload=${state.config.tiktokUploadEngine}, Posting=${state.config.tiktokPublishMode}, WajibKeranjang=${state.config.requireYellowBasket !== false ? 'Ya' : 'Tidak'}, Kecepatan=${state.config.fastUploadMode !== false ? 'Cepat (Video #1 langsung 0s, antar-video batch 20-45s)' : 'Jeda Penuh 3-7 mnt (180-420s)'}, AntiShadowban=${state.config.antiShadowbanEnabled}, Platform=${state.config.platformMode}`,
    `- Kredit Google Flow Pool: ${totalFlowRemaining}/${totalFlowLimit} tersisa (Aktif: ${activeFlow?.label ?? 'Habis'})`,
  ];

  if (targetJob) {
    const cleanErr = summarizeRawError(targetJob.errorMessage);
    const recentLogs = targetJob.logs
      .slice(-5)
      .map((l) => `[${l.agent}/${l.level}] ${summarizeRawError(l.message)}`)
      .join(' | ');
    lines.push(
      `=== DETAIL VIDEO TARGET (#${targetJob.cycleNumber}: ${targetJob.productName}) ===`,
      `- Status: ${targetJob.status} (${targetJob.progressPercent ?? 0}% · ${targetJob.progressStageLabel || '-'}) | Durasi: ${targetJob.durationSec}s | Agen saat ini: ${targetJob.currentAgent ?? 'selesai/idle'}`,
      `- ID Keranjang Terkunci (Showcase): ${targetJob.tiktokProductId || 'Belum terkunci'} | Judul Showcase: ${targetJob.tiktokShowcaseTitle || '-'}`,
      `- File Video MP4: ${targetJob.videoUrl ? `Tersedia (${targetJob.videoUrl})` : 'Belum ada / gagal'} | Provider: ${targetJob.videoProviderUsed || '-'}`,
      `- Status Upload & Keranjang Kuning: ${targetJob.yellowBasketStatus || 'belum sampai upload'} | Detail: ${targetJob.yellowBasketDetail || '-'} | Publish ID: ${targetJob.uploadPublishId || '-'} (${targetJob.uploadRemoteStatus || '-'})`,
      `- Delay Upload Diterapkan: ${targetJob.uploadDelaySec}s pada akun ${targetJob.uploadAccountUsed || '-'}`,
      cleanErr ? `- Penyebab Error: ${cleanErr}` : `- Error: Tidak ada`,
      recentLogs ? `- Log Terbaru Job: ${recentLogs}` : `- Log Terbaru Job: Kosong`
    );
  } else {
    lines.push(`=== DETAIL VIDEO TARGET ===\n- Belum ada riwayat video yang dijalankan.`);
  }

  // Recent 4 jobs overview so any worker can answer comparisons/history questions
  if (state.jobs.length > 0) {
    const digest = state.jobs
      .slice(0, 4)
      .map(
        (j) =>
          `#${j.cycleNumber} "${j.productName}" [${j.status}, keranjang=${j.yellowBasketStatus ?? '-'}]`
      )
      .join('; ');
    lines.push(`- 4 Video Terakhir: ${digest}`);
  }

  // Specialist data owned by this exact worker
  if (persona.agentRole === 'analisis') {
    const showcaseItems = state.productCatalog.filter((p) => Boolean(p.tiktokProductId));
    const catalogTop = [...state.productCatalog]
      .sort((a, b) => ((b.tiktokProductId ? 1000 : 0) + b.trendScore) - ((a.tiktokProductId ? 1000 : 0) + a.trendScore))
      .slice(0, 8)
      .map(
        (p, idx) =>
          `${idx + 1}. ${p.productName} | Harga ${formatIdr(p.priceIdr)} | Komisi ${p.commissionPercent}% | Skor ${p.trendScore} | ${
            p.tiktokProductId ? `ID Showcase ${p.tiktokProductId}` : 'Non-Showcase/Umum'
          }${p.soldCountLabel ? ` | ${p.soldCountLabel}` : ''}`
      )
      .join('\n  ');
    lines.push(
      `=== DATA KHUSUS PEKERJA ANALISIS (${persona.name}) ===`,
      `- Tugas desk saat ini: ${state.agents.analisis.currentTask}`,
      `- Ringkasan Riset Terakhir: ${state.config.lastResearchSummary || 'Belum pernah riset'} (${state.config.lastResearchedAt || '-'})`,
      `- Jumlah Produk Siap Keranjang (punya ID Showcase): ${showcaseItems.length} dari total ${state.productCatalog.length} katalog`,
      `- Daftar Produk Teratas:\n  ${catalogTop || 'Kosong'}`
    );
  } else if (persona.agentRole === 'editor') {
    const skillNames = state.skills.map((s) => s.name).join(', ');
    const flowSummary = state.flowAccounts
      .map((a) => `${a.label}: ${a.usedToday}/${a.dailyLimit} (${a.status}${a.lastError ? `, err: ${a.lastError}` : ''})`)
      .join('; ');
    lines.push(
      `=== DATA KHUSUS PEKERJA EDITOR + FLOW (${persona.name}) ===`,
      `- Tugas desk saat ini: ${state.agents.editor.currentTask}`,
      `- Skill Aktif Terpasang: ${skillNames}`,
      `- Pool Akun Google Flow: ${flowSummary}`,
      targetJob
        ? `- Detail Konsep Video #${targetJob.cycleNumber}: Skill=${targetJob.skillUsed || '-'} | Judul=${targetJob.videoTitle || '-'} | Jumlah Panel=${targetJob.storyboard.length} | Lampiran Model=${targetJob.modelImagePath ? 'Ya' : 'Tidak'} + Produk=${targetJob.productImagePath ? 'Ya' : 'Tidak'}\n- Cuplikan Prompt Canvas 1: ${(targetJob.promptCanvas1 || 'Belum diracik').slice(0, 420)}\n- Caption Canvas 2: ${(targetJob.captionCanvas2 || 'Belum diracik').slice(0, 220)}`
        : `- Belum ada konsep prompt yang diracik.`
    );
  } else if (persona.agentRole === 'upload') {
    const floorAccs = state.uploadAccounts
      .filter((a) => a.platform === (persona.floor === 'shopee' ? 'shopee' : 'tiktok'))
      .map((a) => `${a.handle} (mode=${a.publishMode || state.config.tiktokPublishMode}, status=${a.status}, delayAkun=${a.minDelaySec}-${a.maxDelaySec}s, uploadHariIni=${a.uploadedToday})`)
      .join('; ');
    lines.push(
      `=== DATA KHUSUS PEKERJA UPLOAD & KERANJANG (${persona.name}) ===`,
      `- Tugas desk saat ini: ${state.agents.upload.currentTask}`,
      `- Akun Upload Lantai Ini: ${floorAccs || 'Belum ada'}`
    );
  } else {
    const remLines = activeReminders
      .map((r) => `- [${r.severity.toUpperCase()} · ${r.floor}] ${r.title}: ${summarizeRawError(r.message)}`)
      .join('\n');
    lines.push(
      `=== DATA KHUSUS MANAJER / PENGAWAS (${persona.name}) ===`,
      `- Auto Memory Reset per siklus: ${state.config.autoResetMemoryPerCycle ? 'Aktif' : 'Nonaktif'} (Total reset hari ini: ${state.metrics.memoryResetsCount}x)`,
      `- Rincian Token per Agen: Analisis=${state.metrics.tokensByAgent.analisis}, Editor=${state.metrics.tokensByAgent.editor}, Upload=${state.metrics.tokensByAgent.upload}, Manajer=${state.metrics.tokensByAgent.manajer}`,
      `- Pengingat Aktif (${activeReminders.length}):\n${remLines || '- Tidak ada pengingat aktif'}`
    );
  }

  return lines.join('\n');
}

function buildSmartWorkerFallbackReply(
  persona: WorkerPersona,
  state: OfficeRuntimeState,
  lower: string,
  targetJob: VideoJob | undefined,
  browserStatus: ProfileSessionStatus,
  modelName: string
): string {
  const totalFlowRemaining = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status === 'active' ? Math.max(0, a.dailyLimit - a.usedToday) : 0),
    0
  );
  const totalFlowLimit = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status !== 'disabled' ? a.dailyLimit : 0),
    0
  );
  const activeFlow = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
  const activeReminders = state.reminders.filter((r) => !r.dismissed);

  if (/(produk|etalase|katalog|komisi|rekomendasi|laris|jual|stok)/.test(lower)) {
    const showcaseItems = state.productCatalog.filter((p) => Boolean(p.tiktokProductId));
    const list = (showcaseItems.length > 0 ? showcaseItems : state.productCatalog)
      .sort((a, b) => b.trendScore - a.trendScore)
      .slice(0, 4);
    const lines = list.map(
      (p, i) =>
        `${i + 1}. ${p.productName} (${formatIdr(p.priceIdr)}, komisi ${p.commissionPercent}%${
          p.tiktokProductId ? `, ID ${p.tiktokProductId}` : ''
        })`
    );
    return `${persona.name}: Saat ini ada ${showcaseItems.length} produk siap keranjang dari Etalase TikTok.\n${lines.join('\n')}`;
  }

  if (/(keranjang|taut|link|showcase)/.test(lower)) {
    if (!targetJob) {
      return `${persona.name}: Belum ada video yang diupload. Saat ini tersedia ${
        state.productCatalog.filter((p) => p.tiktokProductId).length
      } produk Etalase yang siap ditautkan ke keranjang kuning.`;
    }
    return `${persona.name}: Pada Video #${targetJob.cycleNumber} ("${targetJob.productName}"), status keranjang kuning = ${
      targetJob.yellowBasketStatus || 'belum sampai tahap upload'
    } (ID terkunci: ${targetJob.tiktokProductId || 'belum ada'}). Detail: ${
      targetJob.yellowBasketDetail || '-'
    }`;
  }

  if (/(persen|%|progres|progress|sampai mana|sudah berapa|status sekarang)/.test(lower)) {
    const pct = state.batchProgressPercent ?? 0;
    const jobPct = targetJob?.progressPercent ?? 0;
    const jobStep = targetJob?.progressStageLabel || targetJob?.status || 'Stand-by';
    if (state.isRunningBatch) {
      return `${persona.name}: Proses sedang berjalan di Batch ${pct}% (${state.activeBatchProcessed ?? 0}/${
        state.activeBatchTotal ?? 1
      }). ${targetJob ? `Video #${targetJob.cycleNumber} ("${targetJob.productName}") saat ini ${jobPct}% — ${jobStep}.` : ''}`;
    }
    return `${persona.name}: ${
      targetJob
        ? `Video terakhir #${targetJob.cycleNumber} ("${targetJob.productName}") berada di ${jobPct}% (${jobStep}).`
        : 'Belum ada proses aktif saat ini.'
    } Total selesai hari ini: ${state.metrics.videosCompleted} video.`;
  }

  if (/(kenapa|mengapa|error|gagal|masalah|kendala|macet|stuck|popup|berhenti)/.test(lower)) {
    if (state.isPaused) {
      return `${persona.name}: Produksi saat ini statusnya DIJEDA (${state.agents.upload.currentTask}). Klik "Lanjutkan Otomatis" atau ketik "lanjutkan" untuk meneruskan.`;
    }
    if (targetJob?.status === 'failed' && targetJob.errorMessage) {
      return `${persona.name}: Video #${targetJob.cycleNumber} ("${targetJob.productName}") gagal di tahap ${
        targetJob.currentAgent ?? 'proses'
      }. Penyebab: ${summarizeRawError(targetJob.errorMessage)}.`;
    }
    const topRem = activeReminders.find((r) => r.floor === persona.floor) ?? activeReminders[0];
    if (topRem) {
      return `${persona.name}: Pengingat aktif "${topRem.title}" — ${summarizeRawError(topRem.message)}`;
    }
    return `${persona.name}: Tidak ada error aktif saat ini. Status terakhir: ${
      targetJob ? `Video #${targetJob.cycleNumber} (${targetJob.status})` : 'Stand-by'
    }.`;
  }

  if (/(jeda|delay|lama|cepat|shadowban|waktu)/.test(lower)) {
    return `${persona.name}: Pengaturan upload sekarang memakai mode "${
      state.config.fastUploadMode !== false ? 'Cepat (Video #1 langsung 0s, antar-batch 20-45s)' : 'Jeda Penuh (180-420s)'
    }" dengan Jitter ${state.config.antiShadowbanEnabled ? 'AKTIF' : 'NONAKTIF'}. Status agen upload sekarang: ${
      state.agents.upload.currentTask
    }.`;
  }

  if (/(prompt|skill|storyboard|caption|judul|render|flow|mp4|video terakhir|videonya)/.test(lower)) {
    if (!targetJob) {
      return `${persona.name}: Belum ada video yang dibuat hari ini. Sisa kredit Google Flow Pool ${totalFlowRemaining}/${totalFlowLimit}.`;
    }
    return `${persona.name}: Video #${targetJob.cycleNumber} ("${targetJob.productName}") memakai skill "${
      targetJob.skillUsed || '-'
    }" (${targetJob.storyboard.length} panel). Judul: "${targetJob.videoTitle || '-'}". File MP4: ${
      targetJob.videoUrl ? `Sudah jadi (${targetJob.videoUrl})` : 'Belum terbentuk'
    }. Sisa kredit Flow: ${totalFlowRemaining}/${totalFlowLimit}.`;
  }

  if (/(login|akun|chrome|sesi|kredit)/.test(lower)) {
    return `${persona.name}: Login Chrome Google Flow=${
      browserStatus.flowLoggedIn ? 'Siap' : 'Belum Login'
    }, TikTok=${browserStatus.tiktokLoggedIn ? 'Siap' : 'Belum Login'}. Kredit Google Flow Pool ${totalFlowRemaining}/${totalFlowLimit} (aktif di ${
      activeFlow?.label ?? 'kosong'
    }).`;
  }

  if (/(biaya|token|ongkos|rupiah|cost)/.test(lower)) {
    const costIdr = Math.round(state.metrics.costTotalUsd * state.config.idrPerUsd);
    return `${persona.name}: Pemakaian hari ini ${state.metrics.tokensTotal.toLocaleString()} token (${formatIdr(
      costIdr
    )}) untuk ${state.metrics.videosCompleted} selesai & ${state.metrics.videosFailed} gagal.`;
  }

  if (/(storage|disk|kapasitas|berapa\s+mp4|hapus\s+otomatis|hemat\s+ruang)/.test(lower)) {
    const maxKeep = state.config.maxSavedUploadedVideos ?? 5;
    const summary = getVideoStorageSummary(maxKeep);
    const totalMb = (summary.totalBytes / (1024 * 1024)).toFixed(1);
    return `${persona.name}: Folder data/videos saat ini berisi ${summary.mp4Count} file MP4 dan ${summary.pngCount} screenshot debug (${totalMb} MB). Otomatis hapus video setelah upload aktif dengan batas simpan maksimal ${maxKeep} MP4 terbaru.`;
  }

  // Specific default status report per employee role
  if (persona.agentRole === 'analisis') {
    const scCount = state.productCatalog.filter((p) => p.tiktokProductId).length;
    return `${persona.name} (${modelName}): Tugas saat ini "${state.agents.analisis.currentTask}". Terdapat ${scCount} produk Etalase siap keranjang di katalog. Anda bisa tanya produk komisi tertinggi atau suruh saya riset ulang.`;
  }
  if (persona.agentRole === 'editor') {
    return `${persona.name} (${modelName}): Tugas saat ini "${state.agents.editor.currentTask}". Pool Google Flow tersisa ${totalFlowRemaining}/${totalFlowLimit}. ${
      targetJob ? `Video terakhir: #${targetJob.cycleNumber} "${targetJob.productName}" (${targetJob.status}).` : ''
    }`;
  }
  if (persona.agentRole === 'upload') {
    return `${persona.name} (${modelName}): Tugas saat ini "${state.agents.upload.currentTask}". Mode posting "${state.config.tiktokPublishMode}", kecepatan "${
      state.config.fastUploadMode !== false ? 'Cepat' : 'Jeda Penuh'
    }", login TikTok ${browserStatus.tiktokLoggedIn ? 'Siap' : 'Belum Login'}.`;
  }
  return `${persona.name} (${modelName}): Progres ${state.metrics.videosCompleted}/${state.config.targetVideosPerDay} video selesai (${
    state.isRunningBatch ? (state.isPaused ? 'Dijeda' : 'Berjalan') : 'Stand-by'
  }). ${targetJob ? `Terbaru #${targetJob.cycleNumber} "${targetJob.productName}" (${targetJob.status}).` : ''}`;
}

export async function handleWorkerChat(workerId: WorkerNodeId, rawMessage: string) {
  const persona = WORKER_PERSONAS[workerId];
  if (!persona) {
    throw new Error(`Worker ${workerId} tidak ditemukan`);
  }

  const state = officeStore.getState();
  const message = rawMessage.trim();
  const lower = message.toLowerCase();

  if (!state.chatHistory[workerId]) {
    state.chatHistory[workerId] = [];
  }

  const priorHistory: LiveLlmTurn[] = state.chatHistory[workerId]
    .slice(-6)
    .map((m) => ({ role: m.sender === 'user' ? 'user' : 'model', text: m.text }));

  const userMsg: ChatMessage = {
    id: uid('msg'),
    workerId,
    sender: 'user',
    text: message,
    timestamp: new Date().toISOString(),
  };
  state.chatHistory[workerId].push(userMsg);

  const cmdOutcome = tryExecuteChatCommand(persona, message, lower);
  const actionExecuted = cmdOutcome?.actionExecuted;
  const targetJob = resolveTargetJob(state, lower);
  const browserStatus = getBrowserProfileStatus('flow-01');
  const agentCfg = persona.agentRole ? state.agents[persona.agentRole] : state.agents.manajer;
  const modelName = MODEL_SPECS[agentCfg.modelId]?.name ?? agentCfg.modelId;

  const hasApiKey =
    (Boolean(state.config.geminiApiKey) && !state.config.geminiApiKey.startsWith('••••')) ||
    (Boolean(state.config.anthropicApiKey) && !state.config.anthropicApiKey.startsWith('••••'));

  let replyText = cmdOutcome?.customReply ?? '';

  if ((state.config.executionMode === 'live_api' || hasApiKey) && !cmdOutcome) {
    const contextBlock = buildRoleSpecificContext(persona, state, targetJob, browserStatus);
    const systemPrompt = `Kamu adalah ${persona.name}, bertugas sebagai ${persona.roleTitle} di ${persona.floorLabel}.
${contextBlock}

ATURAN MENJAWAB KETAT:
1. Pahami INTI PERTANYAAN pengguna terlebih dahulu, lalu jawab langsung & spesifik memakai data nyata di atas (sebutkan nama produk, ID showcase/keranjang, status, error, angka stok/komisi, atau prompt apa adanya).
2. JANGAN menjawab dengan template salam umum yang tidak menjawab pertanyaan pengguna.
3. Jika ada pertanyaan di luar tugas langsungmu (misal tanya keranjang ke Editor, atau tanya prompt ke Upload), tetap jawab jujur berdasarkan data kantor yang tertera di atas tanpa mengarang, lalu sebutkan siapa rekan tim yang membidangi.
4. Jika suatu data memang belum pernah dijalankan (misal belum ada job atau prompt kosong), katakan terus terang belum ada.
5. Gunakan Bahasa Indonesia yang jelas, ramah, lugas, dan rapi (maksimal 4 kalimat atau poin singkat bila menjelaskan daftar).`;

    const res = await callLiveLlmIfConfigured({
      modelId: agentCfg.modelId,
      systemPrompt,
      userPrompt: message,
      history: priorHistory,
      geminiApiKey: state.config.geminiApiKey,
      anthropicApiKey: state.config.anthropicApiKey,
    });
    if (res?.usedLiveApi && res.text) {
      replyText = res.text.trim();
    }
  }

  if (!replyText) {
    if (actionExecuted) {
      replyText = `Siap (${persona.name}), perintah sudah dijalankan: ${actionExecuted}.`;
    } else {
      replyText = buildSmartWorkerFallbackReply(
        persona,
        state,
        lower,
        targetJob,
        browserStatus,
        modelName
      );
    }
  }

  const agentMsg: ChatMessage = {
    id: uid('msg'),
    workerId,
    sender: 'agent',
    text: replyText,
    timestamp: new Date().toISOString(),
    actionExecuted,
  };
  state.chatHistory[workerId].push(agentMsg);
  if (state.chatHistory[workerId].length > 40) {
    state.chatHistory[workerId] = state.chatHistory[workerId].slice(-40);
  }

  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  return { userMessage: userMsg, agentMessage: agentMsg };
}
