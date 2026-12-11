import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { WebSocketServer } from 'ws';
import type {
  AgentId,
  FloorId,
  GoogleFlowAccount,
  ModelId,
  OfficeConfig,
  ProductSeed,
  SkillDefinition,
  TelegramAccount,
  UploadAccount,
  WorkerNodeId,
} from '../shared/types';
import { officeStore } from './store';
import { officeOrchestrator } from './orchestrator';
import { handleWorkerChat, WORKER_PERSONAS } from './chat';
import { getVideoStorageSummary, pruneStoredVideos } from './videoStorage';
import {
  buildClaudeDesktopConfig,
  buildLangGraphPythonScript,
  buildN8nWorkflowJson,
} from './blueprints';
import {
  closeProfileBrowser,
  findBrowserExecutable,
  getBrowserProfileStatus,
  getWindowsDesktopContext,
  logoutBrowserProfile,
  openInteractiveLoginWindow,
  type ProfileSessionStatus,
  resolveFlowProfileId,
  resolveTelegramProfileId,
  resolveTiktokProfileId,
  hasProfileCookiesFile,
  verifyProfileSession,
} from './providers/browserSession';
import { describeUploadedModelPhoto } from './skillDesigner';
import {
  discoverTelegramGroups,
  discoverTelegramWebChats,
  testTelegramDestination,
  testTelegramWebDestination,
} from './providers/telegramSender';
import { mcpClientManager } from './mcpClientManager';

const PORT = Number(process.env.PORT || 3001);

const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));

// Health & Full State
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'kantor-ai-virtual-office', time: new Date().toISOString() });
});

app.get('/api/state', (_req, res) => {
  res.json(officeStore.getPublicState());
});

// Batch & Cycle Execution Controls
app.post('/api/research/tiktok-real', async (req, res) => {
  try {
    const niche = typeof req.body?.niche === 'string' ? req.body.niche.trim() : undefined;
    const result = await officeOrchestrator.runRealTikTokResearch(niche);
    if (!result.ok) {
      res.status(result.errorCode === 'needs_human_auth' || result.errorCode === 'captcha_detected' ? 401 : 400).json({
        ok: false,
        error: result.errorCode,
        message: result.errorMessage || 'Riset produk real TikTok gagal.',
        state: officeStore.getPublicState(),
      });
      return;
    }
    res.json({
      ok: true,
      sourceSummary: result.sourceSummary,
      products: result.products,
      state: officeStore.getPublicState(),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err instanceof Error ? err.message : 'Gagal riset TikTok',
    });
  }
});

function applyRunSelection(body: unknown) {
  if (!body || typeof body !== 'object') return;
  const { flowAccountId, uploadAccountId, telegramAccountId, telegramGroupId } = body as {
    flowAccountId?: string;
    uploadAccountId?: string;
    telegramAccountId?: string;
    telegramGroupId?: string;
  };
  const state = officeStore.getState();
  let changed = false;
  if (typeof flowAccountId === 'string' && flowAccountId.trim()) {
    state.config.selectedFlowAccountId = flowAccountId.trim();
    changed = true;
  }
  if (typeof uploadAccountId === 'string' && uploadAccountId.trim()) {
    state.config.selectedUploadAccountId = uploadAccountId.trim();
    changed = true;
  }
  if (typeof telegramAccountId === 'string' && telegramAccountId.trim()) {
    state.config.selectedTelegramAccountId = telegramAccountId.trim();
    changed = true;
  }
  if (typeof telegramGroupId === 'string') {
    state.config.selectedTelegramGroupId = telegramGroupId.trim();
    changed = true;
  }
  if (changed) {
    officeStore.scheduleSave();
  }
}

app.post('/api/batch/start', (req, res) => {
  applyRunSelection(req.body);
  const count = typeof req.body?.count === 'number' ? Math.max(1, Math.min(100, req.body.count)) : undefined;
  officeOrchestrator.startBatch(count);
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/selected', (req, res) => {
  applyRunSelection(req.body);
  const productIds = Array.isArray(req.body?.productIds)
    ? req.body.productIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  if (productIds.length === 0) {
    res.status(400).json({ error: 'Pilih minimal 1 produk dari daftar riset terlebih dahulu.' });
    return;
  }
  const result = officeOrchestrator.startSelectedProductsBatch(productIds);
  if (!result.started) {
    res.status(409).json({ error: result.error || 'Gagal memulai batch produk terpilih.' });
    return;
  }
  res.json({
    ok: true,
    queuedCount: result.queuedCount,
    queuedProducts: result.queuedProducts.map((p) => ({ id: p.id, productName: p.productName })),
    state: officeStore.getPublicState(),
  });
});

app.post('/api/batch/top', (req, res) => {
  applyRunSelection(req.body);
  const count = typeof req.body?.count === 'number' ? Math.max(1, Math.min(20, req.body.count)) : 5;
  const niche = typeof req.body?.niche === 'string' ? req.body.niche.trim() : undefined;
  const publishMode = req.body?.publishMode === 'publish' ? 'publish' : req.body?.publishMode === 'draft' ? 'draft' : undefined;
  const durationSec = typeof req.body?.durationSec === 'number' ? req.body.durationSec : 10;
  const result = officeOrchestrator.startTopProductsBatch({
    count,
    niche,
    publishMode,
    durationSec,
    requireYellowBasket: req.body?.requireYellowBasket !== false,
    refreshResearch: Boolean(req.body?.refreshResearch),
  });
  res.json({ ok: result.started, ...result, state: officeStore.getPublicState() });
});

app.post('/api/batch/single', (req, res) => {
  applyRunSelection(req.body);
  if (typeof req.body?.productId === 'string' && req.body.productId.trim()) {
    officeOrchestrator.enqueuePriorityProduct(req.body.productId.trim());
  }
  officeOrchestrator.startBatch(1);
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/pause', (_req, res) => {
  officeOrchestrator.pauseBatch();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/resume', (_req, res) => {
  officeOrchestrator.resumeBatch();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/stop', (_req, res) => {
  officeOrchestrator.stopBatch();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/reset-day', (_req, res) => {
  officeOrchestrator.resetDailyCounters();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

// Office Config Updates
app.patch('/api/config', (req, res) => {
  const state = officeStore.getState();
  const patch = req.body as Partial<OfficeConfig>;

  // Preserve unmasked API keys / tokens if client sends masked placeholder back
  const nextGemini =
    typeof patch.geminiApiKey === 'string' && !patch.geminiApiKey.startsWith('••••')
      ? patch.geminiApiKey.trim()
      : state.config.geminiApiKey;
  const nextAnthropic =
    typeof patch.anthropicApiKey === 'string' && !patch.anthropicApiKey.startsWith('••••')
      ? patch.anthropicApiKey.trim()
      : state.config.anthropicApiKey;
  const nextTiktokToken =
    typeof patch.tiktokAccessToken === 'string' && !patch.tiktokAccessToken.startsWith('••••')
      ? patch.tiktokAccessToken.trim()
      : state.config.tiktokAccessToken;
  const nextTelegramToken =
    typeof patch.telegramBotToken === 'string' && !patch.telegramBotToken.startsWith('••••')
      ? patch.telegramBotToken.trim()
      : state.config.telegramBotToken;

  const normalizedMaxSaved =
    typeof patch.maxSavedUploadedVideos === 'number' && Number.isFinite(patch.maxSavedUploadedVideos)
      ? Math.max(0, Math.min(50, Math.round(patch.maxSavedUploadedVideos)))
      : state.config.maxSavedUploadedVideos;

  state.config = {
    ...state.config,
    ...patch,
    maxSavedUploadedVideos: normalizedMaxSaved,
    geminiApiKey: nextGemini,
    anthropicApiKey: nextAnthropic,
    tiktokAccessToken: nextTiktokToken,
    telegramBotToken: nextTelegramToken,
  };
  if (typeof patch.maxSavedUploadedVideos === 'number') {
    pruneStoredVideos(state, normalizedMaxSaved);
  }
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  // Refresh MCP servers when credentials change so child processes receive updated env vars
  if (
    typeof patch.geminiApiKey === 'string' ||
    typeof patch.anthropicApiKey === 'string' ||
    typeof patch.tiktokAccessToken === 'string'
  ) {
    void mcpClientManager.connectAll(() => officeOrchestrator.broadcastState());
  }
  res.json({ ok: true, config: officeStore.getPublicState().config });
});

// Agent Model / Prompt / Skills Updates
app.patch('/api/agents/:agentId', (req, res) => {
  const agentId = req.params.agentId as AgentId;
  const state = officeStore.getState();
  if (!state.agents[agentId]) {
    res.status(404).json({ error: 'Agent not found' });
    return;
  }

  const { modelId, systemPrompt, skillIds, memoryResetPerCycle } = req.body as {
    modelId?: ModelId;
    systemPrompt?: string;
    skillIds?: string[];
    memoryResetPerCycle?: boolean;
  };

  if (modelId) state.agents[agentId].modelId = modelId;
  if (typeof systemPrompt === 'string') state.agents[agentId].systemPrompt = systemPrompt;
  if (Array.isArray(skillIds)) state.agents[agentId].skillIds = skillIds;
  if (typeof memoryResetPerCycle === 'boolean') state.agents[agentId].memoryResetPerCycle = memoryResetPerCycle;

  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, agent: state.agents[agentId] });
});

// Quick Brain Architecture Presets (Hybrid / All Flash / All Sonnet / All Pro)
app.post('/api/agents/preset', (req, res) => {
  const preset = req.body?.preset as 'hybrid' | 'all_flash' | 'all_sonnet' | 'all_pro';
  const state = officeStore.getState();

  if (preset === 'hybrid') {
    state.agents.analisis.modelId = 'gemini-2.5-flash';
    state.agents.editor.modelId = 'claude-3.7-sonnet';
    state.agents.upload.modelId = 'gemini-2.5-flash';
    state.agents.manajer.modelId = 'gemini-2.5-flash';
  } else if (preset === 'all_flash') {
    state.agents.analisis.modelId = 'gemini-2.5-flash';
    state.agents.editor.modelId = 'gemini-3-flash';
    state.agents.upload.modelId = 'gemini-2.5-flash';
    state.agents.manajer.modelId = 'gemini-2.5-flash';
  } else if (preset === 'all_sonnet') {
    state.agents.analisis.modelId = 'claude-3.5-sonnet';
    state.agents.editor.modelId = 'claude-3.7-sonnet';
    state.agents.upload.modelId = 'claude-3.5-sonnet';
    state.agents.manajer.modelId = 'claude-3.5-sonnet';
  } else if (preset === 'all_pro') {
    state.agents.analisis.modelId = 'gemini-2.5-pro';
    state.agents.editor.modelId = 'gemini-2.5-pro';
    state.agents.upload.modelId = 'gemini-2.5-flash';
    state.agents.manajer.modelId = 'gemini-2.5-pro';
  }

  officeOrchestrator.emitEvent({
    type: 'state_sync',
    label: `Preset Otak AI diterapkan: ${preset.toUpperCase()}`,
  });
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

// Skills Management
app.put('/api/skills/:skillId', (req, res) => {
  const state = officeStore.getState();
  const skill = state.skills.find((s) => s.id === req.params.skillId);
  if (!skill) {
    res.status(404).json({ error: 'Skill not found' });
    return;
  }
  const patch = req.body as Partial<SkillDefinition>;
  if (typeof patch.name === 'string') skill.name = patch.name;
  if (typeof patch.description === 'string') skill.description = patch.description;
  if (typeof patch.content === 'string') {
    skill.content = patch.content;
    skill.tokenFootprint = Math.max(250, Math.round(patch.content.length / 3.6));
  }
  skill.updatedAt = new Date().toISOString();
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, skill });
});

// Google Flow Pool Management
app.post('/api/flow-accounts', (req, res) => {
  const state = officeStore.getState();
  const { label, email, dailyLimit, apiKey } = req.body as Partial<GoogleFlowAccount>;
  const id = `flow-${Date.now().toString(36)}`;
  const newAcc: GoogleFlowAccount = {
    id,
    label: label || `Flow Pool #0${state.flowAccounts.length + 1}`,
    email: email || `studio.flow0${state.flowAccounts.length + 1}@kantor-ai.id`,
    apiKey: typeof apiKey === 'string' && apiKey.trim() && !apiKey.startsWith('••••') ? apiKey.trim() : undefined,
    profileDir: id,
    dailyLimit: typeof dailyLimit === 'number' ? Math.max(1, dailyLimit) : 100,
    usedToday: 0,
    status: 'active',
    cookieHealth: 'valid',
    cooldownUntil: null,
    lastUsedAt: null,
    lastError: null,
    rotationsToday: 0,
  };
  state.flowAccounts.push(newAcc);
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, account: newAcc });
});

app.patch('/api/flow-accounts/:id', (req, res) => {
  const state = officeStore.getState();
  const acc = state.flowAccounts.find((a) => a.id === req.params.id);
  if (!acc) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  const patch = req.body as Partial<GoogleFlowAccount>;
  const preservedKey =
    typeof patch.apiKey === 'string'
      ? patch.apiKey.startsWith('••••')
        ? acc.apiKey
        : patch.apiKey.trim() || undefined
      : acc.apiKey;
  Object.assign(acc, patch, { apiKey: preservedKey });
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, account: acc });
});

app.delete('/api/flow-accounts/:id', (req, res) => {
  const state = officeStore.getState();
  if (state.flowAccounts.length <= 1) {
    res.status(400).json({ error: 'Minimal sisakan 1 akun Google Flow. Gunakan tombol Logout Flow jika ingin ganti akun.' });
    return;
  }
  state.flowAccounts = state.flowAccounts.filter((a) => a.id !== req.params.id);
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  res.json({ ok: true });
});

app.post('/api/flow-accounts/rotate', (req, res) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Simulasi insufficient_credits / rate_limit_exceeded';
  const next = officeOrchestrator.triggerManualFlowRotation(reason);
  res.json({ ok: true, activeAccount: next });
});

app.post('/api/flow-accounts/recharge', (_req, res) => {
  const state = officeStore.getState();
  state.flowAccounts.forEach((acc) => {
    if (acc.status !== 'disabled') {
      acc.usedToday = 0;
      acc.status = 'active';
      acc.lastError = null;
      acc.cookieHealth = 'valid';
    }
  });
  officeOrchestrator.emitEvent({
    type: 'state_sync',
    fromNode: 'flow_pool',
    color: '#10b981',
    label: 'Seluruh akun Google Flow Pool diisi ulang (Reset Kredit Harian)',
  });
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true });
});

app.post('/api/flow-accounts/:id/check-credits', async (req, res) => {
  try {
    const out = await officeOrchestrator.checkFlowAccountCreditsNow(req.params.id);
    res.json({ ok: true, account: out.account, snapshot: out.snapshot, state: officeStore.getPublicState() });
  } catch (err) {
    res.status(400).json({
      ok: false,
      message: err instanceof Error ? err.message : 'Gagal membaca saldo kredit Google Flow.',
    });
  }
});

// Upload Accounts & Anti-Shadowban + Telegram Destination Config
app.post('/api/upload-accounts', (req, res) => {
  const state = officeStore.getState();
  const {
    handle,
    platform,
    minDelaySec,
    maxDelaySec,
    publishMode,
    telegramAccountId,
    telegramGroupId,
    telegramChatId,
    telegramTopicId,
    telegramGroupLabel,
  } = req.body as Partial<UploadAccount>;
  if (!handle?.trim()) {
    res.status(400).json({ error: 'Handle akun (misal @toko.anda) wajib diisi' });
    return;
  }
  const normalizedHandle = handle.trim().startsWith('@') ? handle.trim() : `@${handle.trim()}`;
  const id = `tt-${Date.now().toString(36)}`;
  const newAcc: UploadAccount = {
    id,
    platform: platform === 'shopee' ? 'shopee' : 'tiktok',
    handle: normalizedHandle,
    profileDir: id,
    publishMode: publishMode === 'publish' ? 'publish' : state.config.tiktokPublishMode || 'draft',
    telegramAccountId: telegramAccountId?.trim() || undefined,
    telegramGroupId: telegramGroupId?.trim() || undefined,
    telegramChatId: telegramChatId?.trim() || undefined,
    telegramTopicId: telegramTopicId?.trim() || undefined,
    telegramGroupLabel: telegramGroupLabel?.trim() || undefined,
    enabled: true,
    minDelaySec: typeof minDelaySec === 'number' && minDelaySec >= 10 ? minDelaySec : 180,
    maxDelaySec: typeof maxDelaySec === 'number' && maxDelaySec >= 30 ? maxDelaySec : 420,
    maxPerHour: 4,
    uploadedToday: 0,
    status: 'ready',
    nextAllowedAt: null,
    lastUploadedAt: null,
  };
  state.uploadAccounts.push(newAcc);
  if (!state.config.selectedUploadAccountId && newAcc.platform === 'tiktok') {
    state.config.selectedUploadAccountId = newAcc.id;
  }
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, account: newAcc });
});

app.patch('/api/upload-accounts/:id', (req, res) => {
  const state = officeStore.getState();
  const acc = state.uploadAccounts.find((a) => a.id === req.params.id);
  if (!acc) {
    res.status(404).json({ error: 'Upload account not found' });
    return;
  }
  const patch = req.body as Partial<UploadAccount>;
  const preservedToken =
    typeof patch.tiktokAccessToken === 'string'
      ? patch.tiktokAccessToken.startsWith('••••')
        ? acc.tiktokAccessToken
        : patch.tiktokAccessToken.trim() || undefined
      : acc.tiktokAccessToken;
  Object.assign(acc, patch, { tiktokAccessToken: preservedToken });
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, account: acc });
});

app.delete('/api/upload-accounts/:id', (req, res) => {
  const state = officeStore.getState();
  const target = state.uploadAccounts.find((a) => a.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Akun upload tidak ditemukan' });
    return;
  }
  const samePlatform = state.uploadAccounts.filter((a) => a.platform === target.platform);
  if (samePlatform.length <= 1) {
    res.status(400).json({ error: `Minimal sisakan 1 akun ${target.platform}.` });
    return;
  }
  state.uploadAccounts = state.uploadAccounts.filter((a) => a.id !== req.params.id);
  if (state.config.selectedUploadAccountId === req.params.id) {
    state.config.selectedUploadAccountId = state.uploadAccounts.find((a) => a.platform === 'tiktok')?.id;
  }
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  res.json({ ok: true });
});

function syncProfileIdentityToStore(profileId: string, st: ProfileSessionStatus): boolean {
  const state = officeStore.getState();
  let changed = false;

  if (st.tiktokLoggedIn && st.tiktokHandle) {
    for (const acc of state.uploadAccounts) {
      if (acc.platform === 'tiktok' && resolveTiktokProfileId(acc, state.config) === profileId) {
        if (acc.handle !== st.tiktokHandle) {
          acc.handle = st.tiktokHandle;
          changed = true;
        }
      }
    }
  }

  if (st.telegramLoggedIn && st.telegramName) {
    for (const tgAcc of state.telegramAccounts ?? []) {
      if (resolveTelegramProfileId(tgAcc) === profileId) {
        if (tgAcc.botUsername !== st.telegramName) {
          tgAcc.botUsername = st.telegramName;
          changed = true;
        }
        if (tgAcc.label === 'Telegram Utama' && !tgAcc.label.includes(st.telegramName)) {
          tgAcc.label = `Telegram (${st.telegramName})`;
          changed = true;
        }
        if (tgAcc.status !== 'ready') {
          tgAcc.status = 'ready';
          changed = true;
        }
      }
    }
  }

  if (changed) {
    officeStore.persistNow();
  }
  return changed;
}

app.post('/api/upload-accounts/:id/check-profile', async (req, res) => {
  try {
    const state = officeStore.getState();
    const acc = state.uploadAccounts.find((a) => a.id === req.params.id);
    if (!acc || acc.platform !== 'tiktok') {
      res.status(404).json({ error: 'Akun TikTok tidak ditemukan.' });
      return;
    }
    const profileId = resolveTiktokProfileId(acc, state.config);
    if (req.body?.closeIfOpen) {
      await closeProfileBrowser(profileId).catch(() => {});
      await new Promise((r) => setTimeout(r, 600));
    }
    const st = await verifyProfileSession(profileId, { refreshIdentity: true });
    if (st.tiktokLoggedIn && st.tiktokHandle) {
      syncProfileIdentityToStore(profileId, st);
    }
    officeOrchestrator.broadcastState();
    res.json({
      ok: true,
      profileId,
      account: acc,
      status: st,
      state: officeStore.getPublicState(),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal memeriksa username TikTok di Chrome.',
    });
  }
});

// Telegram Multi-Account Pool (Chrome QR Web / Bot Token)
app.post('/api/telegram-accounts', (req, res) => {
  const state = officeStore.getState();
  const {
    label,
    authMode,
    botToken,
    defaultTarget,
    defaultTopicId,
    sendAsDocument,
  } = req.body as Partial<TelegramAccount>;
  if (!label?.trim()) {
    res.status(400).json({ error: 'Nama / Label akun Telegram wajib diisi (misal: Telegram Ali).' });
    return;
  }
  if (!state.telegramAccounts) state.telegramAccounts = [];
  const mode = authMode === 'bot_token' ? 'bot_token' : 'telegram_web';
  const cleanToken = botToken && !botToken.startsWith('••••') ? botToken.trim() : '';
  const id = `tg-acc-${Date.now().toString(36)}`;
  const newAcc: TelegramAccount = {
    id,
    label: label.trim(),
    authMode: mode,
    profileDir: id,
    botToken: cleanToken || undefined,
    defaultTarget: defaultTarget?.trim() || (mode === 'telegram_web' ? 'Saved Messages' : ''),
    defaultTopicId: defaultTopicId?.trim() || undefined,
    sendAsDocument: Boolean(sendAsDocument),
    enabled: true,
    sentToday: 0,
    lastSentAt: null,
    lastError: null,
    status: mode === 'bot_token' ? (cleanToken ? 'ready' : 'needs_login') : 'needs_login',
  };
  state.telegramAccounts.push(newAcc);
  state.config.selectedTelegramAccountId = newAcc.id;
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  const pubState = officeStore.getPublicState();
  const maskedAcc = pubState.telegramAccounts?.find((a) => a.id === newAcc.id) || newAcc;
  res.json({ ok: true, account: maskedAcc, state: pubState });
});

app.patch('/api/telegram-accounts/:id', (req, res) => {
  const state = officeStore.getState();
  const list = state.telegramAccounts ?? [];
  const acc = list.find((a) => a.id === req.params.id);
  if (!acc) {
    res.status(404).json({ error: 'Akun Telegram tidak ditemukan.' });
    return;
  }
  const patch = req.body as Partial<TelegramAccount>;
  const preservedToken =
    typeof patch.botToken === 'string'
      ? patch.botToken.startsWith('••••')
        ? acc.botToken
        : patch.botToken.trim() || undefined
      : acc.botToken;

  const nextMode = patch.authMode === 'bot_token' || patch.authMode === 'telegram_web' ? patch.authMode : acc.authMode;
  const profSt = getBrowserProfileStatus(resolveTelegramProfileId(acc));
  const nextStatus =
    patch.enabled === false
      ? 'disabled'
      : nextMode === 'bot_token'
      ? preservedToken
        ? 'ready'
        : 'needs_login'
      : profSt.telegramLoggedIn
      ? 'ready'
      : 'needs_login';

  Object.assign(acc, patch, {
    authMode: nextMode,
    botToken: preservedToken,
    status: nextStatus,
  });
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  const pubState = officeStore.getPublicState();
  const maskedAcc = pubState.telegramAccounts?.find((a) => a.id === acc.id) || acc;
  res.json({ ok: true, account: maskedAcc, state: pubState });
});

app.delete('/api/telegram-accounts/:id', (req, res) => {
  const state = officeStore.getState();
  const list = state.telegramAccounts ?? [];
  const target = list.find((a) => a.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Akun Telegram tidak ditemukan.' });
    return;
  }
  if (list.length <= 1) {
    res.status(400).json({ error: 'Minimal sisakan 1 akun Telegram.' });
    return;
  }
  state.telegramAccounts = list.filter((a) => a.id !== req.params.id);
  for (const u of state.uploadAccounts) {
    if (u.telegramAccountId === req.params.id) {
      u.telegramAccountId = undefined;
    }
  }
  if (state.config.selectedTelegramAccountId === req.params.id) {
    state.config.selectedTelegramAccountId = state.telegramAccounts[0]?.id || '';
  }
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

// Telegram Groups & Bot/Chrome Discovery/Test
app.post('/api/telegram-groups', (req, res) => {
  const state = officeStore.getState();
  const { label, chatId, targetQuery, topicId, telegramAccountId, bindUploadAccountId } = req.body as {
    label?: string;
    chatId?: string;
    targetQuery?: string;
    topicId?: string;
    telegramAccountId?: string;
    bindUploadAccountId?: string;
  };
  const effectiveChat = chatId?.trim() || targetQuery?.trim() || '';
  if (!effectiveChat) {
    res.status(400).json({ error: 'Nama grup / username / Chat ID Grup Telegram wajib diisi.' });
    return;
  }
  const cleanChat = effectiveChat;
  const cleanQuery = targetQuery?.trim() || cleanChat;
  const cleanTopic = topicId?.trim() || undefined;
  const acctScope = telegramAccountId?.trim() || state.config.selectedTelegramAccountId || undefined;
  const groupId = `tg-${cleanChat.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24) || 'chat'}${cleanTopic ? `-t${cleanTopic}` : ''}`;
  if (!state.telegramGroups) state.telegramGroups = [];
  const existing = state.telegramGroups.find((g) => g.id === groupId);
  const nextLabel = label?.trim() || existing?.label || `${cleanChat}${cleanTopic ? ` · Topik #${cleanTopic}` : ''}`;
  let savedGroup = existing;
  if (existing) {
    existing.label = nextLabel;
    existing.chatId = cleanChat;
    existing.targetQuery = cleanQuery;
    existing.topicId = cleanTopic;
    existing.telegramAccountId = acctScope;
  } else {
    savedGroup = {
      id: groupId,
      label: nextLabel,
      chatId: cleanChat,
      targetQuery: cleanQuery,
      topicId: cleanTopic,
      telegramAccountId: acctScope,
      chatType: cleanChat.startsWith('-') ? 'supergroup' : 'chat',
      createdAt: new Date().toISOString(),
    };
    state.telegramGroups.push(savedGroup);
  }
  if (bindUploadAccountId) {
    const acc = state.uploadAccounts.find((a) => a.id === bindUploadAccountId);
    if (acc) {
      acc.telegramGroupId = groupId;
      acc.telegramChatId = cleanChat;
      acc.telegramTopicId = cleanTopic;
      acc.telegramGroupLabel = nextLabel;
      if (acctScope) acc.telegramAccountId = acctScope;
    }
    state.config.selectedTelegramGroupId = groupId;
  }
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, group: savedGroup, state: officeStore.getPublicState() });
});

app.delete('/api/telegram-groups/:id', (req, res) => {
  const state = officeStore.getState();
  state.telegramGroups = (state.telegramGroups ?? []).filter((g) => g.id !== req.params.id);
  for (const acc of state.uploadAccounts) {
    if (acc.telegramGroupId === req.params.id) {
      acc.telegramGroupId = undefined;
    }
  }
  if (state.config.selectedTelegramGroupId === req.params.id) {
    state.config.selectedTelegramGroupId = '';
  }
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/telegram/discover-chats', async (req, res) => {
  try {
    const state = officeStore.getState();
    const accId =
      typeof req.body?.telegramAccountId === 'string' && req.body.telegramAccountId.trim()
        ? req.body.telegramAccountId.trim()
        : state.config.selectedTelegramAccountId;
    const acc = (state.telegramAccounts ?? []).find((a) => a.id === accId);
    const rawToken = typeof req.body?.botToken === 'string' ? req.body.botToken.trim() : '';
    const token =
      rawToken && !rawToken.startsWith('••••')
        ? rawToken
        : acc?.botToken || state.config.telegramBotToken || '';

    if (acc && rawToken && !rawToken.startsWith('••••')) {
      acc.botToken = rawToken;
      acc.authMode = 'bot_token';
      acc.status = 'ready';
    } else if (!acc && rawToken && !rawToken.startsWith('••••')) {
      state.config.telegramBotToken = rawToken;
    }

    let foundUsername = '';
    let detectedGroups: typeof state.telegramGroups = [];
    const useBot = acc ? acc.authMode === 'bot_token' : Boolean(token);

    if (useBot) {
      const found = await discoverTelegramGroups(token);
      foundUsername = found.botUsername;
      detectedGroups = found.groups.map((g) => ({ ...g, telegramAccountId: acc?.id }));
      if (acc) {
        acc.botUsername = found.botUsername;
        acc.status = 'ready';
      }
    } else {
      const profileId = acc ? resolveTelegramProfileId(acc) : 'tg-acc-1';
      await closeProfileBrowser(profileId).catch(() => {});
      const found = await discoverTelegramWebChats(profileId, acc?.id);
      foundUsername = found.accountName;
      detectedGroups = found.groups;
      if (acc) {
        acc.botUsername = found.accountName;
        acc.status = 'ready';
      }
    }

    if (!state.telegramGroups) state.telegramGroups = [];
    for (const grp of detectedGroups) {
      const idx = state.telegramGroups.findIndex((existing) => existing.id === grp.id);
      if (idx >= 0) {
        state.telegramGroups[idx] = { ...state.telegramGroups[idx], ...grp };
      } else {
        state.telegramGroups.push(grp);
      }
    }
    officeStore.persistNow();
    officeOrchestrator.broadcastState();
    res.json({
      ok: true,
      authMode: useBot ? 'bot_token' : 'telegram_web',
      botUsername: foundUsername,
      groups: detectedGroups,
      state: officeStore.getPublicState(),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal mendeteksi grup Telegram' });
  }
});

app.post('/api/telegram/test', async (req, res) => {
  try {
    const state = officeStore.getState();
    const accId =
      typeof req.body?.telegramAccountId === 'string' && req.body.telegramAccountId.trim()
        ? req.body.telegramAccountId.trim()
        : state.config.selectedTelegramAccountId;
    const acc = (state.telegramAccounts ?? []).find((a) => a.id === accId);
    const rawToken = typeof req.body?.botToken === 'string' ? req.body.botToken.trim() : '';
    const token =
      rawToken && !rawToken.startsWith('••••')
        ? rawToken
        : acc?.botToken || state.config.telegramBotToken || '';
    const chatId =
      (typeof req.body?.chatId === 'string' ? req.body.chatId.trim() : '') ||
      acc?.defaultTarget?.trim() ||
      '';
    const topicId =
      (typeof req.body?.topicId === 'string' ? req.body.topicId.trim() : '') ||
      acc?.defaultTopicId ||
      undefined;

    const useBot = acc ? acc.authMode === 'bot_token' : Boolean(token);
    if (useBot) {
      const out = await testTelegramDestination({ botToken: token, chatId, topicId });
      res.json({ ok: true, authMode: 'bot_token', ...out });
    } else {
      const profileId = acc ? resolveTelegramProfileId(acc) : 'tg-acc-1';
      await closeProfileBrowser(profileId).catch(() => {});
      const matchedGroup = (state.telegramGroups ?? []).find(
        (g) => g.chatId === chatId || g.id === chatId || g.label === chatId
      );
      const out = await testTelegramWebDestination({
        profileId,
        chatId: matchedGroup?.chatId || chatId || 'Saved Messages',
        targetQuery: matchedGroup?.targetQuery || matchedGroup?.label || chatId || 'Saved Messages',
      });
      res.json({ ok: true, authMode: 'telegram_web', ...out });
    }
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal mengirim pesan tes ke Telegram' });
  }
});

app.post('/api/jobs/:id/resend-telegram', async (req, res) => {
  try {
    const out = await officeOrchestrator.resendJobToTelegram(req.params.id);
    res.json({ ok: true, ...out, state: officeStore.getPublicState() });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal mengirim ulang video ke Telegram';
    res.status(msg === 'JOB_NOT_FOUND' ? 404 : 400).json({ error: msg });
  }
});

// Upload & Serve Model (Cewek) + Product Reference Photos
app.post('/api/assets/upload', async (req, res) => {
  try {
    const { kind, fileName, dataUrl, setAsDefaultModel } = req.body as {
      kind?: 'model' | 'product';
      fileName?: string;
      dataUrl?: string;
      setAsDefaultModel?: boolean;
    };
    const folder = kind === 'model' ? 'models' : 'products';
    if (!dataUrl || typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'dataUrl gambar wajib dikirim' });
      return;
    }
    const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) {
      res.status(400).json({ error: 'Format gambar harus PNG, JPG, atau WEBP base64 data URL' });
      return;
    }
    const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length < 200 || buf.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'Ukuran gambar harus di antara 200 byte sampai 10 MB' });
      return;
    }
    const baseClean = (fileName || kind || 'asset')
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .slice(0, 32);
    const outName = `${baseClean}-${Date.now().toString(36)}.${ext}`;
    const dir = path.resolve(process.cwd(), 'data', 'assets', folder);
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, outName);
    fs.writeFileSync(filePath, buf);
    const publicUrl = `/api/assets/${folder}/${outName}`;

    if (kind === 'model' && setAsDefaultModel !== false) {
      const state = officeStore.getState();
      state.config.defaultModelImagePath = filePath;
      state.config.defaultModelImageUrl = publicUrl;
      state.config.defaultModelDescription = 'wanita muda Indonesia sesuai persis foto referensi model yang diunggah';
      const described = await describeUploadedModelPhoto({
        imagePath: filePath,
        geminiApiKey: state.config.geminiApiKey,
      }).catch(() => null);
      if (described) {
        state.config.defaultModelDescription = described;
      }
      officeStore.persistNow();
      officeOrchestrator.broadcastState();
    }

    res.json({ ok: true, filePath, publicUrl });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan gambar' });
  }
});

app.get('/api/assets/:folder/:fileName', (req, res) => {
  const folder = req.params.folder === 'models' ? 'models' : req.params.folder === 'products' ? 'products' : null;
  if (!folder) {
    res.status(400).json({ error: 'Folder aset tidak valid' });
    return;
  }
  const safeName = path.basename(req.params.fileName);
  const ext = path.extname(safeName).toLowerCase();
  if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
    res.status(400).json({ error: 'Format gambar tidak didukung' });
    return;
  }
  const fullPath = path.resolve(process.cwd(), 'data', 'assets', folder, safeName);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Gambar tidak ditemukan' });
    return;
  }
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  res.setHeader('Content-Type', mime);
  fs.createReadStream(fullPath).pipe(res);
});

// Product Catalog CRUD (Allow user to queue real products with skill, dimensions & assets)
app.post('/api/products', (req, res) => {
  const state = officeStore.getState();
  const body = req.body as Partial<ProductSeed>;
  if (!body.productName?.trim() && !body.productUrl?.trim()) {
    res.status(400).json({ error: 'productName atau productUrl wajib diisi' });
    return;
  }
  const nameVal = body.productName?.trim() || body.productUrl?.trim() || 'Produk TikTok';
  const created: ProductSeed = {
    id: `prod-user-${Date.now().toString(36)}`,
    productName: nameVal,
    category: body.category?.trim() || (body.skillType === 'furniture' ? 'Furniture & Perlengkapan Rumah' : 'Affiliate TikTok'),
    sourcePlatform: body.sourcePlatform === 'shopee' ? 'shopee' : 'tiktok',
    priceIdr: typeof body.priceIdr === 'number' && body.priceIdr > 0 ? body.priceIdr : 99000,
    commissionPercent: typeof body.commissionPercent === 'number' ? body.commissionPercent : 15,
    trendScore: typeof body.trendScore === 'number' ? body.trendScore : 98,
    sellingPoints:
      Array.isArray(body.sellingPoints) && body.sellingPoints.length > 0
        ? body.sellingPoints
        : ['Kualitas teruji', 'Promo terbatas', 'Checkout keranjang kuning'],
    skillType: body.skillType || 'auto',
    dimensionsCm: body.dimensionsCm?.trim() || undefined,
    productUrl: body.productUrl?.trim() || undefined,
    tiktokProductQuery: body.tiktokProductQuery?.trim() || undefined,
    productImagePath: body.productImagePath?.trim() || undefined,
    productImageUrl: body.productImageUrl?.trim() || undefined,
    modelImagePath: body.modelImagePath?.trim() || undefined,
    modelImageUrl: body.modelImageUrl?.trim() || undefined,
  };
  state.productCatalog.unshift(created);
  officeOrchestrator.enqueuePriorityProduct(created.id);
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, product: created });
});

app.delete('/api/products/:id', (req, res) => {
  const state = officeStore.getState();
  if (state.productCatalog.length <= 1) {
    res.status(400).json({ error: 'Minimal sisakan 1 produk di katalog' });
    return;
  }
  state.productCatalog = state.productCatalog.filter((p) => p.id !== req.params.id);
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true });
});

// Production Readiness & Interactive Chrome Profile Login
app.get('/api/readiness', (_req, res) => {
  const state = officeStore.getState();
  const browser = findBrowserExecutable();
  const shared = state.config.sharedBrowserProfile !== false;
  const sharedStatus = getBrowserProfileStatus('flow-01');

  res.json({
    browserName: browser.name,
    browserExecutableFound: Boolean(browser.executablePath),
    desktopSession: getWindowsDesktopContext(),
    sharedBrowserProfile: shared,
    sharedStatus,
    deliveryMode: state.config.deliveryMode || 'telegram',
    supportsProfileCheck: true,
    telegramBotConfigured: Boolean(
      state.config.telegramBotToken?.trim() ||
        (state.telegramAccounts ?? []).some((a) =>
          a.authMode === 'bot_token'
            ? Boolean(a.botToken?.trim())
            : Boolean(getBrowserProfileStatus(resolveTelegramProfileId(a)).telegramLoggedIn)
        )
    ),
    telegramGroupsCount: state.telegramGroups?.length ?? 0,
    hasGeminiKey: Boolean(state.config.geminiApiKey),
    hasAnthropicKey: Boolean(state.config.anthropicApiKey),
    hasTiktokToken: Boolean(state.config.tiktokAccessToken),
    flowProfiles: state.flowAccounts.map((a) => {
      const pId = resolveFlowProfileId(a, state.config);
      const st = getBrowserProfileStatus(pId);
      return {
        id: a.id,
        label: a.label,
        profileDir: pId,
        hasSession: st.flowLoggedIn,
        flowLoggedIn: st.flowLoggedIn,
        isOpen: st.isOpen,
        isLocked: st.isLocked,
        hasApiKey: Boolean(a.apiKey),
      };
    }),
    tiktokProfiles: state.uploadAccounts
      .filter((a) => a.platform === 'tiktok')
      .map((a) => {
        const pId = resolveTiktokProfileId(a, state.config);
        const st = getBrowserProfileStatus(pId);
        if (
          st.tiktokLoggedIn &&
          st.tiktokHandle &&
          ['@racun.tech.harian', '@spill.hemat.id', '@tiktok.belum.login'].includes(a.handle)
        ) {
          a.handle = st.tiktokHandle;
          officeStore.scheduleSave();
        }
        return {
          id: a.id,
          handle: a.handle,
          detectedHandle: st.tiktokHandle ?? null,
          profileDir: pId,
          hasSession: st.tiktokLoggedIn,
          tiktokLoggedIn: st.tiktokLoggedIn,
          isOpen: st.isOpen,
          isLocked: st.isLocked,
          hasToken: Boolean(a.tiktokAccessToken),
        };
      }),
    telegramProfiles: (state.telegramAccounts ?? []).map((a) => {
      const pId = resolveTelegramProfileId(a);
      const st = getBrowserProfileStatus(pId);
      if (st.telegramLoggedIn && st.telegramName && !a.botUsername) {
        a.botUsername = st.telegramName;
        officeStore.scheduleSave();
      }
      const hasReady = a.authMode === 'bot_token' ? Boolean(a.botToken?.trim()) : Boolean(st.telegramLoggedIn);
      return {
        id: a.id,
        label: a.label,
        detectedName: st.telegramName ?? null,
        authMode: a.authMode,
        profileDir: pId,
        hasSession: hasReady,
        telegramLoggedIn: Boolean(st.telegramLoggedIn),
        isOpen: st.isOpen,
        isLocked: st.isLocked,
        hasBotToken: Boolean(a.botToken?.trim()),
      };
    }),
  });
});

app.post('/api/browser/login', async (req, res) => {
  try {
    const { kind = 'both', accountId = 'flow-01' } = req.body as {
      kind?: 'both' | 'flow' | 'tiktok' | 'telegram';
      accountId?: string;
    };
    const state = officeStore.getState();
    let profileId = 'flow-01';
    if (kind === 'flow') {
      const acc = state.flowAccounts.find((a) => a.id === accountId);
      profileId = acc ? resolveFlowProfileId(acc, state.config) : accountId;
    } else if (kind === 'tiktok') {
      const acc = state.uploadAccounts.find((a) => a.id === accountId);
      profileId = acc ? resolveTiktokProfileId(acc, state.config) : accountId;
    } else if (kind === 'telegram') {
      const acc = (state.telegramAccounts ?? []).find((a) => a.id === accountId);
      profileId = acc ? resolveTelegramProfileId(acc) : accountId;
    }

    const launched = await openInteractiveLoginWindow({
      kind,
      profileId,
      onStatusChange: (st) => {
        syncProfileIdentityToStore(profileId, st);
        officeOrchestrator.broadcastState();
      },
    });
    res.json({ ok: true, profileId, ...launched });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuka Chrome login' });
  }
});

app.post('/api/browser/logout', async (req, res) => {
  try {
    const {
      kind = 'flow',
      accountId,
      profileId: explicitProfileId,
      reopenLogin = true,
    } = req.body as {
      kind?: 'flow' | 'tiktok' | 'telegram' | 'both';
      accountId?: string;
      profileId?: string;
      reopenLogin?: boolean;
    };
    const state = officeStore.getState();
    let profileId = explicitProfileId?.trim() || 'flow-01';
    if (!explicitProfileId && accountId) {
      if (kind === 'flow') {
        const acc = state.flowAccounts.find((a) => a.id === accountId);
        profileId = acc ? resolveFlowProfileId(acc, state.config) : accountId;
      } else if (kind === 'tiktok') {
        const acc = state.uploadAccounts.find((a) => a.id === accountId);
        profileId = acc ? resolveTiktokProfileId(acc, state.config) : accountId;
      } else if (kind === 'telegram') {
        const acc = (state.telegramAccounts ?? []).find((a) => a.id === accountId);
        profileId = acc ? resolveTelegramProfileId(acc) : accountId;
      }
    }

    const status = await logoutBrowserProfile({ kind, profileId });
    if (kind === 'tiktok' || kind === 'both') {
      for (const acc of state.uploadAccounts) {
        if (acc.platform === 'tiktok' && resolveTiktokProfileId(acc, state.config) === profileId) {
          acc.handle = '@tiktok.belum.login';
        }
      }
      officeStore.persistNow();
    }
    if (kind === 'telegram') {
      for (const acc of state.telegramAccounts ?? []) {
        if (resolveTelegramProfileId(acc) === profileId) {
          acc.botUsername = undefined;
          acc.status = acc.authMode === 'bot_token' && acc.botToken ? 'ready' : 'needs_login';
        }
      }
      officeStore.persistNow();
    }
    if (kind === 'flow' || kind === 'both') {
      for (const acc of state.flowAccounts) {
        if (resolveFlowProfileId(acc, state.config) === profileId) {
          acc.status = 'active';
          acc.usedToday = 0;
          acc.email = '';
          acc.realCreditsRemaining = null;
          acc.creditResetLabel = null;
          acc.creditCheckedAt = null;
          acc.planTier = null;
          acc.cookieHealth = 'needs_refresh';
          acc.lastError = 'Sesi di-logout untuk ganti akun Google Flow';
        }
      }
      officeStore.persistNow();
    }

    let launched: Awaited<ReturnType<typeof openInteractiveLoginWindow>> | undefined;
    if (reopenLogin !== false) {
      launched = await openInteractiveLoginWindow({
        kind,
        profileId,
        onStatusChange: (st) => {
          syncProfileIdentityToStore(profileId, st);
          officeOrchestrator.broadcastState();
        },
      });
    }

    officeOrchestrator.broadcastState();
    res.json({ ok: true, kind, profileId, status, reopened: Boolean(launched?.opened), launched });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal logout akun browser' });
  }
});

app.post('/api/browser/verify', async (req, res) => {
  try {
    const profileId =
      typeof req.body?.profileId === 'string' && req.body.profileId.trim()
        ? req.body.profileId.trim()
        : 'flow-01';
    if (req.body?.closeIfOpen) {
      await closeProfileBrowser(profileId);
      await new Promise((r) => setTimeout(r, 700));
    }
    const status = await verifyProfileSession(profileId, {
      refreshIdentity: Boolean(req.body?.refreshIdentity),
    });
    syncProfileIdentityToStore(profileId, status);
    const state = officeStore.getState();
    let creditSnapshot: unknown = null;
    if (status.flowLoggedIn && req.body?.checkCredits !== false) {
      const targetAcc =
        state.flowAccounts.find((a) => resolveFlowProfileId(a, state.config) === profileId) ??
        state.flowAccounts[0];
      if (targetAcc) {
        try {
          const out = await officeOrchestrator.checkFlowAccountCreditsNow(targetAcc.id);
          creditSnapshot = out.snapshot;
        } catch {
          // Non-fatal if credit check fails temporarily
        }
      }
    }
    officeOrchestrator.broadcastState();
    res.json({ ok: true, profileId, status, creditSnapshot, state: officeStore.getPublicState() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal memeriksa status login Chrome' });
  }
});

app.post('/api/browser/close', async (req, res) => {
  try {
    const profileId =
      typeof req.body?.profileId === 'string' && req.body.profileId.trim()
        ? req.body.profileId.trim()
        : 'flow-01';
    await closeProfileBrowser(profileId);
    const status = getBrowserProfileStatus(profileId);
    officeOrchestrator.broadcastState();
    res.json({ ok: true, profileId, status });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menutup Chrome profil' });
  }
});

// Video Disk Storage Summary & Auto-Prune Endpoints (registered BEFORE :fileName)
app.get('/api/videos/storage', (_req, res) => {
  const state = officeStore.getState();
  const maxKeep = state.config.maxSavedUploadedVideos ?? 5;
  res.json({ ok: true, ...getVideoStorageSummary(maxKeep) });
});

app.post('/api/videos/prune', (req, res) => {
  const maxKeep =
    typeof req.body?.maxKeep === 'number' && Number.isFinite(req.body.maxKeep)
      ? req.body.maxKeep
      : undefined;
  const clearScreenshots = Boolean(req.body?.clearScreenshots);
  const keepConfigLimit = Boolean(req.body?.keepConfigLimit);
  const result = officeOrchestrator.pruneVideosNow({
    maxKeep,
    clearScreenshots,
    keepConfigLimit,
  });
  const state = officeStore.getState();
  res.json({
    ok: true,
    ...result,
    ...getVideoStorageSummary(state.config.maxSavedUploadedVideos ?? 5),
  });
});

// Serve Generated Real MP4 Videos & Debug Screenshots
app.get('/api/videos/:fileName', (req, res) => {
  const safeName = path.basename(req.params.fileName);
  if (!safeName.endsWith('.mp4') && !safeName.endsWith('.png')) {
    res.status(400).json({ error: 'Format file tidak didukung' });
    return;
  }
  const videosDir = path.resolve(process.cwd(), 'data', 'videos');
  const fullPath = path.join(videosDir, safeName);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Video belum ditemukan di disk' });
    return;
  }

  if (safeName.endsWith('.png')) {
    res.setHeader('Content-Type', 'image/png');
    fs.createReadStream(fullPath).pipe(res);
    return;
  }

  const stat = fs.statSync(fullPath);
  const fileSize = stat.size;
  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': 'video/mp4',
    });
    fs.createReadStream(fullPath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': 'video/mp4',
    });
    fs.createReadStream(fullPath).pipe(res);
  }
});

// Blueprints for n8n / LangGraph / Claude Desktop
app.get('/api/blueprints', (_req, res) => {
  const state = officeStore.getPublicState();
  res.json({
    claudeDesktopConfig: buildClaudeDesktopConfig(process.cwd()),
    langGraphPython: buildLangGraphPythonScript(state),
    n8nWorkflow: buildN8nWorkflowJson(state),
  });
});

// Interactive Worker & Reminder Chat
app.get('/api/workers', (_req, res) => {
  res.json({ workers: Object.values(WORKER_PERSONAS) });
});

app.post('/api/chat', async (req, res) => {
  try {
    const { workerId, message } = req.body as { workerId?: WorkerNodeId; message?: string };
    if (!workerId || !message?.trim()) {
      res.status(400).json({ error: 'workerId dan message wajib diisi' });
      return;
    }
    const result = await handleWorkerChat(workerId, message);
    res.json({ ok: true, ...result, state: officeStore.getPublicState() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Chat gagal' });
  }
});

// Walking Reminders Management
app.post('/api/reminders/:id/dismiss', (req, res) => {
  officeOrchestrator.dismissReminder(req.params.id);
  res.json({ ok: true });
});

app.post('/api/reminders/trigger', (req, res) => {
  const floor = (req.body?.floor as FloorId) || 'tiktok';
  const state = officeStore.getState();
  const remaining = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status === 'active' ? Math.max(0, a.dailyLimit - a.usedToday) : 0),
    0
  );
  const rem = officeOrchestrator.pushReminder({
    severity: remaining < 20 ? 'warn' : 'info',
    floor,
    speakerId: floor === 'tiktok' ? 'reminder-floor1' : 'reminder-floor2',
    speakerName:
      floor === 'tiktok' ? 'Kiki (Pengingat Lt.1)' : 'Bima (Pengingat Lt.2)',
    title: `Laporan Patroli ${floor === 'tiktok' ? 'Lantai 1 TikTok' : 'Lantai 2 Shopee'}`,
    message: `Progres saat ini ${state.metrics.videosCompleted}/${state.config.targetVideosPerDay} video, sisa kredit Flow ${remaining}. Klik untuk mengobrol atau beri instruksi.`,
    suggestedAction:
      remaining < 20
        ? { label: 'Isi Ulang Pool', endpoint: '/api/flow-accounts/recharge' }
        : { label: 'Jalankan 1 Tiket', endpoint: '/api/batch/single' },
  });
  res.json({ ok: true, reminder: rem });
});

// MCP Live Connection Control (Connect built-in or external custom Google Flow & TikTok MCP)
app.post('/api/mcp-servers/connect-all', async (_req, res) => {
  await mcpClientManager.connectAll(() => officeOrchestrator.broadcastState());
  res.json({ ok: true, mcpServers: officeStore.getPublicState().mcpServers });
});

app.post('/api/mcp-servers/:id/connect', async (req, res) => {
  const state = officeStore.getState();
  const srv = state.mcpServers.find((s) => s.id === req.params.id);
  if (!srv) {
    res.status(404).json({ error: 'MCP server tidak ditemukan' });
    return;
  }
  const { command, args, env } = req.body as {
    command?: string;
    args?: string[];
    env?: Record<string, string>;
  };
  if (typeof command === 'string' && command.trim()) {
    srv.command = command.trim();
    if (Array.isArray(args)) {
      srv.args = args;
    } else {
      delete srv.args;
    }
    if (!srv.command.startsWith('npx tsx mcp-servers/')) {
      srv.scriptPath = '';
    }
  }
  if (env && typeof env === 'object') {
    const nextEnv: Record<string, string> = { ...(srv.env ?? {}) };
    for (const [k, v] of Object.entries(env)) {
      if (typeof v === 'string' && !v.startsWith('••••')) {
        if (v.trim()) nextEnv[k] = v.trim();
        else delete nextEnv[k];
      }
    }
    srv.env = nextEnv;
  }
  officeStore.persistNow();

  try {
    await mcpClientManager.connectServer(srv.id);
    officeOrchestrator.emitEvent({
      type: 'mcp_call',
      fromNode: 'mcp_rack',
      color: '#10b981',
      label: `MCP Terhubung: ${srv.name}`,
      detail: `${srv.tools.length} tool aktif (${srv.tools.map((t) => t.name).join(', ')})`,
    });
    officeOrchestrator.broadcastState();
    res.json({ ok: true, server: officeStore.getPublicState().mcpServers.find((s) => s.id === srv.id) });
  } catch (err) {
    officeOrchestrator.broadcastState();
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal menghubungkan MCP',
      server: officeStore.getPublicState().mcpServers.find((s) => s.id === srv.id),
    });
  }
});

app.post('/api/mcp-servers/:id/disconnect', async (req, res) => {
  const state = officeStore.getState();
  const srv = state.mcpServers.find((s) => s.id === req.params.id);
  if (!srv) {
    res.status(404).json({ error: 'MCP server tidak ditemukan' });
    return;
  }
  await mcpClientManager.disconnectServer(srv.id);
  srv.connected = false;
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, server: srv });
});

// External Webhook Receiver (for n8n / LangGraph / Python scripts to animate the 3D Virtual Office!)
app.post('/api/webhooks/external', (req, res) => {
  const { type, fromNode, toNode, label, detail, color } = req.body as {
    type?: string;
    fromNode?: AgentId | 'mcp_rack' | 'flow_pool' | 'upload_gate';
    toNode?: AgentId | 'mcp_rack' | 'flow_pool' | 'upload_gate';
    label?: string;
    detail?: string;
    color?: string;
  };

  const event = officeOrchestrator.emitEvent({
    type: (type as never) || 'packet_transfer',
    fromNode,
    toNode,
    label: label || 'External Orchestrator Event',
    detail,
    color: color || '#38bdf8',
  });

  if (type === 'memory_reset') {
    const state = officeStore.getState();
    (Object.keys(state.agents) as AgentId[]).forEach((id) => {
      state.agents[id].currentContextTokens = 0;
    });
    state.metrics.memoryResetsCount += 1;
    officeOrchestrator.broadcastState();
  }

  res.json({ ok: true, event });
});

// Live sub-step percentage progress webhook used by MCP stdio child servers
app.post('/api/webhooks/progress', (req, res) => {
  const { jobId, percent, label } = req.body as {
    jobId?: string;
    percent?: number;
    label?: string;
  };
  if (typeof percent === 'number' && label) {
    officeOrchestrator.updateJobProgress(jobId, percent, label);
  }
  res.json({ ok: true });
});

// Serve built frontend in production if dist/ exists
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
officeOrchestrator.attachWebSocketServer(wss);

let listenAttempts = 0;
const startListening = () => {
  listenAttempts += 1;
  server.listen(PORT, () => {
    console.log(`[KANTOR AI] Server & WebSocket berjalan di http://localhost:${PORT}`);
    // Auto-connect built-in / configured MCP servers via real stdio transport
    void mcpClientManager.connectAll(() => officeOrchestrator.broadcastState());
    // Silently heal any Chrome profile whose Cookies DB already has saved login while session-status.json is stale
    if (process.env.KANTOR_AI_SKIP_STARTUP_PRUNE !== '1') {
      void (async () => {
        const st = officeStore.getState();
        const checked = new Set<string>();
        for (const acc of st.uploadAccounts.filter((a) => a.platform === 'tiktok')) {
          const pId = resolveTiktokProfileId(acc, st.config);
          if (checked.has(pId)) continue;
          checked.add(pId);
          const cur = getBrowserProfileStatus(pId);
          if (!cur.isLocked && !cur.tiktokLoggedIn && hasProfileCookiesFile(pId)) {
            const healed = await verifyProfileSession(pId, { refreshIdentity: true }).catch(() => null);
            if (healed && (healed.tiktokLoggedIn || healed.flowLoggedIn)) {
              syncProfileIdentityToStore(pId, healed);
              officeOrchestrator.broadcastState();
            }
          }
        }
      })();
    }
  });
};

const handleListenError = (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE' && listenAttempts < 3) {
    setTimeout(() => {
      startListening();
    }, 600);
    return;
  }
  if (err.code === 'EADDRINUSE') {
    console.error(
      `[KANTOR AI] Port ${PORT} sudah dipakai oleh proses lain. Tutup proses yang memakai port ${PORT} atau jalankan dengan PORT berbeda.`
    );
  } else {
    console.error('[KANTOR AI] Server gagal dijalankan:', err);
  }
  process.exit(1);
};

server.on('error', handleListenError);
wss.on('error', (err: NodeJS.ErrnoException) => {
  // Forward server listen errors cleanly without duplicate stack crashes
  if (err.code !== 'EADDRINUSE') {
    console.error('[KANTOR AI] WebSocket error:', err);
  }
});

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    officeStore.persistNow();
  } catch {
    // ignore
  }
  void mcpClientManager.closeAll();
  wss.clients.forEach((client) => client.terminate());
  try {
    wss.close();
    server.close(() => {
      process.exit(0);
    });
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
  } catch {
    process.exit(0);
  }
  // Hard exit guard without .unref() so tsx watch on Windows never deadlocks on restart
  setTimeout(() => process.exit(0), 350);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

startListening();
