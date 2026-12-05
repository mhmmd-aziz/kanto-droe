import type { AgentId, ChatMessage, FloorId, OfficeRuntimeState, VideoJob, WorkerNodeId } from '../shared/types';
import { MODEL_SPECS, formatIdr } from '../shared/models';
import { officeStore } from './store';
import { officeOrchestrator } from './orchestrator';
import { callLiveLlmIfConfigured, type LiveLlmTurn } from './liveLlm';
import { getBrowserProfileStatus, type ProfileSessionStatus } from './providers/browserSession';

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

function tryExecuteChatCommand(lower: string): string | undefined {
  // Never fire state-changing commands when the user is asking an informational question
  const isQuestion =
    /[?]|^(apa|apakah|kenapa|mengapa|kok|gimana|bagaimana|berapa|kapan|mana|siapa|bolehkah|bisakah|sudahkah)\b|\b(kenapa|mengapa|kok|gimana|bagaimana|apa saja|berapa|status|jelaskan|penyebab|alasan|mengapa)\b/i.test(
      lower
    );
  if (isQuestion) return undefined;

  const state = officeStore.getState();

  if (/(jalankan|mulai|start|buat|produksi).*(1|satu)\s*(video|tiket)/.test(lower)) {
    officeOrchestrator.startBatch(1);
    return 'Batch 1 tiket video dimulai';
  }
  if (/(jalankan|mulai|start|buat|produksi).*(30|batch|harian)/.test(lower)) {
    officeOrchestrator.startBatch(state.config.targetVideosPerDay);
    return `Batch ${state.config.targetVideosPerDay} video dimulai`;
  }
  if (/^(tolong\s+|coba\s+)?(perbarui\s+riset|riset\s+produk|cari\s+produk\s+laris)/i.test(lower)) {
    void officeOrchestrator.runRealTikTokResearch();
    return 'Riset produk Etalase TikTok sedang dijalankan di Chrome';
  }
  if (/(isi ulang|recharge|topup|reset kredit|penuh)/.test(lower)) {
    state.flowAccounts.forEach((acc) => {
      if (acc.status !== 'disabled') {
        acc.usedToday = 0;
        acc.status = 'active';
        acc.lastError = null;
      }
    });
    officeStore.scheduleSave();
    officeOrchestrator.broadcastState();
    return 'Kredit akun Google Flow diisi ulang';
  }
  if (/^(tolong\s+)?(rotasi|ganti akun flow|rotate)\b/.test(lower)) {
    const next = officeOrchestrator.triggerManualFlowRotation('Permintaan lewat chat pekerja');
    return next ? `Rotasi ke ${next.label}` : 'Pool akun Google Flow penuh';
  }
  if (/^(tolong\s+)?(lanjutkan|resume|teruskan)\b/.test(lower)) {
    officeOrchestrator.resumeBatch();
    return 'Batch dilanjutkan kembali';
  }
  if (/^(tolong\s+)?(jeda|pause)(\s+batch|\s+dulu|\s+sebentar)?$/.test(lower)) {
    officeOrchestrator.pauseBatch();
    return 'Batch dijeda';
  }
  if (/^(tolong\s+)?(stop|hentikan|berhenti)(\s+batch|\s+produksi|\s+sekarang)?$/.test(lower)) {
    officeOrchestrator.stopBatch();
    return 'Batch dihentikan';
  }
  if (/(aktifkan|pakai|ubah)\s*(mode\s*)?cepat/.test(lower)) {
    state.config.fastUploadMode = true;
    officeStore.persistNow();
    officeOrchestrator.broadcastState();
    return 'Mode Upload Cepat diaktifkan (Video #1 langsung upload)';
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

  const lines: string[] = [
    `=== KONTEKS NYATA KANTOR SAAT INI ===`,
    `- Status Produksi: ${state.isRunningBatch ? (state.isPaused ? 'DIJEDA (Paused)' : 'SEDANG BERJALAN') : 'STAND-BY (Tidak sedang running)'} | Sisa antrean batch: ${state.activeBatchRemaining}`,
    `- Progres Harian: ${state.metrics.videosCompleted} selesai, ${state.metrics.videosFailed} gagal, target ${state.config.targetVideosPerDay} video/hari`,
    `- Total Token & Biaya Hari Ini: ${state.metrics.tokensTotal.toLocaleString()} tok (${formatIdr(costIdr)} / $${state.metrics.costTotalUsd.toFixed(4)})`,
    `- Status Login Chrome (profil flow-01): Google Flow=${browserStatus.flowLoggedIn ? 'SUDAH LOGIN' : 'BELUM LOGIN'}, TikTok=${browserStatus.tiktokLoggedIn ? 'SUDAH LOGIN' : 'BELUM LOGIN'}`,
    `- Pengaturan Aktif: Video=${state.config.videoEngine}, Upload=${state.config.tiktokUploadEngine}, Posting=${state.config.tiktokPublishMode}, Kecepatan=${state.config.fastUploadMode !== false ? 'Cepat (Video #1 langsung 0s, antar-video batch 20-45s)' : 'Jeda Penuh 3-7 mnt (180-420s)'}, AntiShadowban=${state.config.antiShadowbanEnabled}, RealTimeDelay=${state.config.realTimeUploadDelay}, Platform=${state.config.platformMode}`,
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
      `- Status: ${targetJob.status} | Agen saat ini: ${targetJob.currentAgent ?? 'selesai/idle'}`,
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

  const actionExecuted = tryExecuteChatCommand(lower);
  const targetJob = resolveTargetJob(state, lower);
  const browserStatus = getBrowserProfileStatus('flow-01');
  const agentCfg = persona.agentRole ? state.agents[persona.agentRole] : state.agents.manajer;
  const modelName = MODEL_SPECS[agentCfg.modelId]?.name ?? agentCfg.modelId;

  const hasApiKey =
    (Boolean(state.config.geminiApiKey) && !state.config.geminiApiKey.startsWith('••••')) ||
    (Boolean(state.config.anthropicApiKey) && !state.config.anthropicApiKey.startsWith('••••'));

  let replyText = '';

  if ((state.config.executionMode === 'live_api' || hasApiKey) && !actionExecuted) {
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
