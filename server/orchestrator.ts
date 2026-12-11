import fs from 'fs';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  AgentId,
  FloorId,
  GoogleFlowAccount,
  OfficeEvent,
  OfficeReminder,
  OfficeRuntimeState,
  ProductSeed,
  StoryboardPanel,
  TelegramAccount,
  VideoJob,
  VideoJobLog,
  WorkerNodeId,
} from '../shared/types';
import {
  calculateTokenCostUsd,
  extractProductIdsFromUrl,
  matchesProductNiche,
  MODEL_SPECS,
  scoreProductNicheMatch,
} from '../shared/models';
import { officeStore } from './store';
import { callLiveLlmIfConfigured } from './liveLlm';
import { createInitialMetrics } from './defaults';
import {
  buildFlowVisualPrompt,
  checkGoogleFlowAccountCredits,
  type FlowCreditSnapshot,
  generateRealVideo,
  VideoGenerationError,
} from './providers/videoGenerator';
import { uploadRealToTikTok, TiktokUploadError } from './providers/tiktokUploader';
import {
  canonicalProductKey,
  deduplicateProductCatalog,
  researchRealTikTokProducts,
  TiktokResearchError,
} from './providers/tiktokResearcher';
import {
  deliverVideoToTelegramAccount,
  TelegramDeliveryError,
  type TelegramSendResult,
} from './providers/telegramSender';
import {
  closeProfileBrowser,
  getBrowserProfileStatus,
  resolveFlowProfileId,
  resolveTelegramProfileId,
  resolveTiktokProfileId,
} from './providers/browserSession';
import { mcpClientManager } from './mcpClientManager';
import {
  buildSkillDesignPackage,
  detectSkillForProduct,
  extractDimensionsCm,
  normalizeDimensionsCm,
  sanitizeProductSellingPointsForVideo,
} from './skillDesigner';
import { pruneStoredVideos } from './videoStorage';

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

class OfficeOrchestrator {
  private wss: WebSocketServer | null = null;
  private loopRunning = false;
  private stopRequested = false;
  private priorityProductQueue: string[] = [];
  private activeResearchPromise: Promise<{
    ok: boolean;
    sourceSummary: string;
    products: ProductSeed[];
    errorCode?: string;
    errorMessage?: string;
  }> | null = null;

  public enqueuePriorityProduct(productId: string) {
    if (productId && !this.priorityProductQueue.includes(productId)) {
      this.priorityProductQueue.unshift(productId);
    }
  }

  public startSelectedProductsBatch(productIds: string[]): {
    started: boolean;
    queuedCount: number;
    queuedProducts: ProductSeed[];
    error?: string;
  } {
    const state = officeStore.getState();
    if (this.loopRunning || state.isRunningBatch) {
      return {
        started: false,
        queuedCount: 0,
        queuedProducts: [],
        error: 'Masih ada batch video yang sedang berjalan. Hentikan atau tunggu selesai dulu.',
      };
    }

    const seen = new Set<string>();
    const selectedProducts: ProductSeed[] = [];
    for (const rawId of productIds) {
      const id = typeof rawId === 'string' ? rawId.trim() : '';
      if (!id || seen.has(id)) continue;
      const found = state.productCatalog.find((p) => p.id === id);
      if (found) {
        seen.add(id);
        selectedProducts.push(found);
      }
    }

    if (selectedProducts.length === 0) {
      return {
        started: false,
        queuedCount: 0,
        queuedProducts: [],
        error: 'Produk yang dipilih tidak ditemukan di katalog riset.',
      };
    }

    // Preserve exact user-selected order (FIFO via pickProduct shift)
    this.priorityProductQueue = selectedProducts.map((p) => p.id);
    const shortPreview = selectedProducts
      .slice(0, 3)
      .map((p) => p.productName.split(/\s+/).slice(0, 2).join(' '))
      .join(', ');
    const suffix = selectedProducts.length > 3 ? ` +${selectedProducts.length - 3} lainnya` : '';
    this.startBatch(
      selectedProducts.length,
      `Memproses ${selectedProducts.length} produk pilihan (${shortPreview}${suffix})...`
    );

    return {
      started: true,
      queuedCount: selectedProducts.length,
      queuedProducts: selectedProducts,
    };
  }

  public updateJobProgress(jobId: string | undefined, percent: number, label: string) {
    const state = officeStore.getState();
    const target =
      (jobId ? state.jobs.find((j) => j.id === jobId) : undefined) ??
      (state.activeJobId ? state.jobs.find((j) => j.id === state.activeJobId) : undefined);

    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    if (target) {
      target.progressPercent = clamped;
      target.progressStageLabel = label;
      if (target.currentAgent && state.agents[target.currentAgent]?.status !== 'error') {
        state.agents[target.currentAgent].currentTask = label;
      }
    }

    const total = Math.max(1, state.activeBatchTotal ?? 1);
    const processed = Math.min(total, state.activeBatchProcessed ?? 0);
    const activeFrac = target && target.status !== 'completed' && target.status !== 'failed' ? clamped / 100 : 0;
    state.batchProgressPercent = Math.max(
      0,
      Math.min(100, Math.round(((processed + activeFrac) / total) * 100))
    );
    state.batchStatusLabel = target ? `#${target.cycleNumber} ${target.productName}: ${label}` : label;
    officeStore.scheduleSave();
    this.broadcastState();
  }

  public async runRealTikTokResearch(
    niche?: string,
    limit = 6,
    preferredAccountId?: string
  ): Promise<{
    ok: boolean;
    sourceSummary: string;
    products: ProductSeed[];
    errorCode?: string;
    errorMessage?: string;
  }> {
    if (this.activeResearchPromise) {
      return this.activeResearchPromise;
    }
    const runPromise = this.executeRealTikTokResearch(niche, limit, preferredAccountId);
    this.activeResearchPromise = runPromise;
    try {
      return await runPromise;
    } finally {
      if (this.activeResearchPromise === runPromise) {
        this.activeResearchPromise = null;
      }
    }
  }

  private async executeRealTikTokResearch(
    niche?: string,
    limit = 6,
    preferredAccountId?: string
  ): Promise<{
    ok: boolean;
    sourceSummary: string;
    products: ProductSeed[];
    errorCode?: string;
    errorMessage?: string;
  }> {
    const state = officeStore.getState();
    if (typeof niche === 'string') {
      state.config.preferredResearchNiche = niche.trim();
    }
    const tiktokAccs = state.uploadAccounts.filter((a) => a.enabled && a.platform === 'tiktok');
    const chosenId = preferredAccountId || state.config.selectedUploadAccountId;
    const preferredAcc = tiktokAccs.find((a) => a.id === chosenId) ?? tiktokAccs[0];
    const acc =
      (preferredAcc && getBrowserProfileStatus(resolveTiktokProfileId(preferredAcc, state.config)).tiktokLoggedIn
        ? preferredAcc
        : tiktokAccs.find((a) => getBrowserProfileStatus(resolveTiktokProfileId(a, state.config)).tiktokLoggedIn)) ??
      preferredAcc ??
      state.uploadAccounts[0];
    if (!acc) {
      return {
        ok: false,
        sourceSummary: '',
        products: [],
        errorCode: 'no_account',
        errorMessage: 'Belum ada akun TikTok aktif untuk melakukan riset.',
      };
    }

    const profileId = resolveTiktokProfileId(acc, state.config);
    await closeProfileBrowser(profileId).catch(() => {});
    officeStore.persistNow();

    this.setAgentStatus('analisis', 'mcp_call', 'Riset langsung produk laris TikTok di Chrome...');
    this.emitEvent({
      type: 'packet_transfer',
      floor: 'tiktok',
      fromNode: 'mcp_rack',
      toNode: 'analisis',
      fromWorkerId: 'mcp_rack',
      toWorkerId: 'tiktok-analisis',
      color: '#06b6d4',
      label: 'Agen Analisis membuka TikTok untuk riset produk potensial...',
    });

    try {
      const startTs = Date.now();
      let result: { ok: boolean; sourceSummary: string; products: ProductSeed[] } | null = null;

      const trendSrv = state.mcpServers.find((s) => s.id === 'shopee-tiktok-mcp');
      const hasDiscoverTool = trendSrv?.tools.some((t) => t.name === 'discover_real_tiktok_products');

      if (mcpClientManager.isConnected('shopee-tiktok-mcp') && hasDiscoverTool) {
        const mcpRes = await mcpClientManager.callTool<{
          ok?: boolean;
          sourceSummary?: string;
          products?: ProductSeed[];
          error?: string;
          message?: string;
        }>(
          'shopee-tiktok-mcp',
          'discover_real_tiktok_products',
          { niche, limit: Math.max(6, Math.min(25, limit)), skipNotify: true },
          150_000
        );
        this.bumpMcpMetric('shopee-tiktok-mcp', Date.now() - startTs, mcpRes.isError);
        if (mcpRes.isError || !mcpRes.data?.products?.length) {
          this.setAgentStatus('analisis', 'idle', 'Riset TikTok butuh perhatian');
          return {
            ok: false,
            sourceSummary: '',
            products: [],
            errorCode: mcpRes.data?.error || 'research_failed',
            errorMessage: mcpRes.data?.message || mcpRes.rawText || 'Gagal riset produk dari TikTok.',
          };
        }
        result = {
          ok: true,
          sourceSummary: mcpRes.data.sourceSummary || 'TikTok Live',
          products: mcpRes.data.products,
        };
      } else {
        const completedJobs = state.jobs.filter((j) => j.status === 'completed');
        const existingNames = completedJobs.map((j) => j.productName);
        const promotedProductIds = completedJobs
          .map((j) => j.tiktokProductId || '')
          .filter(Boolean);
        if (!state.productSnapshots) state.productSnapshots = {};
        const rotationStep = state.researchCursor ?? 0;

        result = await researchRealTikTokProducts({
          account: acc,
          config: state.config,
          niche,
          existingProductNames: existingNames,
          promotedProductIds,
          lastTopProductIds: state.lastTopProductIds ?? [],
          productSnapshots: state.productSnapshots,
          rotationStep,
          limit: Math.max(6, Math.min(25, limit)),
          onProgress: (pct, label) => {
            this.setAgentStatus('analisis', 'mcp_call', `[${pct}%] ${label}`);
            if (state.isRunningBatch && !state.activeJobId) {
              state.batchProgressPercent = Math.min(10, Math.max(2, Math.round(pct * 0.08)));
              state.batchStatusLabel = label;
              this.broadcastState();
            }
          },
        });
        this.bumpMcpMetric('shopee-tiktok-mcp', Date.now() - startTs);
      }

      if (result && result.products.length > 0) {
        const keptReal = state.productCatalog.filter((p) => p.researchSource !== 'sample');
        const samples = state.productCatalog.filter((p) => p.researchSource === 'sample');
        state.productCatalog = deduplicateProductCatalog(
          [...result.products, ...keptReal, ...samples],
          state.jobs
        ).slice(0, 120);
        state.researchCursor = (state.researchCursor ?? 0) + 1;
        state.lastTopProductIds = result.products
          .slice(0, 6)
          .map((p) => p.tiktokProductId || '')
          .filter(Boolean);
        state.config.lastResearchedAt = new Date().toISOString();
        state.config.lastResearchSummary = `${result.products.length} produk asli dari ${result.sourceSummary}`;
        officeStore.persistNow();
        this.emitEvent({
          type: 'packet_transfer',
          floor: 'tiktok',
          fromNode: 'analisis',
          toNode: 'editor',
          fromWorkerId: 'tiktok-analisis',
          toWorkerId: 'tiktok-editor',
          color: '#10b981',
          label: `Riset TikTok Selesai: ${result.products.length} produk berpotensi laku`,
          detail: result.sourceSummary,
        });
        this.broadcastState();
      }

      this.setAgentStatus('analisis', 'idle', 'Riset TikTok selesai');
      return result ?? { ok: false, sourceSummary: '', products: [] };
    } catch (err) {
      await closeProfileBrowser(profileId).catch(() => {});
      this.setAgentStatus('analisis', 'idle', 'Riset TikTok butuh perhatian');
      const rErr = err instanceof TiktokResearchError ? err : null;
      return {
        ok: false,
        sourceSummary: '',
        products: [],
        errorCode: rErr?.code ?? 'research_failed',
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public attachWebSocketServer(wss: WebSocketServer) {
    this.wss = wss;
    wss.on('connection', (ws) => {
      this.sendToClient(ws, {
        type: 'state_sync',
        state: officeStore.getPublicState(),
      });
    });
  }

  private sendToClient(ws: WebSocket, payload: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  public broadcastState() {
    if (!this.wss) return;
    const msg = JSON.stringify({
      type: 'state_sync',
      state: officeStore.getPublicState(),
    });
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  }

  public emitEvent(event: Omit<OfficeEvent, 'id' | 'timestamp'>) {
    const state = officeStore.getState();
    const fullEvent: OfficeEvent = {
      id: uid('evt'),
      timestamp: new Date().toISOString(),
      ...event,
    };
    state.events.unshift(fullEvent);
    if (state.events.length > 140) {
      state.events = state.events.slice(0, 140);
    }
    officeStore.scheduleSave();

    if (this.wss) {
      const msg = JSON.stringify({ type: 'office_event', event: fullEvent });
      for (const client of this.wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(msg);
        }
      }
    }
    return fullEvent;
  }

  public pushReminder(rem: Omit<OfficeReminder, 'id' | 'timestamp' | 'dismissed'>) {
    const state = officeStore.getState();
    const item: OfficeReminder = {
      id: uid('rem'),
      timestamp: new Date().toISOString(),
      dismissed: false,
      ...rem,
    };
    state.reminders.unshift(item);
    if (state.reminders.length > 24) {
      state.reminders = state.reminders.slice(0, 24);
    }
    officeStore.scheduleSave();
    this.broadcastState();
    return item;
  }

  public dismissReminder(id: string) {
    const state = officeStore.getState();
    const found = state.reminders.find((r) => r.id === id);
    if (found) {
      found.dismissed = true;
      officeStore.scheduleSave();
      this.broadcastState();
    }
  }

  private async delay(baseMs: number) {
    const state = officeStore.getState();
    const speed = state.config.simSpeed || 20;
    const minMs = speed === 60 ? 180 : speed === 20 ? 520 : speed === 5 ? 900 : 1600;
    const ms = Math.max(minMs, Math.round(baseMs / Math.max(1, speed * 0.25)));
    await new Promise((resolve) => setTimeout(resolve, ms));

    while (officeStore.getState().isPaused && !this.stopRequested) {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  private setAgentStatus(
    agentId: AgentId,
    status: OfficeRuntimeState['agents'][AgentId]['status'],
    task: string,
    addedContextTokens = 0
  ) {
    const state = officeStore.getState();
    const agent = state.agents[agentId];
    agent.status = status;
    agent.currentTask = task;
    if (addedContextTokens > 0) {
      agent.currentContextTokens += addedContextTokens;
    }
    this.broadcastState();
  }

  private bumpMcpMetric(serverId: string, latencyMs: number, isError = false) {
    const state = officeStore.getState();
    const srv = state.mcpServers.find((s) => s.id === serverId);
    if (!srv) return;
    srv.callsToday += 1;
    if (isError) srv.errorsToday += 1;
    srv.avgLatencyMs = Math.round(srv.avgLatencyMs * 0.75 + latencyMs * 0.25);
    srv.lastCalledAt = new Date().toISOString();
  }

  private appendJobLog(
    job: VideoJob,
    agent: VideoJobLog['agent'],
    level: VideoJobLog['level'],
    message: string,
    payload?: string
  ) {
    job.logs.push({
      timestamp: new Date().toISOString(),
      agent,
      level,
      message,
      payload,
    });
  }

  public startBatch(count?: number, batchLabel?: string) {
    const state = officeStore.getState();
    const targetCount = count ?? state.config.targetVideosPerDay;
    if (this.loopRunning) {
      state.isPaused = false;
      state.activeBatchRemaining += targetCount;
      state.activeBatchTotal = (state.activeBatchTotal ?? state.activeBatchProcessed ?? 0) + targetCount;
      this.broadcastState();
      return;
    }

    this.stopRequested = false;
    state.isRunningBatch = true;
    state.isPaused = false;
    state.activeBatchRemaining = targetCount;
    state.activeBatchTotal = targetCount;
    state.activeBatchProcessed = 0;
    state.batchProgressPercent = 2;
    state.batchStatusLabel = batchLabel || `Memulai batch ${targetCount} video (${state.config.videoDurationSec || 10}s)...`;
    this.emitEvent({
      type: 'batch_status',
      label: `Memulai batch produksi ${targetCount} video (${state.config.videoDurationSec || 10}s)`,
      detail: `Mode: ${state.config.executionMode === 'live_api' ? 'Live API' : 'Simulasi Arsitektur'} · Speed ${state.config.simSpeed}x`,
    });
    this.broadcastState();
    void this.runLoop();
  }

  public startTopProductsBatch(opts: {
    count: number;
    niche?: string;
    requireYellowBasket?: boolean;
    publishMode?: 'draft' | 'publish';
    durationSec?: number;
    refreshResearch?: boolean;
    fastUploadMode?: boolean;
  }): { started: boolean; alreadyRunning: boolean; predictedProducts: ProductSeed[]; message: string } {
    const state = officeStore.getState();
    const count = Math.max(1, Math.min(20, Math.round(opts.count || 1)));

    if (this.loopRunning || state.isRunningBatch) {
      return {
        started: false,
        alreadyRunning: true,
        predictedProducts: [],
        message: 'Masih ada proses batch yang sedang berjalan. Hentikan atau tunggu selesai dulu.',
      };
    }

    state.config.platformMode = 'tiktok_only';
    state.config.autoResearchTikTok = true;
    if (opts.durationSec && opts.durationSec >= 8 && opts.durationSec <= 15) {
      state.config.videoDurationSec = opts.durationSec;
    } else if (!state.config.videoDurationSec) {
      state.config.videoDurationSec = 10;
    }
    if (typeof opts.requireYellowBasket === 'boolean') {
      state.config.requireYellowBasket = opts.requireYellowBasket;
    }
    if (typeof opts.fastUploadMode === 'boolean') {
      state.config.fastUploadMode = opts.fastUploadMode;
    }
    if (opts.publishMode) {
      state.config.tiktokPublishMode = opts.publishMode;
      state.uploadAccounts.forEach((acc) => {
        if (acc.platform === 'tiktok') {
          acc.publishMode = opts.publishMode;
        }
      });
    }

    const getCompletedProductKeys = () => {
      const ids = new Set<string>();
      const keys = new Set<string>();
      for (const j of state.jobs) {
        if (j.status !== 'completed') continue;
        if (j.tiktokProductId) ids.add(j.tiktokProductId.trim());
        keys.add(canonicalProductKey(j.productName, j.tiktokProductId));
        if (j.tiktokShowcaseTitle) keys.add(canonicalProductKey(j.tiktokShowcaseTitle));
      }
      return { ids, keys };
    };

    const isAlreadyDoneProduct = (p: ProductSeed, done: { ids: Set<string>; keys: Set<string> }) => {
      if ((p.promotionCount ?? 0) > 0) return true;
      if (p.tiktokProductId && done.ids.has(p.tiktokProductId.trim())) return true;
      return done.keys.has(canonicalProductKey(p.productName, p.tiktokProductId));
    };

    const activeNiche = (opts.niche ?? state.config.preferredResearchNiche ?? '').trim();
    const selectRankedTopProducts = (limit: number): ProductSeed[] => {
      const done = getCompletedProductKeys();
      const scoreOf = (p: ProductSeed) => {
        const nicheBonus = activeNiche ? scoreProductNicheMatch(p, activeNiche) * 400 : 0;
        const showcaseBonus = p.tiktokProductId ? (activeNiche ? 250 : 1000) : 0;
        const realBonus = p.researchSource && p.researchSource !== 'sample' ? 300 : 0;
        const unusedBonus = !isAlreadyDoneProduct(p, done) ? 250 : 0;
        const greenBonus = p.weeklyTrendStatus === 'green_rising' ? 60 : p.isSaturated ? -35 : 0;
        return nicheBonus + showcaseBonus + realBonus + unusedBonus + greenBonus + (p.weeklyGrowthScore ?? p.trendScore);
      };
      const requireShowcase =
        (opts.requireYellowBasket ?? state.config.requireYellowBasket !== false) &&
        state.config.tiktokUploadEngine !== 'simulation';
      const baseCandidates = state.productCatalog.filter((p) =>
        requireShowcase ? Boolean(p.tiktokProductId) && p.researchSource !== 'sample' : true
      );
      const nicheMatched = activeNiche ? baseCandidates.filter((p) => matchesProductNiche(p, activeNiche)) : baseCandidates;
      const candidates = nicheMatched.length > 0 ? nicheMatched : baseCandidates;
      return [...candidates].sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, limit);
    };

    const doneBefore = getCompletedProductKeys();
    const unusedShowcaseCount = state.productCatalog.filter(
      (p) =>
        p.researchSource &&
        p.researchSource !== 'sample' &&
        Boolean(p.tiktokProductId) &&
        !isAlreadyDoneProduct(p, doneBefore) &&
        (!activeNiche || matchesProductNiche(p, activeNiche))
    ).length;
    const isRealMode =
      state.config.videoEngine !== 'simulation' || state.config.tiktokUploadEngine !== 'simulation';
    const needsResearchFirst = isRealMode && (opts.refreshResearch || unusedShowcaseCount < count);

    this.stopRequested = false;
    this.priorityProductQueue = [];
    state.isRunningBatch = true;
    state.isPaused = false;
    state.activeBatchRemaining = count;
    state.activeBatchTotal = count;
    state.activeBatchProcessed = 0;
    state.batchProgressPercent = 2;
    state.batchStatusLabel = needsResearchFirst
      ? `Mengambil ${count} produk teratas Etalase TikTok...`
      : `Menyiapkan ${count} produk teratas (${state.config.videoDurationSec}s + keranjang)...`;

    const initialPreview = selectRankedTopProducts(count);
    if (!needsResearchFirst) {
      this.priorityProductQueue = initialPreview.map((p) => p.id);
    }

    officeStore.persistNow();
    this.emitEvent({
      type: 'batch_status',
      label: `Agen memulai ${count} produk teratas (${state.config.videoDurationSec}s + Keranjang Kuning)`,
      detail: opts.niche ? `Niche: ${opts.niche}` : 'Etalase & tren tertinggi',
    });
    this.broadcastState();

    void (async () => {
      if (needsResearchFirst) {
        const rRes = await this.runRealTikTokResearch(opts.niche, Math.max(12, count + 6));
        if (this.stopRequested) {
          state.isRunningBatch = false;
          state.activeBatchRemaining = 0;
          officeStore.persistNow();
          this.broadcastState();
          return;
        }
        const rankedAfter = selectRankedTopProducts(count);
        if (rankedAfter.length === 0) {
          this.pushReminder({
            severity: 'action',
            floor: 'tiktok',
            speakerId: 'reminder-floor1',
            speakerName: 'Asisten Lantai 1 (TikTok)',
            title: 'Produk Etalase Siap Keranjang Kosong',
            message:
              rRes.errorMessage ||
              'Tidak ditemukan produk aktif di Etalase TikTok akun ini. Tambahkan produk ke Etalase TikTok dulu.',
          });
          this.stopBatch();
          return;
        }
        this.priorityProductQueue = rankedAfter.map((p) => p.id);
        state.activeBatchRemaining = Math.min(count, rankedAfter.length);
        state.activeBatchTotal = state.activeBatchRemaining;
        state.batchProgressPercent = 5;
        state.batchStatusLabel = `${rankedAfter.length} produk teratas siap diproses (0/${state.activeBatchTotal})`;
        officeStore.persistNow();
        this.broadcastState();
      }
      await this.runLoop();
    })();

    return {
      started: true,
      alreadyRunning: false,
      predictedProducts: initialPreview,
      message: needsResearchFirst
        ? `Sedang memindai & memproses ${count} produk teratas Etalase TikTok (${state.config.videoDurationSec}s + Keranjang Kuning).`
        : `Memulai ${initialPreview.length || count} produk teratas (${state.config.videoDurationSec}s + Keranjang Kuning).`,
    };
  }

  public pauseBatch() {
    const state = officeStore.getState();
    state.isPaused = true;
    this.emitEvent({
      type: 'batch_status',
      label: 'Produksi di-pause sementara oleh Admin',
    });
    this.broadcastState();
  }

  public resumeBatch() {
    const state = officeStore.getState();
    state.isPaused = false;
    this.emitEvent({
      type: 'batch_status',
      label: 'Produksi dilanjutkan',
    });
    this.broadcastState();
  }

  public stopBatch() {
    const state = officeStore.getState();
    this.stopRequested = true;
    this.priorityProductQueue = [];
    state.isPaused = false;
    state.isRunningBatch = false;
    state.activeBatchRemaining = 0;
    state.activeJobId = null;
    state.batchStatusLabel = 'Batch dihentikan oleh pengguna';
    (Object.keys(state.agents) as AgentId[]).forEach((id) => {
      state.agents[id].status = 'idle';
    });
    this.emitEvent({
      type: 'batch_status',
      label: 'Batch dihentikan oleh Admin',
    });
    officeStore.scheduleSave();
    this.broadcastState();
  }

  public resetDailyCounters() {
    const state = officeStore.getState();
    this.stopRequested = true;
    this.priorityProductQueue = [];
    state.isRunningBatch = false;
    state.isPaused = false;
    state.activeBatchRemaining = 0;
    state.activeBatchTotal = 0;
    state.activeBatchProcessed = 0;
    state.batchProgressPercent = 0;
    state.batchStatusLabel = '';
    state.activeJobId = null;
    state.metrics = createInitialMetrics();
    state.jobs = [];
    (Object.keys(state.agents) as AgentId[]).forEach((id) => {
      state.agents[id].status = 'idle';
      state.agents[id].currentContextTokens = 0;
      state.agents[id].tokensUsedToday = 0;
      state.agents[id].cyclesCompletedToday = 0;
      state.agents[id].revisionLoopsToday = 0;
    });
    state.flowAccounts.forEach((acc) => {
      acc.usedToday = 0;
      acc.status = 'active';
      acc.lastError = null;
      acc.rotationsToday = 0;
    });
    state.uploadAccounts.forEach((acc) => {
      acc.uploadedToday = 0;
      acc.status = 'ready';
      acc.nextAllowedAt = null;
    });
    state.mcpServers.forEach((srv) => {
      srv.callsToday = 0;
      srv.errorsToday = 0;
    });
    this.emitEvent({
      type: 'state_sync',
      label: 'Reset kuota harian & antrean selesai',
      detail: 'Seluruh kredit pool, token counter, dan antrean video dikembalikan ke 0.',
    });
    officeStore.persistNow();
    this.broadcastState();
  }

  public triggerManualFlowRotation(reason = 'Manual Admin Rotation') {
    const state = officeStore.getState();
    const current = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
    if (current) {
      current.status = 'cooldown';
      current.lastError = reason;
      current.rotationsToday += 1;
    }
    const next = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
    state.metrics.flowAccountRotations += 1;
    this.emitEvent({
      type: 'account_rotate',
      fromNode: 'flow_pool',
      toNode: 'editor',
      color: '#f59e0b',
      label: `Rotasi Google Flow: ${current?.label ?? 'N/A'} -> ${next?.label ?? 'Pool Exhausted!'}`,
      detail: reason,
    });
    officeStore.scheduleSave();
    this.broadcastState();
    return next ?? null;
  }

  private async runLoop() {
    if (this.loopRunning) return;
    this.loopRunning = true;
    let batchIndex = 0;

    try {
      while (!this.stopRequested) {
        const state = officeStore.getState();
        if (state.activeBatchRemaining <= 0) break;

        state.activeBatchRemaining -= 1;
        await this.executeSingleVideoCycle(batchIndex === 0);
        state.activeBatchProcessed = (state.activeBatchProcessed ?? 0) + 1;
        batchIndex += 1;

        if (this.stopRequested) break;
        await this.delay(1400);
      }
    } finally {
      const state = officeStore.getState();
      this.loopRunning = false;
      state.isRunningBatch = false;
      state.activeJobId = null;
      const total = Math.max(1, state.activeBatchTotal ?? 0);
      const processed = state.activeBatchProcessed ?? 0;
      const latestJob = state.jobs[0];
      if (!this.stopRequested && latestJob?.status !== 'failed' && processed >= total && total > 0) {
        state.batchProgressPercent = 100;
        state.batchStatusLabel = `Batch ${processed}/${total} video selesai 100%`;
      }
      (Object.keys(state.agents) as AgentId[]).forEach((id) => {
        state.agents[id].status = 'idle';
      });
      officeStore.persistNow();
      this.broadcastState();
    }
  }

  private pickProduct(cycleNum: number): ProductSeed {
    const state = officeStore.getState();
    while (this.priorityProductQueue.length > 0) {
      const nextId = this.priorityProductQueue.shift()!;
      const match = state.productCatalog.find((p) => p.id === nextId);
      if (match) return match;
    }

    const doneIds = new Set(
      state.jobs.filter((j) => j.status === 'completed' && j.tiktokProductId).map((j) => j.tiktokProductId!.trim())
    );
    const doneKeys = new Set(
      state.jobs.filter((j) => j.status === 'completed').map((j) => canonicalProductKey(j.productName, j.tiktokProductId))
    );
    const isDone = (p: ProductSeed) =>
      (p.promotionCount ?? 0) > 0 ||
      (p.tiktokProductId ? doneIds.has(p.tiktokProductId.trim()) : false) ||
      doneKeys.has(canonicalProductKey(p.productName, p.tiktokProductId));

    const activeNiche = (state.config.preferredResearchNiche || '').trim();
    const realItems = state.productCatalog.filter((p) => p.researchSource && p.researchSource !== 'sample');
    const nicheReal = activeNiche ? realItems.filter((p) => matchesProductNiche(p, activeNiche)) : realItems;
    const realPool = nicheReal.length > 0 ? nicheReal : realItems;
    const unusedReal = realPool.filter((p) => !isDone(p));
    const rankWeight = (p: ProductSeed) =>
      (activeNiche ? scoreProductNicheMatch(p, activeNiche) * 400 : 0) +
      (p.tiktokProductId ? (activeNiche ? 250 : 1000) : 0) +
      (p.weeklyTrendStatus === 'green_rising' ? 80 : p.isSaturated ? -40 : 0) +
      (p.weeklyGrowthScore ?? p.trendScore);

    if (unusedReal.length > 0) {
      return unusedReal.sort((a, b) => rankWeight(b) - rankWeight(a))[0];
    }
    if (realPool.length > 0) {
      return realPool.sort((a, b) => (a.promotionCount ?? 0) - (b.promotionCount ?? 0))[(cycleNum - 1) % realPool.length];
    }

    const pool =
      state.config.platformMode === 'tiktok_only'
        ? state.productCatalog.filter((p) => p.sourcePlatform === 'tiktok')
        : state.config.platformMode === 'shopee_only'
        ? state.productCatalog.filter((p) => p.sourcePlatform === 'shopee')
        : state.productCatalog;

    const catalog = pool.length > 0 ? pool : state.productCatalog;
    return catalog[(cycleNum - 1) % catalog.length];
  }

  private pickTargetPlatform(state: OfficeRuntimeState, cycleNum: number): FloorId {
    if (state.config.platformMode === 'shopee_only') return 'shopee';
    if (state.config.tiktokUploadEngine !== 'simulation') return 'tiktok';
    if (state.config.platformMode === 'both') return cycleNum % 2 === 0 ? 'shopee' : 'tiktok';
    return 'tiktok';
  }

  private async waitInterruptibleSeconds(
    seconds: number,
    onTick?: (remainingSec: number) => void
  ): Promise<boolean> {
    const endAt = Date.now() + Math.max(0, seconds) * 1000;
    while (Date.now() < endAt) {
      if (this.stopRequested) return false;
      const rem = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      if (onTick) onTick(rem);
      await new Promise((r) => setTimeout(r, 1000));
      while (officeStore.getState().isPaused && !this.stopRequested) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    return !this.stopRequested;
  }

  private failJobAndPauseBatch(
    job: VideoJob,
    agent: AgentId,
    floor: FloorId,
    errorMessage: string,
    reminderTitle: string
  ) {
    const state = officeStore.getState();
    job.status = 'failed';
    job.currentAgent = null;
    job.errorMessage = errorMessage;
    job.progressStageLabel = `Gagal (${job.progressPercent ?? 0}%): ${reminderTitle}`;
    state.batchStatusLabel = `Terhenti di #${job.cycleNumber} (${job.progressPercent ?? 0}%): ${reminderTitle}`;
    state.metrics.videosFailed += 1;
    state.activeBatchRemaining = 0;
    state.isRunningBatch = false;
    this.setAgentStatus(agent, 'error', reminderTitle);
    this.appendJobLog(job, agent, 'error', errorMessage);
    this.emitEvent({
      type: 'flow_retry',
      floor,
      fromNode: agent,
      toNode: 'manajer',
      color: '#ef4444',
      label: reminderTitle,
      detail: errorMessage,
      jobId: job.id,
    });
    this.pushReminder({
      severity: 'action',
      floor,
      speakerId: floor === 'tiktok' ? 'reminder-floor1' : 'reminder-floor2',
      speakerName: floor === 'tiktok' ? 'Pengingat Lantai 1 (TikTok)' : 'Pengingat Lantai 2 (Shopee)',
      title: reminderTitle,
      message: errorMessage,
    });
    officeStore.persistNow();
    this.broadcastState();
  }

  private resolveTelegramAccount(
    state: OfficeRuntimeState,
    uploadAcc?: OfficeRuntimeState['uploadAccounts'][number],
    explicitAccountId?: string | null
  ): TelegramAccount | undefined {
    const accounts = state.telegramAccounts ?? [];
    const wantedId =
      explicitAccountId?.trim() ||
      state.config.selectedTelegramAccountId?.trim() ||
      uploadAcc?.telegramAccountId?.trim();
    if (wantedId) {
      const match = accounts.find((a) => a.id === wantedId);
      if (match) return match;
    }
    return accounts.find((a) => a.enabled && a.status === 'ready') ?? accounts.find((a) => a.enabled) ?? accounts[0];
  }

  private resolveTelegramDestination(
    state: OfficeRuntimeState,
    uploadAcc: OfficeRuntimeState['uploadAccounts'][number] | undefined,
    explicitGroupId?: string | null,
    explicitAccountId?: string | null
  ): {
    account?: TelegramAccount;
    authMode: 'telegram_web' | 'bot_token';
    chatId: string;
    targetQuery: string;
    topicId?: string;
    label: string;
  } {
    const account = this.resolveTelegramAccount(state, uploadAcc, explicitAccountId);
    const authMode = account?.authMode || (state.config.telegramBotToken?.trim() ? 'bot_token' : 'telegram_web');
    const groups = state.telegramGroups ?? [];
    const wantedGroupId = explicitGroupId || state.config.selectedTelegramGroupId || uploadAcc?.telegramGroupId;
    if (wantedGroupId) {
      const grp = groups.find((g) => g.id === wantedGroupId);
      if (grp && (grp.chatId?.trim() || grp.targetQuery?.trim())) {
        const cid = grp.chatId?.trim() || grp.targetQuery?.trim() || '';
        const tq = grp.targetQuery?.trim() || grp.label || cid;
        return {
          account,
          authMode,
          chatId: cid,
          targetQuery: tq,
          topicId: grp.topicId?.trim() || undefined,
          label: grp.label,
        };
      }
    }
    if (uploadAcc?.telegramChatId?.trim()) {
      const cid = uploadAcc.telegramChatId.trim();
      return {
        account,
        authMode,
        chatId: cid,
        targetQuery: uploadAcc.telegramGroupLabel?.trim() || cid,
        topicId: uploadAcc.telegramTopicId?.trim() || undefined,
        label: uploadAcc.telegramGroupLabel?.trim() || uploadAcc.handle,
      };
    }
    if (account?.defaultTarget?.trim()) {
      const defTarget = account.defaultTarget.trim();
      return {
        account,
        authMode,
        chatId: defTarget,
        targetQuery: defTarget,
        topicId: account.defaultTopicId?.trim() || undefined,
        label: defTarget,
      };
    }
    if (authMode === 'telegram_web') {
      return {
        account,
        authMode,
        chatId: 'Saved Messages',
        targetQuery: 'Saved Messages',
        label: 'Saved Messages',
      };
    }
    return { account, authMode, chatId: '', targetQuery: '', label: '' };
  }

  private findOrRotateFlowAccount(
    job: VideoJob,
    skipRandomSim = false
  ): { account: GoogleFlowAccount | null; rotated: boolean } {
    const state = officeStore.getState();
    let rotated = false;

    for (const acc of state.flowAccounts) {
      if (acc.status === 'disabled') continue;
      if (acc.usedToday >= acc.dailyLimit && acc.status === 'active') {
        acc.status = 'insufficient_credits';
        acc.lastError = 'insufficient_credits';
        acc.rotationsToday += 1;
        state.metrics.flowAccountRotations += 1;
        rotated = true;
        this.emitEvent({
          type: 'account_rotate',
          fromNode: 'flow_pool',
          toNode: 'editor',
          color: '#f59e0b',
          label: `${acc.label} insufficient_credits -> Rotasi akun`,
          jobId: job.id,
        });
      }
    }

    const preferredId =
      job.targetFlowAccountId ||
      (state.config.selectedFlowAccountId && state.config.selectedFlowAccountId !== 'auto'
        ? state.config.selectedFlowAccountId
        : undefined);
    if (preferredId) {
      const preferred = state.flowAccounts.find(
        (a) => a.id === preferredId && a.status === 'active' && a.usedToday < a.dailyLimit
      );
      if (preferred) {
        return { account: preferred, rotated };
      }
    }

    // Occasional simulated rate_limit_exceeded only during simulation mode
    const activePool = state.flowAccounts.filter((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
    if (!skipRandomSim && activePool.length > 1 && Math.random() < 0.14) {
      const throttled = activePool[0];
      throttled.status = 'rate_limited';
      throttled.lastError = 'rate_limit_exceeded';
      throttled.rotationsToday += 1;
      state.metrics.flowAccountRotations += 1;
      rotated = true;
      this.bumpMcpMetric('google-flow-mcp', 480, true);
      this.appendJobLog(
        job,
        'mcp',
        'warn',
        `MCP google-flow-mcp mendeteksi rate_limit_exceeded pada ${throttled.label}, auto-rotate ke akun berikutnya.`
      );
      this.emitEvent({
        type: 'account_rotate',
        fromNode: 'flow_pool',
        toNode: 'editor',
        color: '#ef4444',
        label: `rate_limit_exceeded (${throttled.label}) -> Auto-Rotate`,
        jobId: job.id,
      });
      const fallback = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
      return { account: fallback ?? null, rotated: true };
    }

    const chosen = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit) ?? null;
    if (!chosen) {
      // Check if any rate_limited account can recover cooldown
      const rateLimited = state.flowAccounts.find((a) => a.status === 'rate_limited' && a.usedToday < a.dailyLimit);
      if (rateLimited) {
        rateLimited.status = 'active';
        rateLimited.lastError = 'Recovered from cooldown';
        return { account: rateLimited, rotated: true };
      }
    }
    return { account: chosen, rotated };
  }

  private generateMock12Panels(product: ProductSeed): StoryboardPanel[] {
    const p1 = product.sellingPoints[0] ?? 'Praktis dipakai harian';
    const p2 = product.sellingPoints[1] ?? 'Desain ringkas & awet';
    const p3 = product.sellingPoints[2] ?? 'Harga promo affiliate';
    const ranges = [
      '0.0s-0.8s',
      '0.8s-1.6s',
      '1.6s-2.5s',
      '2.5s-3.3s',
      '3.3s-4.2s',
      '4.2s-5.0s',
      '5.0s-5.8s',
      '5.8s-6.7s',
      '6.7s-7.5s',
      '7.5s-8.3s',
      '8.3s-9.2s',
      '9.2s-10.0s',
    ];
    const template: Array<[string, string, string, string]> = [
      ['Close-up masalah harian sebelum pakai produk, pencahayaan dramatis', 'Whip-zoom in', 'Masih ribet tiap hari gini?', 'MASIH RIBET GINI?'],
      ['Ekspresi frustrasi ringan dengan alat lama yang berantakan', 'Handheld tight', 'Boros waktu dan tenaga!', 'BOROS WAKTU!'],
      [`Hero reveal ${product.productName} di meja studio bersih berlatar neon lembut`, 'Orbital pan 45°', `Kenalin ${product.productName.split(' ')[0]} viral!`, 'SOLUSI VIRALNYA'],
      [`Demo makro fitur 1: ${p1}, tangan memegang bagian bawah dengan 5 jari natural`, 'Macro dolly stable', p1, p1.toUpperCase()],
      [`Demo real-time fitur 2: ${p2}, detail produk tajam tanpa blur`, 'Slider lateral', p2, p2.toUpperCase()],
      ['Split screen Before vs After hasil penggunaan nyata yang rapi', 'Static locked', 'Bedanya langsung kelihatan!', 'LIHAT BEDANYA'],
      ['Lifestyle shot dipakai santai di kamar/kantor modern estetik', 'Smooth push-in', 'Enak banget dipakai harian', 'NYAMAN HARIAN'],
      [`Close-up material & finishing premium ${product.productName}`, 'Macro 60mm', `Plus ${p3.toLowerCase()}`, 'DETAIL PREMIUM'],
      ['Visual perbandingan hemat biaya dengan badge harga promo', 'Quick cut', `Cuma Rp${Math.round(product.priceIdr / 1000)} ribuan aja`, `CUMA ${Math.round(product.priceIdr / 1000)}RB!`],
      ['Animasi keranjang kuning / Shopee tag berdenyut di sudut frame', 'Zoom pulse', 'Stok promo lagi rebutan!', 'STOK TERBATAS'],
      [`Produk ${product.productName} berdiri tegak hero shot 45 derajat pencahayaan rim`, 'Slow orbit', 'Mumpung diskon masih aktif', 'DISKON AKTIF'],
      ['Endcard senyum kreator menunjuk ikon keranjang kiri bawah', 'Static clean', 'Cek keranjang sekarang ya!', 'KLIK KERANJANG!'],
    ];

    return template.map(([visualPrompt, camera, dialogue, subtitleLine], idx) => ({
      panel: idx + 1,
      timeRange: ranges[idx],
      visualPrompt,
      camera,
      dialogue,
      subtitleLine,
    }));
  }

  public async executeSingleVideoCycle(isFirstInBatch = true) {
    const state = officeStore.getState();
    const cycleNumber = state.metrics.videosCompleted + state.metrics.videosFailed + 1;
    const isTelegramDelivery = state.config.deliveryMode !== 'tiktok_auto';
    const useRealVideo = state.config.videoEngine !== 'simulation';
    const useRealUpload = !isTelegramDelivery && state.config.tiktokUploadEngine !== 'simulation';
    const useLiveLlm = state.config.executionMode === 'live_api' || useRealVideo || useRealUpload;

    const tiktokCandidates = state.uploadAccounts.filter((a) => a.enabled && a.platform === 'tiktok');
    const selectedUploadAcc =
      tiktokCandidates.find((a) => a.id === state.config.selectedUploadAccountId) ??
      tiktokCandidates[0] ??
      state.uploadAccounts.find((a) => a.platform === 'tiktok') ??
      state.uploadAccounts[0];
    const resolvedTgPre = this.resolveTelegramDestination(state, selectedUploadAcc);

    if (useRealVideo && isTelegramDelivery) {
      const tgAcc = resolvedTgPre.account;
      let tgReady = true;
      let tgMissingMsg = '';

      if (resolvedTgPre.authMode === 'bot_token') {
        const hasToken = Boolean(tgAcc?.botToken?.trim() || state.config.telegramBotToken?.trim());
        if (!hasToken) {
          tgReady = false;
          tgMissingMsg = `Akun Telegram "${tgAcc?.label || 'Bot'}" belum diisi Bot Token (@BotFather).`;
        } else if (!resolvedTgPre.chatId) {
          tgReady = false;
          tgMissingMsg = `Atur Chat ID Grup Telegram untuk akun ${selectedUploadAcc?.handle || 'TikTok'} terlebih dahulu supaya video & caption tidak terhenti setelah render.`;
        }
      } else {
        const tgProfId = tgAcc ? resolveTelegramProfileId(tgAcc) : 'tg-acc-1';
        const tgProf = getBrowserProfileStatus(tgProfId);
        if (!tgProf.telegramLoggedIn) {
          tgReady = false;
          tgMissingMsg = `Akun Telegram Chrome "${tgAcc?.label || tgProfId}" belum login/scan QR. Klik "Login Chrome Tele" di panel Akun Telegram terlebih dahulu.`;
        }
      }

      if (!tgReady) {
        this.pushReminder({
          severity: 'action',
          floor: 'tiktok',
          speakerId: 'reminder-floor1',
          speakerName: 'Asisten Lantai 1 (TikTok)',
          title: 'Akun / Grup Telegram Belum Siap',
          message: tgMissingMsg,
        });
        this.stopRequested = true;
        state.activeBatchRemaining = 0;
        state.isRunningBatch = false;
        officeStore.persistNow();
        this.broadcastState();
        return;
      }
    }

    // Auto-Research Real TikTok Showcase Winning Products before starting when no manual product was queued
    const hasManualQueued = this.priorityProductQueue.length > 0;
    const doneIds = new Set(
      state.jobs.filter((j) => j.status === 'completed' && j.tiktokProductId).map((j) => j.tiktokProductId!.trim())
    );
    const doneKeys = new Set(
      state.jobs.filter((j) => j.status === 'completed').map((j) => canonicalProductKey(j.productName, j.tiktokProductId))
    );
    const activeNiche = (state.config.preferredResearchNiche || '').trim();
    const hasUnusedRealProduct = state.productCatalog.some(
      (p) =>
        p.researchSource &&
        p.researchSource !== 'sample' &&
        (!useRealUpload || Boolean(p.tiktokProductId)) &&
        (p.promotionCount ?? 0) === 0 &&
        !(p.tiktokProductId && doneIds.has(p.tiktokProductId.trim())) &&
        !doneKeys.has(canonicalProductKey(p.productName, p.tiktokProductId)) &&
        (!activeNiche || matchesProductNiche(p, activeNiche))
    );

    if (
      !hasManualQueued &&
      !hasUnusedRealProduct &&
      state.config.autoResearchTikTok !== false &&
      (useRealVideo || useRealUpload)
    ) {
      const researchRes = await this.runRealTikTokResearch(activeNiche || undefined);
      if (!researchRes.ok) {
        this.pushReminder({
          severity: 'action',
          floor: 'tiktok',
          speakerId: 'reminder-floor1',
          speakerName: 'Asisten Lantai 1 (TikTok)',
          title:
            researchRes.errorCode === 'needs_human_auth' || researchRes.errorCode === 'captcha_detected'
              ? 'TikTok Perlu Login / Verifikasi'
              : 'Riset TikTok Belum Mendapat Produk',
          message:
            researchRes.errorMessage ||
            'Silakan login TikTok di Chrome terlebih dahulu atau tempel link produk TikTok langsung.',
        });
        this.stopRequested = true;
        state.activeBatchRemaining = 0;
        state.isRunningBatch = false;
        this.emitEvent({
          type: 'flow_retry',
          floor: 'tiktok',
          fromNode: 'analisis',
          toNode: 'manajer',
          color: '#f59e0b',
          label: researchRes.errorMessage || 'Riset produk real TikTok belum menemukan hasil.',
        });
        officeStore.persistNow();
        this.broadcastState();
        return;
      }
    }

    const product = this.pickProduct(cycleNumber);
    const targetPlatform = this.pickTargetPlatform(state, cycleNumber);

    // If manual/marketplace product lacks a locked Showcase ID, match synced Showcase ONLY by exact URL ID or strict brand+name overlap
    let matchedShowcaseId = product.tiktokProductId;
    let matchedShowcaseTitle = product.tiktokShowcaseTitle;
    if (!matchedShowcaseId && product.productName) {
      const stopWords = new Set([
        'set',
        'paket',
        'promo',
        'exclusive',
        'original',
        'murah',
        'terlaris',
        'viral',
        'mini',
        'pro',
        'plus',
        'max',
        'bundle',
        'combo',
        'free',
        'gratis',
        'resmi',
        'official',
        'new',
        'super',
        'premium',
        'serbaguna',
        'multifungsi',
        '2in1',
        '3in1',
        '4in1',
        '5in1',
        '10pcs',
        'pcs',
        'isi',
        'alat',
        'bahan',
        'untuk',
        'dengan',
      ]);
      const words = product.productName
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stopWords.has(w));
      const urlIds = extractProductIdsFromUrl(product.productUrl);
      const match = state.productCatalog.find((cand) => {
        if (!cand.tiktokProductId) return false;
        if (urlIds.includes(cand.tiktokProductId)) return true;
        if (words.length < 2) return false;
        const hay = `${cand.productName} ${cand.tiktokShowcaseTitle || ''}`.toLowerCase();
        const leadWord = words[0];
        if (!hay.includes(leadWord)) return false;
        const hits = words.filter((w) => hay.includes(w)).length;
        return hits >= Math.max(3, Math.ceil(words.length * 0.65));
      });
      if (match) {
        matchedShowcaseId = match.tiktokProductId;
        matchedShowcaseTitle = match.tiktokShowcaseTitle;
      }
    }

    const initialDimCm = normalizeDimensionsCm(
      product.dimensionsCm ||
        extractDimensionsCm(
          `${product.productName} ${matchedShowcaseTitle ?? ''} ${product.sellingPoints?.join(' ') ?? ''}`
        )
    );
    const initialSkill = detectSkillForProduct(
      { ...product, tiktokShowcaseTitle: matchedShowcaseTitle, dimensionsCm: initialDimCm },
      state.config.preferredSkillType ?? 'auto'
    );
    if (initialDimCm && !product.dimensionsCm) {
      product.dimensionsCm = initialDimCm;
    }
    if (initialSkill === 'prompt-affliate-furniture' && product.skillType !== 'furniture') {
      product.skillType = 'furniture';
    }

    const activeModelPath = product.modelImagePath || state.config.defaultModelImagePath || '';
    const activeModelUrl = product.modelImageUrl || state.config.defaultModelImageUrl || '';
    const job: VideoJob = {
      id: uid('vid'),
      cycleNumber,
      batchIndex: (state.activeBatchProcessed ?? 0) + 1,
      batchTotal: Math.max(1, state.activeBatchTotal ?? 1),
      productName: product.productName,
      category: product.category,
      sourcePlatform: product.sourcePlatform,
      targetPlatform,
      priceIdr: product.priceIdr,
      commissionPercent: product.commissionPercent,
      trendScore: product.trendScore,
      skillUsed: initialSkill,
      dimensionsCm: initialDimCm,
      productUrl: product.productUrl,
      tiktokProductId: matchedShowcaseId,
      tiktokShowcaseTitle: matchedShowcaseTitle,
      tiktokShopName: product.tiktokShopName,
      tiktokProductQuery: product.tiktokProductQuery || product.productName,
      productImagePath: product.productImagePath,
      productImageUrl: product.productImageUrl,
      modelImagePath: activeModelPath || undefined,
      modelImageUrl: activeModelUrl || undefined,
      yellowBasketStatus: undefined,
      requireYellowBasket: state.config.requireYellowBasket !== false,
      progressPercent: 5,
      progressStageLabel: `Memulai analisis produk (${product.productName})...`,
      status: 'analyzing',
      currentAgent: 'analisis',
      generationAttempts: 0,
      revisionLoops: 0,
      flowAccountUsed: null,
      uploadAccountUsed: null,
      targetFlowAccountId: state.config.selectedFlowAccountId || 'flow-01',
      targetUploadAccountId: selectedUploadAcc?.id || null,
      telegramAccountId: resolvedTgPre.account?.id || null,
      telegramAccountUsed: resolvedTgPre.account?.label || null,
      telegramDeliveryEngine: resolvedTgPre.authMode,
      telegramChatId: resolvedTgPre.chatId || null,
      telegramTopicId: resolvedTgPre.topicId || null,
      telegramGroupLabel: resolvedTgPre.label || null,
      telegramMessageId: null,
      uploadDelaySec: 0,
      durationSec: state.config.videoDurationSec,
      videoUrl: null,
      videoFilePath: null,
      videoProviderUsed: null,
      uploadPublishId: null,
      uploadRemoteStatus: null,
      tokens: { analisis: 0, editor: 0, upload: 0, manajer: 0, total: 0 },
      costUsd: 0,
      storyboard: [],
      caption: '',
      hashtags: [],
      errorMessage: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
      logs: [],
    };

    state.jobs.unshift(job);
    if (state.jobs.length > 60) state.jobs = state.jobs.slice(0, 60);
    state.activeJobId = job.id;
    state.activeFloor = job.targetPlatform;
    this.broadcastState();

    const wId = (role: AgentId): WorkerNodeId =>
      `${job.targetPlatform}-${role}` as WorkerNodeId;
    const floorLabel = job.targetPlatform === 'tiktok' ? 'Lt.1 TikTok' : 'Lt.2 Shopee';

    // =========================================================================
    // STAGE 1: AGEN ANALISIS (TikTok Product Analysis via MCP) ~3,000 - 5,000 tokens
    // =========================================================================
    this.updateJobProgress(job.id, 8, `[${floorLabel}] Analisis TikTok & Etalase: ${product.productName}`);
    this.setAgentStatus('analisis', 'mcp_call', `[${floorLabel}] Analisis TikTok: ${product.productName}`, 1200);
    this.emitEvent({
      type: 'packet_transfer',
      floor: job.targetPlatform,
      fromNode: 'mcp_rack',
      toNode: 'analisis',
      fromWorkerId: 'mcp_rack',
      toWorkerId: wId('analisis'),
      color: '#0d9488',
      label: `[${floorLabel}] MCP Analisis TikTok -> ${product.productName}`,
      jobId: job.id,
    });

    const analStart = Date.now();
    const trendSrv = state.mcpServers.find((s) => s.id === 'shopee-tiktok-mcp');
    const hasAnalyzeTool = trendSrv?.tools.some((t) => t.name === 'analyze_tiktok_product');
    if (mcpClientManager.isConnected('shopee-tiktok-mcp') && hasAnalyzeTool) {
      try {
        const analRes = await mcpClientManager.callTool<{
          ok?: boolean;
          analyzedSource?: string;
          productName?: string;
          category?: string;
          priceIdr?: number;
          dimensionsCm?: string;
          sellingPoints?: string[];
          recommendedSkill?: VideoJob['skillUsed'];
          tiktokProductQuery?: string;
          downloadedProductImagePath?: string;
          downloadedProductImageUrl?: string;
          hookAngle?: string;
        }>('shopee-tiktok-mcp', 'analyze_tiktok_product', {
          productId: product.id,
          productName: product.productName,
          tiktokShowcaseTitle: matchedShowcaseTitle,
          category: product.category,
          productUrl: product.productUrl,
          dimensionsCm: job.dimensionsCm,
          priceIdr: product.priceIdr,
          sellingPoints: product.sellingPoints,
          skillType: product.skillType ?? state.config.preferredSkillType ?? 'auto',
          hasProductImage: Boolean(product.productImagePath),
        });
        this.bumpMcpMetric('shopee-tiktok-mcp', Date.now() - analStart);
        if (!analRes.isError && analRes.data?.ok) {
          if (analRes.data.productName) job.productName = analRes.data.productName;
          if (analRes.data.category) job.category = analRes.data.category;
          if (analRes.data.priceIdr) job.priceIdr = analRes.data.priceIdr;
          if (analRes.data.dimensionsCm) {
            const normDim = normalizeDimensionsCm(analRes.data.dimensionsCm);
            if (normDim) {
              job.dimensionsCm = normDim;
              product.dimensionsCm = normDim;
            }
          }
          if (analRes.data.recommendedSkill) {
            job.skillUsed = analRes.data.recommendedSkill;
            if (analRes.data.recommendedSkill === 'prompt-affliate-furniture') {
              product.skillType = 'furniture';
            }
          }
          if (analRes.data.tiktokProductQuery && !product.tiktokProductQuery) {
            job.tiktokProductQuery = analRes.data.tiktokProductQuery;
          }
          if (!job.productImagePath && analRes.data.downloadedProductImagePath) {
            job.productImagePath = analRes.data.downloadedProductImagePath;
            job.productImageUrl = analRes.data.downloadedProductImageUrl;
          }
          this.appendJobLog(
            job,
            'analisis',
            'info',
            `MCP Analisis TikTok (${analRes.data.analyzedSource}) memilih skill "${job.skillUsed}" (${analRes.data.hookAngle || 'siap'}).`
          );
        }
      } catch {
        this.bumpMcpMetric('shopee-tiktok-mcp', Date.now() - analStart, true);
      }
    } else {
      this.bumpMcpMetric('shopee-tiktok-mcp', randInt(190, 320));
    }

    await this.delay(1400);
    if (this.stopRequested) return;
    this.updateJobProgress(job.id, 18, 'Menyusun brief produk & skill terpilih...');

    let analisisTokens = randInt(state.agents.analisis.tokenRangeMin, state.agents.analisis.tokenRangeMax);
    if (useLiveLlm) {
      const cleanVideoPts = sanitizeProductSellingPointsForVideo(product.sellingPoints);
      const liveRes = await callLiveLlmIfConfigured({
        modelId: state.agents.analisis.modelId,
        systemPrompt: state.agents.analisis.systemPrompt,
        userPrompt: `Analisis produk TikTok Affiliate: ${job.productName} (Skill: ${job.skillUsed}${job.dimensionsCm ? `, Ukuran: ${job.dimensionsCm}` : ''}${cleanVideoPts.length ? `, Poin fisik: ${cleanVideoPts.join(', ')}` : ''}). Berikan ringkasan hook faktual bebas klaim berlebihan & target audiens 3 kalimat.`,
        geminiApiKey: state.config.geminiApiKey,
        anthropicApiKey: state.config.anthropicApiKey,
      });
      if (liveRes?.usedLiveApi) {
        analisisTokens = Math.max(400, liveRes.totalTokens);
        this.appendJobLog(job, 'analisis', 'success', `Live API (${state.agents.analisis.modelId}) selesai`, liveRes.text.slice(0, 220));
      } else if (liveRes?.providerError) {
        this.appendJobLog(job, 'analisis', 'warn', `LLM API warning (${liveRes.providerError})`);
      }
    }

    job.tokens.analisis = analisisTokens;
    state.agents.analisis.tokensUsedToday += analisisTokens;
    state.agents.analisis.currentContextTokens += analisisTokens - 1200;
    state.agents.analisis.cyclesCompletedToday += 1;
    state.metrics.tokensByAgent.analisis += analisisTokens;

    this.appendJobLog(
      job,
      'analisis',
      'info',
      `Data produk & tren diambil via shopee-tiktok-mcp (${analisisTokens.toLocaleString()} tok, Skor Tren ${product.trendScore}/100).`
    );
    this.setAgentStatus('analisis', 'idle', 'Brief dikirim ke Editor');

    // Handoff Analisis -> Editor
    this.emitEvent({
      type: 'packet_transfer',
      floor: job.targetPlatform,
      fromNode: 'analisis',
      toNode: 'editor',
      fromWorkerId: wId('analisis'),
      toWorkerId: wId('editor'),
      color: '#d94e28',
      label: `[${floorLabel}] Brief Produk -> Agen Editor`,
      jobId: job.id,
    });

    // =========================================================================
    // STAGE 2: AGEN EDITOR + SKILL (Furniture vs Bebas) + GOOGLE FLOW MCP
    // =========================================================================
    job.status = 'scripting';
    job.currentAgent = 'editor';
    this.updateJobProgress(job.id, 22, `Meracik storyboard 12-panel (${state.config.videoDurationSec || 10}s)...`);
    const activeSkillId =
      job.skillUsed === 'prompt-affliate-furniture'
        ? 'skill-prompt-affiliate-furniture'
        : 'skill-prompt-affiliate-bebas';
    const matchedSkill =
      state.skills.find((s) => s.id === activeSkillId || s.name === job.skillUsed) ?? state.skills[0];
    const skillsLoaded = matchedSkill ? [matchedSkill] : state.skills.slice(0, 1);
    const skillTokenWeight = skillsLoaded.reduce((acc, s) => acc + s.tokenFootprint, 0);

    this.setAgentStatus(
      'editor',
      'working',
      `Rancang ${job.skillUsed === 'prompt-affliate-furniture' ? 'Skill Furniture' : 'Skill Bebas 10s'} + 12-Panel`,
      skillTokenWeight
    );
    await this.delay(1500);
    if (this.stopRequested) return;

    const effectiveSellingPoints = sanitizeProductSellingPointsForVideo(product.sellingPoints);
    if (
      job.skillUsed === 'prompt-affliate-furniture' &&
      job.dimensionsCm &&
      !effectiveSellingPoints.some((pt) => /\bcm\b/i.test(pt))
    ) {
      effectiveSellingPoints.unshift(`Ukuran detail ${job.dimensionsCm}`);
    }

    const effectiveProduct: ProductSeed = {
      ...product,
      productName: job.productName,
      tiktokShowcaseTitle: matchedShowcaseTitle,
      category: job.category,
      priceIdr: job.priceIdr,
      dimensionsCm: job.dimensionsCm,
      sellingPoints: effectiveSellingPoints.length ? effectiveSellingPoints : ['Material rapi nyaman harian', 'Detail fisik sesuai etalase'],
    };

    const designPkg = await buildSkillDesignPackage({
      product: effectiveProduct,
      preferredSkill:
        job.skillUsed === 'prompt-affliate-furniture'
          ? 'furniture'
          : product.skillType ?? state.config.preferredSkillType ?? 'auto',
      modelDescription:
        state.config.defaultModelDescription ||
        'wanita muda Indonesia sesuai persis foto referensi model yang diunggah',
      hasModelPhoto: Boolean(job.modelImagePath),
      hasProductPhoto: Boolean(job.productImagePath),
      modelImagePath: job.modelImagePath,
      productImagePath: job.productImagePath,
      skillContent: matchedSkill?.content ?? state.agents.editor.systemPrompt,
      preferredModelId: state.agents.editor.modelId,
      geminiApiKey: useLiveLlm ? state.config.geminiApiKey : undefined,
      anthropicApiKey: useLiveLlm ? state.config.anthropicApiKey : undefined,
    });

    let editorTokens = randInt(state.agents.editor.tokenRangeMin, state.agents.editor.tokenRangeMax);
    if (designPkg.usedLiveLlm && designPkg.tokensUsed > 0) {
      editorTokens = Math.max(800, designPkg.tokensUsed);
      const anchorSummary = [
        designPkg.modelVisualAnchor ? `Model Lock: ${designPkg.modelVisualAnchor.slice(0, 70)}` : null,
        designPkg.productVisualAnchor ? `Produk Lock: ${designPkg.productVisualAnchor.slice(0, 80)}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      this.appendJobLog(
        job,
        'editor',
        'success',
        `Live API (${state.agents.editor.modelId}) meracik Skill "${designPkg.skillUsed}"`,
        anchorSummary || undefined
      );
    } else if (designPkg.llmProviderError) {
      this.appendJobLog(job, 'editor', 'warn', `Live API fallback (${designPkg.llmProviderError})`);
    }

    job.skillUsed = designPkg.skillUsed;
    job.storyboard = designPkg.storyboard;
    job.videoTitle = designPkg.videoTitle;
    job.caption = designPkg.caption;
    job.hashtags = designPkg.hashtags;
    job.promptCanvas1 = designPkg.promptCanvas1;
    job.captionCanvas2 = designPkg.captionCanvas2;

    this.appendJobLog(
      job,
      'editor',
      'info',
      `Skill "${designPkg.skillUsed}" selesai meracik 12 panel, Prompt Anti-Grid Canvas 1, & Canvas 2 (${job.hashtags.length} hashtag). Lampiran Flow: ${[
        job.modelImagePath ? 'Foto Model Cewek' : null,
        job.productImagePath ? 'Foto Produk' : null,
      ]
        .filter(Boolean)
        .join(' + ') || 'Teks saja'}.`
    );

    // Call Google Flow / Veo (Real Engine OR Simulation)
    job.status = 'generating_video';
    this.updateJobProgress(
      job.id,
      31,
      useRealVideo
        ? `Menyiapkan render ${state.config.videoDurationSec || 10}s di ${state.config.videoEngine}...`
        : `Simulasi render Google Flow ${state.config.videoDurationSec || 10}s...`
    );
    this.setAgentStatus(
      'editor',
      'mcp_call',
      useRealVideo
        ? `Render MP4 ${state.config.videoDurationSec || 10}s (${state.config.videoEngine})`
        : 'Render Google Flow 10s (Pool Rotation)'
    );

    if (useRealVideo) {
      const poolAttempts = Math.max(1, state.flowAccounts.length);
      let rendered = false;
      let lastPoolError = '';

      for (let attempt = 1; attempt <= poolAttempts; attempt++) {
        job.generationAttempts = attempt;
        const { account } = this.findOrRotateFlowAccount(job, true);
        if (!account) {
          const exhaustedAcc = state.flowAccounts.find((a) => a.status === 'insufficient_credits');
          const detailHint = exhaustedAcc
            ? exhaustedAcc.lastError ||
              `Kredit Google Flow (${exhaustedAcc.label}${
                exhaustedAcc.email ? ` · ${exhaustedAcc.email}` : ''
              }) habis${
                typeof exhaustedAcc.realCreditsRemaining === 'number'
                  ? ` (sisa ${exhaustedAcc.realCreditsRemaining} kredit)`
                  : ''
              }. Klik "Logout & Login Ulang" di Video AI (Google Flow) untuk ganti akun Gmail!`
            : 'Semua akun di pool Google Flow kehabisan kredit atau dinonaktifkan.';
          this.failJobAndPauseBatch(
            job,
            'editor',
            job.targetPlatform,
            detailHint,
            'Pool Google Flow Habis'
          );
          return;
        }

        this.emitEvent({
          type: 'packet_transfer',
          floor: job.targetPlatform,
          fromNode: 'editor',
          toNode: 'flow_pool',
          fromWorkerId: wId('editor'),
          toWorkerId: 'flow_pool',
          color: '#d94e28',
          label: `[${floorLabel}] Render MP4 #${attempt} (${account.label})`,
          jobId: job.id,
        });

        try {
          const startedAt = Date.now();
          let videoRes: {
            publicUrl: string;
            filePath: string;
            providerLabel: string;
            durationSec: number;
            promptUsed: string;
          };

          const flowSrv = state.mcpServers.find((s) => s.id === 'google-flow-mcp');
          const hasDefaultTool = flowSrv?.tools.some((t) => t.name === 'generate_10s_video');

          if (mcpClientManager.isConnected('google-flow-mcp') && hasDefaultTool) {
            if (state.config.videoEngine === 'google_flow_browser') {
              const profileId = resolveFlowProfileId(account, state.config);
              await closeProfileBrowser(profileId);
            }
            officeStore.persistNow();
            const visualPrompt = buildFlowVisualPrompt(job);
            const mcpRes = await mcpClientManager.callTool<{
              ok?: boolean;
              videoFilePath?: string;
              videoUrl?: string;
              providerLabel?: string;
              durationSec?: number;
              error?: string;
              retryable?: boolean;
              creditSnapshot?: FlowCreditSnapshot | null;
              message?: string;
            }>('google-flow-mcp', 'generate_10s_video', {
              jobId: job.id,
              accountId: account.id,
              productName: job.productName,
              storyboardPrompt: visualPrompt,
              promptCanvas1: job.promptCanvas1 || visualPrompt,
              modelImagePath: job.modelImagePath,
              productImagePath: job.productImagePath,
              dimensionsCm: job.dimensionsCm,
              videoEngine: state.config.videoEngine,
              veoModel: state.config.veoModel,
              videoDurationSec: state.config.videoDurationSec || 10,
              sharedBrowserProfile: state.config.sharedBrowserProfile,
              geminiApiKey: state.config.geminiApiKey,
              defaultModelImagePath: state.config.defaultModelImagePath,
              skipNotify: true,
            }, 420_000);
            if (mcpRes.data?.creditSnapshot) {
              this.applyFlowCreditSnapshot(account, mcpRes.data.creditSnapshot);
              officeStore.scheduleSave();
              this.broadcastState();
            }
            if (mcpRes.isError || !mcpRes.data?.videoFilePath || !mcpRes.data?.videoUrl) {
              const errCode = (mcpRes.data?.error as VideoGenerationError['code']) || 'generation_failed';
              const fallbackMsg = `Render Google Flow MCP belum menghasilkan file video MP4 (${state.config.videoEngine}). Silakan coba ulang.`;
              const cleanMsg =
                mcpRes.data?.message ||
                (mcpRes.rawText && !mcpRes.rawText.trim().startsWith('{')
                  ? mcpRes.rawText
                  : fallbackMsg);
              throw new VideoGenerationError(
                errCode,
                cleanMsg,
                Boolean(mcpRes.data?.retryable)
              );
            }
            videoRes = {
              publicUrl: mcpRes.data.videoUrl,
              filePath: mcpRes.data.videoFilePath,
              providerLabel: mcpRes.data.providerLabel || `MCP Google Flow (${account.label})`,
              durationSec: mcpRes.data.durationSec || state.config.videoDurationSec || 10,
              promptUsed: visualPrompt,
            };
          } else {
            videoRes = await generateRealVideo({
              job,
              account,
              config: state.config,
              isStopped: () => this.stopRequested,
              onProgress: (pct, label) => {
                this.updateJobProgress(job.id, pct, label);
              },
              onCreditSnapshot: (snap) => {
                this.applyFlowCreditSnapshot(account, snap);
                officeStore.scheduleSave();
                this.broadcastState();
              },
            });
            this.bumpMcpMetric('google-flow-mcp', Date.now() - startedAt);
          }

          job.videoUrl = videoRes.publicUrl;
          job.videoFilePath = videoRes.filePath;
          job.videoProviderUsed = videoRes.providerLabel;
          job.durationSec = videoRes.durationSec;
          job.flowAccountUsed = account.label;
          this.updateJobProgress(job.id, 72, `Video MP4 ${videoRes.durationSec}s siap untuk diunggah`);

          account.usedToday += 1;
          account.lastUsedAt = new Date().toISOString();
          account.cookieHealth = 'valid';
          if (account.usedToday >= account.dailyLimit) {
            account.status = 'insufficient_credits';
            account.lastError = 'Kuota harian tercapai';
          }
          state.metrics.flowGenerationsTotal += 1;
          this.appendJobLog(
            job,
            'mcp',
            'success',
            `Video MP4 asli berhasil dibuat via ${videoRes.providerLabel} (${videoRes.publicUrl}).`,
            videoRes.promptUsed.slice(0, 180)
          );
          rendered = true;
          break;
        } catch (err) {
          if (state.config.videoEngine === 'google_flow_browser') {
            const pId = resolveFlowProfileId(account, state.config);
            await closeProfileBrowser(pId).catch(() => {});
          }
          const msg = err instanceof Error ? err.message : String(err);
          lastPoolError = msg;
          const videoErr = err instanceof VideoGenerationError ? err : null;
          this.bumpMcpMetric('google-flow-mcp', 800, true);

          if (videoErr?.retryableWithPoolRotation) {
            account.status =
              videoErr.code === 'insufficient_credits' ? 'insufficient_credits' : 'rate_limited';
            account.lastError = msg.slice(0, 220);
            account.rotationsToday += 1;
            state.metrics.flowAccountRotations += 1;
            state.metrics.flowRetriesTotal += 1;
            this.appendJobLog(job, 'mcp', 'warn', `${account.label}: ${msg}. Auto-rotate akun berikutnya...`);
            this.emitEvent({
              type: 'account_rotate',
              floor: job.targetPlatform,
              fromNode: 'flow_pool',
              toNode: 'editor',
              color: '#f59e0b',
              label: `Rotasi ${account.label} -> akun berikutnya`,
              detail: msg,
              jobId: job.id,
            });
            continue;
          }

          if (videoErr?.code === 'needs_human_auth') {
            account.cookieHealth = 'needs_refresh';
            account.lastError = msg.slice(0, 220);
          }

          this.failJobAndPauseBatch(
            job,
            'editor',
            job.targetPlatform,
            msg,
            videoErr?.code === 'needs_human_auth'
              ? 'Google Flow Butuh Login Chrome'
              : 'Render Video MP4 Gagal'
          );
          return;
        }
      }

      if (!rendered) {
        this.failJobAndPauseBatch(
          job,
          'editor',
          job.targetPlatform,
          lastPoolError || 'Seluruh akun pool gagal menghasilkan video MP4 (rate limit / kredit habis).',
          lastPoolError.toLowerCase().includes('kredit') ? 'Kredit Google Flow Habis' : 'Semua Akun Pool Gagal'
        );
        return;
      }
    } else {
      const maxAttempts = 2;
      let flowSuccess = false;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        job.generationAttempts = attempt;
        const { account } = this.findOrRotateFlowAccount(job);

        if (!account) {
          this.failJobAndPauseBatch(
            job,
            'editor',
            job.targetPlatform,
            'Semua akun di pool Google Flow kehabisan kredit harian!',
            'Pool Kredit Flow Habis'
          );
          return;
        }

        this.emitEvent({
          type: 'packet_transfer',
          floor: job.targetPlatform,
          fromNode: 'editor',
          toNode: 'flow_pool',
          fromWorkerId: wId('editor'),
          toWorkerId: 'flow_pool',
          color: '#d94e28',
          label: `[${floorLabel}] Google Flow Render #${attempt} (${account.label})`,
          jobId: job.id,
        });

        account.usedToday += 1;
        account.lastUsedAt = new Date().toISOString();
        if (account.usedToday >= account.dailyLimit) {
          account.status = 'insufficient_credits';
          account.lastError = 'Kuota harian tercapai (auto-rotate berikutnya)';
        }
        job.flowAccountUsed = account.label;
        state.metrics.flowGenerationsTotal += 1;
        this.bumpMcpMetric('google-flow-mcp', randInt(1500, 2300));
        this.updateJobProgress(job.id, attempt === 1 ? 48 : 62, `Simulasi render Flow ${state.config.videoDurationSec || 10}s (#${attempt})...`);
        await this.delay(2400);
        if (this.stopRequested) return;

        // Simulate realistic 1.5x-2x retry due to hand/product distortion
        const needsRetry = attempt === 1 && Math.random() < state.config.retryProbability;
        if (needsRetry) {
          job.status = 'retrying_flow';
          state.metrics.flowRetriesTotal += 1;
          this.setAgentStatus('editor', 'retrying', `QA deteksi distorsi tangan/produk -> Retry #2`);
          this.appendJobLog(
            job,
            'editor',
            'warn',
            `Render #1 (${account.label}) mengalami distorsi ringan pada tangan/label. Menstabilkan prompt & retry render #2.`
          );
          this.emitEvent({
            type: 'flow_retry',
            floor: job.targetPlatform,
            fromNode: 'flow_pool',
            toNode: 'editor',
            fromWorkerId: 'flow_pool',
            toWorkerId: wId('editor'),
            color: '#f59e0b',
            label: `[${floorLabel}] Distorsi terdeteksi -> Retry Google Flow`,
            jobId: job.id,
          });

          if (Math.random() < state.config.revisionLoopProbability + 0.35) {
            job.revisionLoops += 1;
            state.metrics.revisionLoopsTotal += 1;
            state.agents.editor.revisionLoopsToday += 1;
            editorTokens = Math.round(editorTokens * 1.25);
          }
          await this.delay(1400);
        } else {
          flowSuccess = true;
          this.appendJobLog(
            job,
            'mcp',
            'success',
            `Google Flow render 10s (simulasi) via ${account.label} (Sisa kredit akun: ${Math.max(
              0,
              account.dailyLimit - account.usedToday
            )}/${account.dailyLimit}).`
          );
          break;
        }
      }

      if (!flowSuccess) {
        this.appendJobLog(job, 'mcp', 'success', `Retry render #2 berhasil via ${job.flowAccountUsed}.`);
      }
    }

    job.tokens.editor = editorTokens;
    state.agents.editor.tokensUsedToday += editorTokens;
    state.agents.editor.currentContextTokens += Math.max(0, editorTokens - skillTokenWeight);
    state.agents.editor.cyclesCompletedToday += 1;
    state.metrics.tokensByAgent.editor += editorTokens;
    this.setAgentStatus('editor', 'idle', `Video ${job.durationSec}s siap di-upload`);
    this.updateJobProgress(job.id, 73, `Video ${job.durationSec}s siap dikirim ke Agen Upload`);

    // Handoff Editor -> Upload
    this.emitEvent({
      type: 'packet_transfer',
      floor: job.targetPlatform,
      fromNode: 'editor',
      toNode: 'upload',
      fromWorkerId: wId('editor'),
      toWorkerId: wId('upload'),
      color: '#16a34a',
      label: `[${floorLabel}] Video 10s siap -> Agen Upload`,
      jobId: job.id,
    });

    // =========================================================================
    // STAGE 3: DISTRIBUSI KE GRUP TELEGRAM (ATAU LEGACY TIKTOK AUTO-UPLOAD)
    // =========================================================================
    job.status = 'uploading';
    job.currentAgent = 'upload';
    const uploadTokens = randInt(state.agents.upload.tokenRangeMin, state.agents.upload.tokenRangeMax);
    const platformAccounts = state.uploadAccounts.filter(
      (a) => a.enabled && a.platform === job.targetPlatform
    );
    const chosenUploadAcc =
      (job.targetUploadAccountId
        ? platformAccounts.find((a) => a.id === job.targetUploadAccountId)
        : undefined) ??
      (state.config.selectedUploadAccountId
        ? platformAccounts.find((a) => a.id === state.config.selectedUploadAccountId)
        : undefined) ??
      platformAccounts.sort((a, b) => a.uploadedToday - b.uploadedToday)[0] ??
      state.uploadAccounts.find((a) => a.enabled) ??
      state.uploadAccounts[0];

    const resolvedTg = this.resolveTelegramDestination(
      state,
      chosenUploadAcc,
      undefined,
      job.telegramAccountId
    );
    if (!job.telegramChatId && resolvedTg.chatId) {
      job.telegramChatId = resolvedTg.chatId;
      job.telegramTopicId = resolvedTg.topicId || null;
      job.telegramGroupLabel = resolvedTg.label || null;
    }
    job.telegramAccountId = resolvedTg.account?.id || job.telegramAccountId || null;
    job.telegramAccountUsed = resolvedTg.account?.label || job.telegramAccountUsed || null;
    job.telegramDeliveryEngine = resolvedTg.authMode;

    const jitterSec =
      isTelegramDelivery || !state.config.antiShadowbanEnabled
        ? 0
        : state.config.fastUploadMode !== false
        ? isFirstInBatch
          ? 0
          : randInt(20, 45)
        : randInt(chosenUploadAcc.minDelaySec, chosenUploadAcc.maxDelaySec);
    job.uploadDelaySec = jitterSec;
    job.uploadAccountUsed = isTelegramDelivery
      ? `${chosenUploadAcc.handle} → TG (${resolvedTg.label || resolvedTg.chatId || 'Belum Diset'})`
      : `${chosenUploadAcc.platform.toUpperCase()} (${chosenUploadAcc.handle})`;

    if (!isTelegramDelivery && state.config.antiShadowbanEnabled && jitterSec > 0) {
      job.status = 'waiting_delay';
      chosenUploadAcc.status = 'waiting_jitter';
      this.setAgentStatus(
        'upload',
        'waiting_delay',
        `Anti-Shadowban Jitter ${jitterSec}s (${chosenUploadAcc.handle})`,
        uploadTokens
      );
      this.emitEvent({
        type: 'upload_jitter',
        floor: job.targetPlatform,
        fromNode: 'upload',
        toNode: 'upload_gate',
        fromWorkerId: wId('upload'),
        toWorkerId: job.targetPlatform === 'tiktok' ? 'tiktok_gate' : 'shopee_gate',
        color: '#f59e0b',
        label: `[${floorLabel}] Random Delay ${jitterSec}s (${chosenUploadAcc.handle})`,
        jobId: job.id,
      });

      if (useRealUpload && state.config.realTimeUploadDelay) {
        const okWait = await this.waitInterruptibleSeconds(jitterSec, (rem) => {
          const waitFrac = jitterSec > 0 ? (jitterSec - rem) / jitterSec : 1;
          const waitPct = Math.round(73 + waitFrac * 3);
          job.progressPercent = waitPct;
          job.progressStageLabel = `Jeda aman anti-shadowban ${rem}s (${chosenUploadAcc.handle})`;
          const totalB = Math.max(1, state.activeBatchTotal ?? 1);
          const procB = Math.min(totalB, state.activeBatchProcessed ?? 0);
          state.batchProgressPercent = Math.min(100, Math.round(((procB + waitPct / 100) / totalB) * 100));
          state.agents.upload.currentTask = `Jeda aman anti-shadowban ${rem}s (${chosenUploadAcc.handle})`;
          this.broadcastState();
        });
        if (!okWait) {
          chosenUploadAcc.status = 'ready';
          return;
        }
      } else {
        this.updateJobProgress(job.id, 75, `Jeda simulasi anti-shadowban (${chosenUploadAcc.handle})...`);
        await this.delay(1600);
        if (this.stopRequested) return;
      }
    }

    job.status = 'uploading';
    this.updateJobProgress(
      job.id,
      78,
      isTelegramDelivery
        ? `Mengirim MP4 + Caption & ID Keranjang ke Telegram (${resolvedTg.label || chosenUploadAcc.handle})...`
        : `Mengunggah ke TikTok Studio & Keranjang Kuning (${chosenUploadAcc.handle})...`
    );
    this.setAgentStatus(
      'upload',
      'mcp_call',
      isTelegramDelivery
        ? `Kirim ke Telegram (${resolvedTg.label || chosenUploadAcc.handle})`
        : `Posting ke ${chosenUploadAcc.handle}`
    );

    this.emitEvent({
      type: 'packet_transfer',
      fromNode: 'upload',
      toNode: 'mcp_rack',
      color: '#10b981',
      label: isTelegramDelivery
        ? `Kirim MP4 + Caption ke Telegram (${chosenUploadAcc.handle} -> ${resolvedTg.label || resolvedTg.chatId})`
        : `${useRealUpload ? 'Upload Nyata' : 'Upload'} ke ${chosenUploadAcc.platform.toUpperCase()} · ${chosenUploadAcc.handle}`,
      jobId: job.id,
    });

    if (isTelegramDelivery && (useRealVideo || (job.videoFilePath && job.videoUrl))) {
      try {
        await this.executeTelegramDelivery({
          state,
          job,
          chosenUploadAcc,
          resolvedTg,
          mp4Path: job.videoFilePath || '',
        });
      } catch (err) {
        chosenUploadAcc.status = 'ready';
        const msg = err instanceof TelegramDeliveryError ? err.message : err instanceof Error ? err.message : String(err);
        if (resolvedTg.account) {
          resolvedTg.account.lastError = msg;
        }
        this.bumpMcpMetric('telegram-mcp', 500, true);
        this.failJobAndPauseBatch(
          job,
          'upload',
          job.targetPlatform,
          msg,
          'Kirim ke Telegram Gagal'
        );
        return;
      }
    } else if (isTelegramDelivery) {
      this.bumpMcpMetric('telegram-mcp', randInt(420, 720));
      this.updateJobProgress(job.id, 88, `Simulasi kirim ke Telegram (${resolvedTg.label || chosenUploadAcc.handle})...`);
      await this.delay(1200);
      if (this.stopRequested) return;
      job.uploadRemoteStatus = 'SIMULATED_TELEGRAM';
      job.yellowBasketStatus = 'attached';
      job.yellowBasketDetail = `Simulasi paket Telegram (${chosenUploadAcc.handle} -> ${resolvedTg.label || 'Grup Tele'})`;
      this.appendJobLog(
        job,
        'upload',
        'success',
        `Simulasi kirim video + Caption + ID Keranjang ke Telegram (${job.uploadAccountUsed}).`
      );
    } else if (useRealUpload) {
      if (job.targetPlatform !== 'tiktok') {
        chosenUploadAcc.status = 'ready';
        this.failJobAndPauseBatch(
          job,
          'upload',
          job.targetPlatform,
          'Upload nyata Shopee belum diaktifkan (fokus TikTok terlebih dahulu). Ubah Platform Target ke TikTok Dulu.',
          'Shopee Upload Belum Diaktifkan'
        );
        return;
      }

      try {
        const upStart = Date.now();
        let upRes: {
          publishId: string;
          remoteStatus: string;
          detail: string;
          yellowBasketStatus?: VideoJob['yellowBasketStatus'];
          yellowBasketDetail?: string;
        };

        const uploadSrv = state.mcpServers.find((s) => s.id === 'affiliate-upload-mcp');
        const hasDefaultUploadTool = uploadSrv?.tools.some((t) => t.name === 'upload_affiliate_video');

        if (mcpClientManager.isConnected('affiliate-upload-mcp') && hasDefaultUploadTool) {
          if (state.config.tiktokUploadEngine === 'tiktok_studio_browser') {
            const profileId = resolveTiktokProfileId(chosenUploadAcc, state.config);
            await closeProfileBrowser(profileId);
          }
          officeStore.persistNow();
          const mcpUp = await mcpClientManager.callTool<{
            ok?: boolean;
            publishId?: string;
            uploadId?: string;
            remoteStatus?: string;
            detail?: string;
            yellowBasketStatus?: VideoJob['yellowBasketStatus'];
            yellowBasketDetail?: string;
            error?: string;
            message?: string;
          }>('affiliate-upload-mcp', 'upload_affiliate_video', {
            platform: job.targetPlatform,
            videoAssetId: job.id,
            accountId: chosenUploadAcc.id,
            mp4FilePath: job.videoFilePath || undefined,
            productName: job.productName,
            videoTitle: job.videoTitle,
            tiktokProductId: job.tiktokProductId,
            tiktokShowcaseTitle: job.tiktokShowcaseTitle,
            tiktokProductQuery: job.tiktokProductQuery || job.productName,
            requireYellowBasket: job.requireYellowBasket,
            hashtags: job.hashtags.slice(0, 5),
            caption: job.caption,
            tiktokUploadEngine: state.config.tiktokUploadEngine,
            tiktokPublishMode: state.config.tiktokPublishMode,
            tiktokPrivacyLevel: state.config.tiktokPrivacyLevel,
            tiktokAccessToken: state.config.tiktokAccessToken,
            sharedBrowserProfile: state.config.sharedBrowserProfile,
            skipNotify: true,
          }, 360_000);
          if (mcpUp.isError || (!mcpUp.data?.publishId && !mcpUp.data?.uploadId)) {
            const errCode = (mcpUp.data?.error as TiktokUploadError['code']) || 'upload_failed';
            throw new TiktokUploadError(
              errCode,
              mcpUp.data?.message || mcpUp.rawText || 'MCP Upload TikTok gagal.'
            );
          }
          upRes = {
            publishId: mcpUp.data.publishId || mcpUp.data.uploadId || `up-${Date.now().toString(36)}`,
            remoteStatus: mcpUp.data.remoteStatus || 'UPLOADED_VIA_MCP',
            detail: mcpUp.data.detail || `MCP TikTok Upload (${chosenUploadAcc.handle})`,
            yellowBasketStatus: mcpUp.data.yellowBasketStatus,
            yellowBasketDetail: mcpUp.data.yellowBasketDetail,
          };
        } else {
          upRes = await uploadRealToTikTok({
            job,
            account: chosenUploadAcc,
            config: state.config,
            onProgress: (pct, label) => {
              this.updateJobProgress(job.id, pct, label);
            },
          });
          this.bumpMcpMetric('affiliate-upload-mcp', Date.now() - upStart);
        }

        job.uploadPublishId = upRes.publishId;
        job.uploadRemoteStatus = upRes.remoteStatus;
        job.yellowBasketStatus = upRes.yellowBasketStatus;
        job.yellowBasketDetail = upRes.yellowBasketDetail;
        this.appendJobLog(job, 'upload', 'success', `${upRes.detail} (ID: ${upRes.publishId})`);
      } catch (err) {
        if (state.config.tiktokUploadEngine === 'tiktok_studio_browser') {
          const pId = resolveTiktokProfileId(chosenUploadAcc, state.config);
          await closeProfileBrowser(pId).catch(() => {});
        }
        chosenUploadAcc.status = 'ready';
        const msg = err instanceof Error ? err.message : String(err);
        const upErr = err instanceof TiktokUploadError ? err : null;
        this.bumpMcpMetric('affiliate-upload-mcp', 700, true);
        this.failJobAndPauseBatch(
          job,
          'upload',
          job.targetPlatform,
          msg,
          upErr?.code === 'needs_human_auth'
            ? 'TikTok Butuh Login / Verifikasi Chrome'
            : 'Upload ke TikTok Gagal'
        );
        return;
      }
    } else {
      this.bumpMcpMetric('affiliate-upload-mcp', randInt(480, 820));
      this.updateJobProgress(job.id, 86, `Simulasi upload + tautkan keranjang kuning (${chosenUploadAcc.handle})...`);
      await this.delay(1400);
      if (this.stopRequested) return;
      if (job.requireYellowBasket || state.config.requireYellowBasket !== false) {
        job.yellowBasketStatus = 'attached';
        job.yellowBasketDetail = `Keranjang kuning simulasi tertaut (${job.productName})`;
      }
      this.appendJobLog(
        job,
        'upload',
        'success',
        `Upload simulasi ke ${job.uploadAccountUsed} setelah random delay ${jitterSec}s (${uploadTokens.toLocaleString()} tok).`
      );
    }

    chosenUploadAcc.status = 'ready';
    chosenUploadAcc.uploadedToday += 1;
    chosenUploadAcc.lastUploadedAt = new Date().toISOString();

    job.tokens.upload = uploadTokens;
    state.agents.upload.tokensUsedToday += uploadTokens;
    state.agents.upload.cyclesCompletedToday += 1;
    state.metrics.tokensByAgent.upload += uploadTokens;
    this.setAgentStatus('upload', 'idle', 'Upload sukses, laporan dikirim ke Manajer');

    // Handoff Upload -> Manajer
    this.emitEvent({
      type: 'packet_transfer',
      floor: job.targetPlatform,
      fromNode: 'upload',
      toNode: 'manajer',
      fromWorkerId: wId('upload'),
      toWorkerId: wId('manajer'),
      color: '#d97706',
      label: `[${floorLabel}] Laporan Upload -> Agen Manajer`,
      jobId: job.id,
    });

    // =========================================================================
    // STAGE 4: AGEN MANAJER QA & MANDATORY MEMORY RESET ~800 - 1,200 tokens
    // =========================================================================
    job.status = 'qa_reset';
    job.currentAgent = 'manajer';
    this.updateJobProgress(job.id, 97, `QA & reset memory siklus #${cycleNumber}...`);
    const manajerTokens = randInt(state.agents.manajer.tokenRangeMin, state.agents.manajer.tokenRangeMax);
    this.setAgentStatus('manajer', 'working', `QA siklus #${cycleNumber} & hitung biaya`, manajerTokens);
    await this.delay(1100);
    if (this.stopRequested) return;

    job.tokens.manajer = manajerTokens;
    job.tokens.total = job.tokens.analisis + job.tokens.editor + job.tokens.upload + job.tokens.manajer;

    const cycleCost =
      calculateTokenCostUsd(state.agents.analisis.modelId, job.tokens.analisis) +
      calculateTokenCostUsd(state.agents.editor.modelId, job.tokens.editor) +
      calculateTokenCostUsd(state.agents.upload.modelId, job.tokens.upload) +
      calculateTokenCostUsd(state.agents.manajer.modelId, job.tokens.manajer);
    job.costUsd = Number(cycleCost.toFixed(5));

    state.agents.manajer.tokensUsedToday += manajerTokens;
    state.agents.manajer.cyclesCompletedToday += 1;
    state.metrics.tokensByAgent.manajer += manajerTokens;
    state.metrics.tokensTotal += job.tokens.total;
    state.metrics.costTotalUsd = Number((state.metrics.costTotalUsd + cycleCost).toFixed(5));
    state.metrics.videosCompleted += 1;
    state.metrics.peakContextWindowWithoutResetEstimate += job.tokens.total;

    if (state.config.autoResetMemoryPerCycle) {
      this.setAgentStatus('manajer', 'resetting_memory', 'Reset Memory Context seluruh agen');
      this.bumpMcpMetric('office-manager-mcp', randInt(70, 130));
      (Object.keys(state.agents) as AgentId[]).forEach((id) => {
        state.agents[id].currentContextTokens = 0;
      });
      state.metrics.memoryResetsCount += 1;
      this.appendJobLog(
        job,
        'manajer',
        'success',
        `QA LULUS & Memory Context Reset dieksekusi! Total siklus: ${job.tokens.total.toLocaleString()} tok ($${job.costUsd.toFixed(4)}).`
      );
      this.emitEvent({
        type: 'memory_reset',
        floor: job.targetPlatform,
        fromNode: 'manajer',
        toNode: 'analisis',
        fromWorkerId: wId('manajer'),
        toWorkerId: wId('analisis'),
        color: '#d94e28',
        label: `[${floorLabel}] Memory Context Reset (Siklus #${cycleNumber})`,
        detail: `Mencegah bloat -> Hemat ~${state.metrics.peakContextWindowWithoutResetEstimate.toLocaleString()} akumulasi context token.`,
        jobId: job.id,
      });
      await this.delay(1300);
    } else {
      this.appendJobLog(
        job,
        'manajer',
        'warn',
        `PERINGATAN: Auto-Reset Memory NONAKTIF! Context window menumpuk (${state.metrics.peakContextWindowWithoutResetEstimate.toLocaleString()} tok).`
      );
    }

    job.status = 'completed';
    job.currentAgent = null;
    job.completedAt = new Date().toISOString();
    job.progressPercent = 100;
    job.progressStageLabel = job.yellowBasketStatus === 'attached'
      ? `Selesai 100% · Video ${job.durationSec}s + Keranjang Kuning`
      : `Selesai 100% · Video ${job.durationSec}s`;

    // Mark matched catalog item as promoted so subsequent cycles pick fresh rising products
    const doneKey = canonicalProductKey(job.productName, job.tiktokProductId);
    for (const item of state.productCatalog) {
      if (
        (job.tiktokProductId && item.tiktokProductId === job.tiktokProductId) ||
        canonicalProductKey(item.productName, item.tiktokProductId) === doneKey
      ) {
        item.promotionCount = (item.promotionCount ?? 0) + 1;
        item.lastPromotedAt = job.completedAt;
      }
    }

    // Automatically prune old uploaded/excess videos to keep storage compact (default max 5 MP4s)
    const pruneResult = pruneStoredVideos(state);
    if (pruneResult.deletedFiles.length > 0) {
      const freedMb = (pruneResult.freedBytes / (1024 * 1024)).toFixed(1);
      const maxKeep = state.config.maxSavedUploadedVideos ?? 5;
      this.appendJobLog(
        job,
        'system',
        'info',
        `Hemat Storage: ${pruneResult.deletedFiles.length} file video lama dihapus otomatis (${freedMb} MB dibebaskan, maks. ${maxKeep} MP4 terbaru disimpan).`
      );
      this.emitEvent({
        type: 'state_sync',
        floor: job.targetPlatform,
        fromNode: 'manajer',
        fromWorkerId: wId('manajer'),
        color: '#0284c7',
        label: `[Storage] Hapus ${pruneResult.deletedFiles.length} video lama (${freedMb} MB)`,
        detail: `Maksimal ${maxKeep} MP4 terbaru disimpan setelah upload (${pruneResult.keptMp4Files.length} MP4 tersisa).`,
        jobId: job.id,
      });
    }

    this.setAgentStatus('manajer', 'idle', `Target ${state.metrics.videosCompleted}/${state.config.targetVideosPerDay} video tercapai`);

    this.emitEvent({
      type: 'cycle_complete',
      floor: job.targetPlatform,
      fromNode: 'manajer',
      fromWorkerId: wId('manajer'),
      color: '#16a34a',
      label: `[${floorLabel}] Video #${cycleNumber} Selesai: ${product.productName}`,
      detail: `${job.tokens.total.toLocaleString()} tok · $${job.costUsd.toFixed(4)} · Flow: ${job.flowAccountUsed}`,
      jobId: job.id,
    });

    // Proactive Walking Reminder Triggers based on real operational conditions
    const remainingCredits = state.flowAccounts.reduce(
      (sum, a) => sum + (a.status === 'active' ? Math.max(0, a.dailyLimit - a.usedToday) : 0),
      0
    );
    const speakerId: WorkerNodeId =
      job.targetPlatform === 'tiktok' ? 'reminder-floor1' : 'reminder-floor2';
    const speakerName =
      job.targetPlatform === 'tiktok'
        ? 'Pengingat Lantai 1 (TikTok)'
        : 'Pengingat Lantai 2 (Shopee)';

    if (remainingCredits <= 18) {
      this.pushReminder({
        severity: 'warn',
        floor: job.targetPlatform as FloorId,
        speakerId,
        speakerName,
        title: `Sisa Kredit Flow Menipis (${remainingCredits} tersisa)`,
        message: `Kredit di pool Google Flow tinggal ${remainingCredits}. Sebaiknya isi ulang atau tambah akun cadangan sebelum lanjut batch besar.`,
        suggestedAction: {
          label: 'Isi Ulang Pool',
          endpoint: '/api/flow-accounts/recharge',
        },
      });
    } else if (!state.config.autoResetMemoryPerCycle) {
      this.pushReminder({
        severity: 'warn',
        floor: job.targetPlatform as FloorId,
        speakerId,
        speakerName,
        title: 'Pengingat: Auto-Reset Memory Mati',
        message: `Context window terus menumpuk (${state.metrics.peakContextWindowWithoutResetEstimate.toLocaleString()} tok). Aktifkan reset memory di Otak & Agen.`,
      });
    } else if (state.metrics.videosCompleted % 5 === 0 || state.metrics.videosCompleted === 1) {
      this.pushReminder({
        severity: 'info',
        floor: job.targetPlatform as FloorId,
        speakerId,
        speakerName,
        title: `Laporan ${floorLabel}: ${state.metrics.videosCompleted}/${state.config.targetVideosPerDay} Video`,
        message: `Video #${cycleNumber} (${product.productName}) beres dikirim ke ${chosenUploadAcc.handle}. Mau tonton hasilnya atau lanjut batch?`,
      });
    }

    state.activeFloor = null;
    officeStore.scheduleSave();
    this.broadcastState();
  }

  public pruneVideosNow(
    opts?: number | { maxKeep?: number; clearScreenshots?: boolean; keepConfigLimit?: boolean }
  ) {
    const state = officeStore.getState();
    const maxKeep = typeof opts === 'number' ? opts : opts?.maxKeep;
    const clearScreenshots = typeof opts === 'object' ? Boolean(opts?.clearScreenshots) : false;
    const keepConfigLimit = typeof opts === 'object' ? Boolean(opts?.keepConfigLimit) : false;

    if (!keepConfigLimit && typeof maxKeep === 'number' && Number.isFinite(maxKeep)) {
      state.config.maxSavedUploadedVideos = Math.max(0, Math.min(50, Math.round(maxKeep)));
    }
    const result = pruneStoredVideos(state, {
      overrideMaxKeep: maxKeep,
      clearScreenshots,
    });
    if (result.deletedFiles.length > 0) {
      const freedMb = (result.freedBytes / (1024 * 1024)).toFixed(1);
      this.emitEvent({
        type: 'state_sync',
        fromNode: 'manajer',
        color: '#0284c7',
        label: `[Storage] Dibersihkan ${result.deletedFiles.length} file (${freedMb} MB)`,
        detail: `Tersisa ${result.keptMp4Files.length} MP4 (aturan otomatis maks ${state.config.maxSavedUploadedVideos ?? 5}).`,
      });
    }
    officeStore.persistNow();
    this.broadcastState();
    return result;
  }

  private applyFlowCreditSnapshot(account: GoogleFlowAccount, snap: FlowCreditSnapshot) {
    if (typeof snap.credits === 'number') {
      account.realCreditsRemaining = snap.credits;
      if (snap.credits <= 0) {
        account.status = 'insufficient_credits';
        account.lastError = `Sisa 0 kredit Google Flow${snap.resetLabel ? ` (${snap.resetLabel})` : ''}`;
      } else if (snap.credits >= 30 && account.status === 'insufficient_credits') {
        account.status = 'active';
        account.lastError = null;
      }
    }
    if (snap.email) account.email = snap.email;
    if (snap.planTier) account.planTier = snap.planTier;
    if (snap.resetLabel) account.creditResetLabel = snap.resetLabel;
    account.creditCheckedAt = snap.checkedAt;
  }

  public async checkFlowAccountCreditsNow(accountId?: string) {
    const state = officeStore.getState();
    const account =
      (accountId ? state.flowAccounts.find((a) => a.id === accountId) : undefined) ??
      state.flowAccounts[0];
    if (!account) {
      throw new Error('Akun Google Flow tidak ditemukan.');
    }
    const profileId = resolveFlowProfileId(account, state.config);
    await closeProfileBrowser(profileId).catch(() => {});
    const snap = await checkGoogleFlowAccountCredits(account, state.config);
    this.applyFlowCreditSnapshot(account, snap);
    account.cookieHealth = 'valid';
    this.emitEvent({
      type: 'state_sync',
      fromNode: 'flow_pool',
      color: snap.credits !== null && snap.credits < 30 ? '#f59e0b' : '#10b981',
      label: `[Flow Kredit] ${account.label}: ${
        snap.credits !== null ? `${snap.credits} kredit tersisa` : 'Dicek'
      }`,
      detail: `${snap.email || account.email}${snap.resetLabel ? ` · ${snap.resetLabel}` : ''}`,
    });
    officeStore.persistNow();
    this.broadcastState();
    return { account, snapshot: snap };
  }

  /**
   * Shared delivery helper for Stage 3 and manual 1-click Telegram retries when an MP4 is already rendered.
   */
  private async executeTelegramDelivery(params: {
    state: OfficeRuntimeState;
    job: VideoJob;
    chosenUploadAcc: OfficeRuntimeState['uploadAccounts'][number];
    resolvedTg: ReturnType<OfficeOrchestrator['resolveTelegramDestination']>;
    mp4Path: string;
  }): Promise<TelegramSendResult> {
    const { state, job, chosenUploadAcc, resolvedTg, mp4Path } = params;
    const tgStart = Date.now();
    const tgSrv = state.mcpServers.find((s) => s.id === 'telegram-mcp');
    const hasTgMcpTool = tgSrv?.tools.some((t) => t.name === 'send_affiliate_video_telegram');
    const useAsDoc = (state.config.telegramSendAsDocument ?? resolvedTg.account?.sendAsDocument ?? true) !== false;
    let tgRes: TelegramSendResult;

    if (mcpClientManager.isConnected('telegram-mcp') && hasTgMcpTool) {
      if (resolvedTg.authMode === 'telegram_web') {
        const tgProfId = resolvedTg.account ? resolveTelegramProfileId(resolvedTg.account) : 'tg-acc-1';
        await closeProfileBrowser(tgProfId).catch(() => {});
      }
      officeStore.persistNow();
      const mcpTg = await mcpClientManager.callTool<TelegramSendResult & { ok?: boolean }>(
        'telegram-mcp',
        'send_affiliate_video_telegram',
        {
          telegramAccountId: resolvedTg.account?.id,
          chatId: resolvedTg.chatId,
          targetQuery: resolvedTg.targetQuery,
          topicId: resolvedTg.topicId,
          groupLabel: resolvedTg.label,
          accountHandle: chosenUploadAcc.handle,
          mp4FilePath: mp4Path,
          asDocument: useAsDoc,
          jobId: job.id,
          productName: job.productName,
          priceIdr: job.priceIdr,
          commissionPercent: job.commissionPercent,
          videoTitle: job.videoTitle,
          caption: job.caption,
          hashtags: job.hashtags.slice(0, 5),
          tiktokProductId: job.tiktokProductId,
          tiktokShowcaseTitle: job.tiktokShowcaseTitle,
          tiktokShopName: job.tiktokShopName,
          tiktokProductQuery: job.tiktokProductQuery || job.productName,
          productUrl: job.productUrl,
          durationSec: job.durationSec,
          batchIndex: job.batchIndex,
          batchTotal: job.batchTotal,
          skipStateWrite: true,
        },
        240_000
      );
      if (mcpTg.isError || !mcpTg.data?.messageId) {
        throw new TelegramDeliveryError(mcpTg.rawText || 'Telegram MCP gagal mengirim video.');
      }
      tgRes = mcpTg.data;
      this.bumpMcpMetric('telegram-mcp', Date.now() - tgStart);
    } else {
      tgRes = await deliverVideoToTelegramAccount({
        account: resolvedTg.account,
        fallbackBotToken: state.config.telegramBotToken,
        chatId: resolvedTg.chatId,
        targetQuery: resolvedTg.targetQuery,
        topicId: resolvedTg.topicId,
        groupLabel: resolvedTg.label,
        accountHandle: chosenUploadAcc.handle,
        mp4Path,
        job,
        asDocument: useAsDoc,
      });
      this.bumpMcpMetric('telegram-mcp', Date.now() - tgStart);
    }

    if (resolvedTg.account) {
      resolvedTg.account.sentToday += 1;
      resolvedTg.account.lastSentAt = new Date().toISOString();
      resolvedTg.account.lastError = null;
      resolvedTg.account.status = 'ready';
    }
    job.telegramChatId = tgRes.chatId;
    job.telegramTopicId = tgRes.topicId || null;
    job.telegramGroupLabel = resolvedTg.label || tgRes.chatId;
    job.telegramMessageId = tgRes.messageId;
    job.uploadPublishId = `tg-${tgRes.messageId}`;
    job.uploadRemoteStatus = 'SENT_TO_TELEGRAM';
    job.yellowBasketStatus = job.tiktokProductId ? 'attached' : 'draft_pending';
    job.yellowBasketDetail = tgRes.detail;
    this.appendJobLog(job, 'upload', 'success', `${tgRes.detail} (Msg ID: ${tgRes.messageId})`);
    return tgRes;
  }

  /**
   * Re-send an already rendered local MP4 job directly to its assigned Telegram destination
   * without re-generating the video in Google Flow.
   */
  public async resendJobToTelegram(jobId: string): Promise<{ job: VideoJob; result: TelegramSendResult }> {
    const state = officeStore.getState();
    const job = state.jobs.find((j) => j.id === jobId);
    if (!job) {
      throw new Error('JOB_NOT_FOUND');
    }

    const diskPath =
      (job.videoFilePath && fs.existsSync(job.videoFilePath) ? job.videoFilePath : '') ||
      (job.videoUrl?.startsWith('/api/videos/')
        ? path.resolve(process.cwd(), 'data', 'videos', path.basename(job.videoUrl))
        : '');
    if (!diskPath || !fs.existsSync(diskPath)) {
      throw new Error('File MP4 video belum tersimpan di disk untuk job ini.');
    }

    const chosenUploadAcc =
      (job.targetUploadAccountId
        ? state.uploadAccounts.find((a) => a.id === job.targetUploadAccountId)
        : undefined) ??
      (state.config.selectedUploadAccountId
        ? state.uploadAccounts.find((a) => a.id === state.config.selectedUploadAccountId)
        : undefined) ??
      state.uploadAccounts[0];
    if (!chosenUploadAcc) {
      throw new Error('Akun TikTok pengirim tidak ditemukan.');
    }

    const resolvedTg = this.resolveTelegramDestination(
      state,
      chosenUploadAcc,
      undefined,
      job.telegramAccountId || undefined
    );
    const wasCompleted = job.status === 'completed';

    try {
      const tgRes = await this.executeTelegramDelivery({
        state,
        job,
        chosenUploadAcc,
        resolvedTg,
        mp4Path: diskPath,
      });
      chosenUploadAcc.status = 'ready';
      chosenUploadAcc.uploadedToday += 1;
      chosenUploadAcc.lastUploadedAt = new Date().toISOString();
      job.videoFilePath = diskPath;
      job.status = 'completed';
      job.currentAgent = null;
      job.errorMessage = null;
      job.progressPercent = 100;
      job.progressStageLabel = `Selesai 100% · Terkirim ke Telegram (${resolvedTg.label || tgRes.chatId})`;
      job.completedAt = new Date().toISOString();
      if (!wasCompleted) {
        state.metrics.videosCompleted += 1;
      }
      officeStore.persistNow();
      this.broadcastState();
      return { job, result: tgRes };
    } catch (err) {
      chosenUploadAcc.status = 'ready';
      const msg = err instanceof Error ? err.message : String(err);
      if (resolvedTg.account) {
        resolvedTg.account.lastError = msg;
      }
      job.errorMessage = msg;
      job.progressStageLabel = 'Gagal: Kirim Ulang Telegram';
      officeStore.persistNow();
      this.broadcastState();
      throw err;
    }
  }
}

export const officeOrchestrator = new OfficeOrchestrator();
