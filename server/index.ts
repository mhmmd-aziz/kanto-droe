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
  logoutBrowserProfile,
  openInteractiveLoginWindow,
  resolveFlowProfileId,
  resolveTiktokProfileId,
  verifyProfileSession,
} from './providers/browserSession';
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

app.post('/api/batch/start', (req, res) => {
  const count = typeof req.body?.count === 'number' ? Math.max(1, Math.min(100, req.body.count)) : undefined;
  officeOrchestrator.startBatch(count);
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/top', (req, res) => {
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

// Upload Accounts & Anti-Shadowban Config
app.post('/api/upload-accounts', (req, res) => {
  const state = officeStore.getState();
  const { handle, platform, minDelaySec, maxDelaySec, publishMode } = req.body as Partial<UploadAccount>;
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
  officeStore.scheduleSave();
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
  officeStore.persistNow();
  officeOrchestrator.broadcastState();
  res.json({ ok: true });
});

// Upload & Serve Model (Cewek) + Product Reference Photos
app.post('/api/assets/upload', (req, res) => {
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
    sharedBrowserProfile: shared,
    sharedStatus,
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
        return {
          id: a.id,
          handle: a.handle,
          profileDir: pId,
          hasSession: st.tiktokLoggedIn,
          tiktokLoggedIn: st.tiktokLoggedIn,
          isOpen: st.isOpen,
          isLocked: st.isLocked,
          hasToken: Boolean(a.tiktokAccessToken),
        };
      }),
  });
});

app.post('/api/browser/login', async (req, res) => {
  try {
    const { kind = 'both', accountId = 'flow-01' } = req.body as {
      kind?: 'both' | 'flow' | 'tiktok';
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
    }

    const launched = await openInteractiveLoginWindow({
      kind,
      profileId,
      onStatusChange: () => {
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
      kind?: 'flow' | 'tiktok' | 'both';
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
      }
    }

    const status = await logoutBrowserProfile({ kind, profileId });
    if (kind === 'flow' || kind === 'both') {
      for (const acc of state.flowAccounts) {
        if (resolveFlowProfileId(acc, state.config) === profileId) {
          acc.cookieHealth = 'needs_refresh';
          acc.lastError = 'Sesi di-logout manual oleh pengguna';
        }
      }
      officeStore.persistNow();
    }

    let launched: Awaited<ReturnType<typeof openInteractiveLoginWindow>> | undefined;
    if (reopenLogin !== false) {
      launched = await openInteractiveLoginWindow({
        kind,
        profileId,
        onStatusChange: () => {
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
    const status = await verifyProfileSession(profileId);
    officeOrchestrator.broadcastState();
    res.json({ ok: true, profileId, status });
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
