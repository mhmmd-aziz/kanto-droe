import type { AgentId, ChatMessage, FloorId, WorkerNodeId } from '../shared/types';
import { MODEL_SPECS, formatIdr } from '../shared/models';
import { officeStore } from './store';
import { officeOrchestrator } from './orchestrator';
import { callLiveLlmIfConfigured } from './liveLlm';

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

function tryExecuteChatCommand(lower: string): string | undefined {
  const state = officeStore.getState();

  if (/(jalankan|mulai|start|buat|produksi).*(1|satu)\s*(video|tiket)/.test(lower)) {
    officeOrchestrator.startBatch(1);
    return 'Batch 1 tiket video dimulai';
  }
  if (/(jalankan|mulai|start|buat|produksi).*(30|batch|harian)/.test(lower)) {
    officeOrchestrator.startBatch(state.config.targetVideosPerDay);
    return `Batch ${state.config.targetVideosPerDay} video dimulai`;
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
    return 'Kredit 7 akun Google Flow diisi ulang';
  }
  if (/(rotasi|ganti akun|rotate)/.test(lower)) {
    const next = officeOrchestrator.triggerManualFlowRotation('Permintaan lewat chat pekerja');
    return next ? `Rotasi ke ${next.label}` : 'Pool akun Google Flow penuh';
  }
  if (/(jeda|pause)/.test(lower)) {
    officeOrchestrator.pauseBatch();
    return 'Batch dijeda';
  }
  if (/(stop|hentikan|berhenti)/.test(lower)) {
    officeOrchestrator.stopBatch();
    return 'Batch dihentikan';
  }
  return undefined;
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

  const userMsg: ChatMessage = {
    id: uid('msg'),
    workerId,
    sender: 'user',
    text: message,
    timestamp: new Date().toISOString(),
  };
  state.chatHistory[workerId].push(userMsg);

  const actionExecuted = tryExecuteChatCommand(lower);

  // Build real office context
  const totalFlowRemaining = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status === 'active' ? Math.max(0, a.dailyLimit - a.usedToday) : 0),
    0
  );
  const totalFlowLimit = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status !== 'disabled' ? a.dailyLimit : 0),
    0
  );
  const activeFlow = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
  const latestJob = state.jobs[0];
  const activeReminders = state.reminders.filter((r) => !r.dismissed);
  const agentCfg = persona.agentRole ? state.agents[persona.agentRole] : state.agents.manajer;
  const modelName = MODEL_SPECS[agentCfg.modelId]?.name ?? agentCfg.modelId;

  let replyText = '';

  if (state.config.executionMode === 'live_api' && !actionExecuted) {
    const livePrompt = `Kamu adalah ${persona.name}, bertugas sebagai ${persona.roleTitle} di ${persona.floorLabel}.
Status Kantor Saat Ini:
- Progres Harian: ${state.metrics.videosCompleted}/${state.config.targetVideosPerDay} video selesai.
- Sisa Kredit Google Flow Pool: ${totalFlowRemaining}/${totalFlowLimit} (Akun aktif: ${activeFlow?.label ?? 'Habis'}).
- Total Token Hari Ini: ${state.metrics.tokensTotal.toLocaleString()} tok ($${state.metrics.costTotalUsd.toFixed(4)}).
- Auto Memory Reset: ${state.config.autoResetMemoryPerCycle ? 'Aktif' : 'Nonaktif'}.
- Pengingat Aktif: ${activeReminders.map((r) => r.title).join('; ') || 'Tidak ada'}.
- Video Terbaru: ${latestJob ? `#${latestJob.cycleNumber} ${latestJob.productName} (${latestJob.status})` : 'Belum ada'}.
Jawab singkat, ramah, natural dalam Bahasa Indonesia (maksimal 3 kalimat).`;

    const res = await callLiveLlmIfConfigured({
      modelId: agentCfg.modelId,
      systemPrompt: livePrompt,
      userPrompt: message,
      geminiApiKey: state.config.geminiApiKey,
      anthropicApiKey: state.config.anthropicApiKey,
    });
    if (res?.usedLiveApi && res.text) {
      replyText = res.text.trim();
    }
  }

  if (!replyText) {
    if (actionExecuted) {
      replyText = `Siap, sudah saya eksekusi: ${actionExecuted}. Pantau pergerakan tiket di ${persona.floorLabel} ya.`;
    } else if (persona.isReminder) {
      const topRem = activeReminders.find((r) => r.floor === persona.floor) ?? activeReminders[0];
      if (lower.includes('kredit') || lower.includes('flow') || lower.includes('akun')) {
        replyText = `Laporan patroli: sisa kredit Google Flow Pool saat ini ${totalFlowRemaining}/${totalFlowLimit} (aktif di ${
          activeFlow?.label ?? 'kosong'
        }, rotasi hari ini ${state.metrics.flowAccountRotations}x). Kalau mau isi ulang, ketik "isi ulang pool".`;
      } else if (topRem) {
        replyText = `Pengingat aktif saya: "${topRem.title}". ${topRem.message} (Progres hari ini: ${state.metrics.videosCompleted}/${state.config.targetVideosPerDay} video).`;
      } else {
        replyText = `Semua aman di ${persona.floorLabel}. Sudah selesai ${state.metrics.videosCompleted} video, sisa kredit Flow ${totalFlowRemaining}/${totalFlowLimit}, dan memory context bersih.`;
      }
    } else if (persona.agentRole === 'analisis') {
      const topProd = [...state.productCatalog].sort((a, b) => b.trendScore - a.trendScore)[0];
      replyText = `Halo! Saya ${persona.name} (${modelName}) di ${persona.floorLabel}. Produk skor tren tertinggi saat ini adalah "${topProd.productName}" (komisi ${topProd.commissionPercent}%, harga ${formatIdr(topProd.priceIdr)}). Ketik "jalankan 1 video" jika mau langsung saya tarik datanya.`;
    } else if (persona.agentRole === 'editor') {
      const attachedCount = state.agents.editor.skillIds.length;
      replyText = `Halo! Saya ${persona.name} memakai otak ${modelName} dengan ${attachedCount} skill aktif (termasuk Storyboard 12-Panel). Saat ini Google Flow ada ${totalFlowRemaining} kredit tersisa dan sudah ${state.metrics.flowRetriesTotal}x retry anti-distorsi.`;
    } else if (persona.agentRole === 'upload') {
      const floorAccs = state.uploadAccounts.filter((a) => a.platform === persona.floor);
      const handles = floorAccs.map((a) => `${a.handle} (${a.uploadedToday} post)`).join(', ');
      replyText = `Siap! Saya ${persona.name} (${modelName}). Anti-shadowban jitter sedang ${
        state.config.antiShadowbanEnabled ? 'AKTIF' : 'NONAKTIF'
      }. Akun ${persona.floor === 'tiktok' ? 'TikTok' : 'Shopee'} di lantai ini: ${handles || 'belum ada'}.`;
    } else {
      const costIdr = Math.round(state.metrics.costTotalUsd * state.config.idrPerUsd);
      replyText = `Laporan Manajer (${modelName}): ${state.metrics.videosCompleted}/${state.config.targetVideosPerDay} video selesai, total token ${state.metrics.tokensTotal.toLocaleString()} (${formatIdr(costIdr)}), dan ${state.metrics.memoryResetsCount}x Memory Reset dieksekusi. Ketik "jalankan 1 video" atau "isi ulang pool" jika ada perintah.`;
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
