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
  VideoJob,
  VideoJobLog,
  WorkerNodeId,
} from '../shared/types';
import { calculateTokenCostUsd } from '../shared/models';
import { officeStore } from './store';
import { callLiveLlmIfConfigured } from './liveLlm';
import { createInitialMetrics } from './defaults';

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

  public startBatch(count?: number) {
    const state = officeStore.getState();
    const targetCount = count ?? state.config.targetVideosPerDay;
    if (this.loopRunning) {
      state.isPaused = false;
      state.activeBatchRemaining += targetCount;
      this.broadcastState();
      return;
    }

    this.stopRequested = false;
    state.isRunningBatch = true;
    state.isPaused = false;
    state.activeBatchRemaining = targetCount;
    this.emitEvent({
      type: 'batch_status',
      label: `Memulai batch produksi ${targetCount} video (10s)`,
      detail: `Mode: ${state.config.executionMode === 'live_api' ? 'Live API' : 'Simulasi Arsitektur'} · Speed ${state.config.simSpeed}x`,
    });
    this.broadcastState();
    void this.runLoop();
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
    state.isPaused = false;
    state.isRunningBatch = false;
    state.activeBatchRemaining = 0;
    state.activeJobId = null;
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
    state.isRunningBatch = false;
    state.isPaused = false;
    state.activeBatchRemaining = 0;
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

    try {
      while (!this.stopRequested) {
        const state = officeStore.getState();
        if (state.activeBatchRemaining <= 0) break;

        state.activeBatchRemaining -= 1;
        await this.executeSingleVideoCycle();

        if (this.stopRequested) break;
        await this.delay(1400);
      }
    } finally {
      const state = officeStore.getState();
      this.loopRunning = false;
      state.isRunningBatch = false;
      state.activeJobId = null;
      (Object.keys(state.agents) as AgentId[]).forEach((id) => {
        state.agents[id].status = 'idle';
      });
      officeStore.persistNow();
      this.broadcastState();
    }
  }

  private pickProduct(cycleNum: number): ProductSeed {
    const catalog = officeStore.getState().productCatalog;
    return catalog[(cycleNum - 1) % catalog.length];
  }

  private findOrRotateFlowAccount(job: VideoJob): { account: GoogleFlowAccount | null; rotated: boolean } {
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

    // Occasional simulated rate_limit_exceeded on heavy load
    const activePool = state.flowAccounts.filter((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
    if (activePool.length > 1 && Math.random() < 0.14) {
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

  public async executeSingleVideoCycle() {
    const state = officeStore.getState();
    const cycleNumber = state.metrics.videosCompleted + state.metrics.videosFailed + 1;
    const product = this.pickProduct(cycleNumber);

    const job: VideoJob = {
      id: uid('vid'),
      cycleNumber,
      productName: product.productName,
      category: product.category,
      sourcePlatform: product.sourcePlatform,
      targetPlatform: cycleNumber % 2 === 0 ? 'shopee' : 'tiktok',
      priceIdr: product.priceIdr,
      commissionPercent: product.commissionPercent,
      trendScore: product.trendScore,
      status: 'analyzing',
      currentAgent: 'analisis',
      generationAttempts: 0,
      revisionLoops: 0,
      flowAccountUsed: null,
      uploadAccountUsed: null,
      uploadDelaySec: 0,
      durationSec: state.config.videoDurationSec,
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
    // STAGE 1: AGEN ANALISIS (Shopee / TikTok MCP) ~3,000 - 5,000 tokens
    // =========================================================================
    this.setAgentStatus('analisis', 'mcp_call', `[${floorLabel}] Ambil tren: ${product.productName}`, 1200);
    this.emitEvent({
      type: 'packet_transfer',
      floor: job.targetPlatform,
      fromNode: 'mcp_rack',
      toNode: 'analisis',
      fromWorkerId: 'mcp_rack',
      toWorkerId: wId('analisis'),
      color: '#0d9488',
      label: `[${floorLabel}] MCP -> Analisis: ${product.productName}`,
      jobId: job.id,
    });
    this.bumpMcpMetric('shopee-tiktok-mcp', randInt(190, 320));
    await this.delay(1900);
    if (this.stopRequested) return;

    let analisisTokens = randInt(state.agents.analisis.tokenRangeMin, state.agents.analisis.tokenRangeMax);
    if (state.config.executionMode === 'live_api') {
      const liveRes = await callLiveLlmIfConfigured({
        modelId: state.agents.analisis.modelId,
        systemPrompt: state.agents.analisis.systemPrompt,
        userPrompt: `Analisis produk affiliate: ${product.productName} (Harga Rp${product.priceIdr}, Komisi ${product.commissionPercent}%, Poin: ${product.sellingPoints.join(', ')}). Berikan ringkasan hook & target audiens 3 kalimat.`,
        geminiApiKey: state.config.geminiApiKey,
        anthropicApiKey: state.config.anthropicApiKey,
      });
      if (liveRes?.usedLiveApi) {
        analisisTokens = Math.max(2400, liveRes.totalTokens);
        this.appendJobLog(job, 'analisis', 'success', `Live API (${state.agents.analisis.modelId}) selesai`, liveRes.text.slice(0, 220));
      } else if (liveRes?.providerError) {
        this.appendJobLog(job, 'analisis', 'warn', `Fallback simulasi (${liveRes.providerError})`);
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
    // STAGE 2: AGEN EDITOR + SKILL + GOOGLE FLOW MCP ~6,000 - 10,000 tokens
    // =========================================================================
    job.status = 'scripting';
    job.currentAgent = 'editor';
    const skillsLoaded = state.skills.filter((s) => state.agents.editor.skillIds.includes(s.id));
    const skillTokenWeight = skillsLoaded.reduce((acc, s) => acc + s.tokenFootprint, 0);

    this.setAgentStatus(
      'editor',
      'working',
      `Muat ${skillsLoaded.length} skill & racik 12-panel storyboard`,
      skillTokenWeight
    );
    await this.delay(2200);
    if (this.stopRequested) return;

    let storyboard = this.generateMock12Panels(product);
    let editorTokens = randInt(state.agents.editor.tokenRangeMin, state.agents.editor.tokenRangeMax);

    if (state.config.executionMode === 'live_api') {
      const skillText = skillsLoaded.map((s) => s.content).join('\n\n');
      const liveRes = await callLiveLlmIfConfigured({
        modelId: state.agents.editor.modelId,
        systemPrompt: `${state.agents.editor.systemPrompt}\n\n${skillText}`,
        userPrompt: `Buat 12 panel storyboard video 10 detik untuk ${product.productName}. Format JSON array [{"panel":1,"timeRange":"0.0s-0.8s","visualPrompt":"...","camera":"...","dialogue":"...","subtitleLine":"..."}].`,
        geminiApiKey: state.config.geminiApiKey,
        anthropicApiKey: state.config.anthropicApiKey,
      });
      if (liveRes?.usedLiveApi) {
        editorTokens = Math.max(4800, liveRes.totalTokens);
        try {
          const jsonMatch = liveRes.text.match(/\[[\s\S]*\]/);
          if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]) as StoryboardPanel[];
            if (Array.isArray(parsed) && parsed.length >= 6) {
              storyboard = parsed.slice(0, 12);
            }
          }
        } catch {
          // Keep structured fallback storyboard while recording live token cost
        }
        this.appendJobLog(job, 'editor', 'success', `Live API (${state.agents.editor.modelId}) meracik 12-panel prompt`);
      } else if (liveRes?.providerError) {
        this.appendJobLog(job, 'editor', 'warn', `Live API fallback (${liveRes.providerError})`);
      }
    }

    job.storyboard = storyboard;
    this.appendJobLog(
      job,
      'editor',
      'info',
      `Storyboard 12 panel & line-by-line subtitle selesai (${skillsLoaded.length} skill dimuat).`
    );

    // Call Google Flow MCP with Account Pool Rotation + Retry on distortion
    job.status = 'generating_video';
    this.setAgentStatus('editor', 'mcp_call', `Render Google Flow 10s (Pool Rotation)`);

    const maxAttempts = 2;
    let flowSuccess = false;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      job.generationAttempts = attempt;
      const { account } = this.findOrRotateFlowAccount(job);

      if (!account) {
        job.status = 'failed';
        job.errorMessage = 'Semua akun di pool Google Flow kehabisan kredit harian!';
        state.metrics.videosFailed += 1;
        this.appendJobLog(job, 'mcp', 'error', job.errorMessage);
        this.emitEvent({
          type: 'flow_retry',
          fromNode: 'flow_pool',
          toNode: 'manajer',
          color: '#ef4444',
          label: 'Pool Google Flow Habis! Tambah/reset akun di Admin Panel',
          jobId: job.id,
        });
        this.setAgentStatus('editor', 'error', 'Pool Kredit Flow Habis');
        state.activeBatchRemaining = 0;
        state.isRunningBatch = false;
        officeStore.persistNow();
        this.broadcastState();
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

        // Revision loop token bump (20-30%)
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
          `Google Flow render 10s berhasil via ${account.label} (Sisa kredit akun: ${Math.max(
            0,
            account.dailyLimit - account.usedToday
          )}/${account.dailyLimit}).`
        );
        break;
      }
    }

    if (!flowSuccess) {
      // Attempt 2 always completes unless pool exhausted earlier
      this.appendJobLog(job, 'mcp', 'success', `Retry render #2 berhasil via ${job.flowAccountUsed}.`);
    }

    job.tokens.editor = editorTokens;
    state.agents.editor.tokensUsedToday += editorTokens;
    state.agents.editor.currentContextTokens += Math.max(0, editorTokens - skillTokenWeight);
    state.agents.editor.cyclesCompletedToday += 1;
    state.metrics.tokensByAgent.editor += editorTokens;
    this.setAgentStatus('editor', 'idle', 'Video 10s siap di-upload');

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
    // STAGE 3: AGEN UPLOAD + ANTI-SHADOWBAN JITTER ~1,200 - 1,800 tokens
    // =========================================================================
    job.status = 'uploading';
    job.currentAgent = 'upload';
    const uploadTokens = randInt(state.agents.upload.tokenRangeMin, state.agents.upload.tokenRangeMax);
    const platformAccounts = state.uploadAccounts.filter(
      (a) => a.enabled && a.platform === job.targetPlatform
    );
    const chosenUploadAcc =
      platformAccounts.sort((a, b) => a.uploadedToday - b.uploadedToday)[0] ??
      state.uploadAccounts.find((a) => a.enabled) ??
      state.uploadAccounts[0];

    const jitterSec = state.config.antiShadowbanEnabled
      ? randInt(chosenUploadAcc.minDelaySec, chosenUploadAcc.maxDelaySec)
      : 0;
    job.uploadDelaySec = jitterSec;
    job.uploadAccountUsed = `${chosenUploadAcc.platform.toUpperCase()} (${chosenUploadAcc.handle})`;

    if (state.config.antiShadowbanEnabled) {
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
      await this.delay(1600);
      if (this.stopRequested) return;
    }

    job.status = 'uploading';
    this.setAgentStatus('upload', 'mcp_call', `Posting ke ${chosenUploadAcc.handle}`);
    job.caption = `Jangan skip kalau butuh ${product.productName.toLowerCase()}! Lagi promo Rp${product.priceIdr.toLocaleString('id-ID')} di keranjang 👇`;
    job.hashtags = ['#racuntiktok', '#shopeeaffiliate', '#affiliatemarketing', `#${product.category.split(' ')[0].toLowerCase()}`];

    this.emitEvent({
      type: 'packet_transfer',
      fromNode: 'upload',
      toNode: 'mcp_rack',
      color: '#10b981',
      label: `Upload ke ${chosenUploadAcc.platform.toUpperCase()} · ${chosenUploadAcc.handle}`,
      jobId: job.id,
    });
    this.bumpMcpMetric('affiliate-upload-mcp', randInt(480, 820));
    await this.delay(1400);
    if (this.stopRequested) return;

    chosenUploadAcc.status = 'ready';
    chosenUploadAcc.uploadedToday += 1;
    chosenUploadAcc.lastUploadedAt = new Date().toISOString();

    job.tokens.upload = uploadTokens;
    state.agents.upload.tokensUsedToday += uploadTokens;
    state.agents.upload.cyclesCompletedToday += 1;
    state.metrics.tokensByAgent.upload += uploadTokens;
    this.appendJobLog(
      job,
      'upload',
      'success',
      `Terupload ke ${job.uploadAccountUsed} setelah random delay ${jitterSec}s (${uploadTokens.toLocaleString()} tok).`
    );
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
}

export const officeOrchestrator = new OfficeOrchestrator();
