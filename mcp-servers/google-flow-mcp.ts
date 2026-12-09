import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod/v4';
import { notifyOfficeUi, readOfficeState, reportJobProgress, writeOfficeState } from './shared-state';
import { generateRealVideo, type FlowCreditSnapshot, VideoGenerationError } from '../server/providers/videoGenerator';
import type { OfficeConfig, VideoJob } from '../shared/types';

const server = new McpServer({
  name: 'google-flow-pool-mcp',
  version: '1.0.0',
});

server.registerTool(
  'check_pool_credits',
  {
    description: 'Cek kapasitas kredit tersisa pada seluruh akun Google Flow di pool rotasi.',
    inputSchema: {},
  },
  async () => {
    const state = readOfficeState();
    const summary = state.flowAccounts.map((a) => ({
      id: a.id,
      label: a.label,
      status: a.status,
      remaining: Math.max(0, a.dailyLimit - a.usedToday),
      dailyLimit: a.dailyLimit,
    }));
    const totalRemaining = summary.reduce((acc, a) => acc + (a.status === 'active' ? a.remaining : 0), 0);

    return {
      content: [{ type: 'text', text: JSON.stringify({ totalRemaining, accounts: summary }, null, 2) }],
    };
  }
);

server.registerTool(
  'generate_10s_video',
  {
    description:
      'Generate video 9:16 lewat Google Flow / Veo dan merotasi akun saat kredit habis atau rate limit.',
    inputSchema: {
      productName: z.string(),
      storyboardPrompt: z.string(),
      jobId: z.string().optional(),
      accountId: z.string().optional(),
      promptCanvas1: z.string().optional(),
      modelImagePath: z.string().optional(),
      productImagePath: z.string().optional(),
      dimensionsCm: z.string().optional(),
      videoEngine: z.enum(['simulation', 'google_veo_api', 'google_flow_browser']).optional(),
      veoModel: z.string().optional(),
      videoDurationSec: z.number().optional(),
      sharedBrowserProfile: z.boolean().optional(),
      geminiApiKey: z.string().optional(),
      defaultModelImagePath: z.string().optional(),
      skipNotify: z.boolean().optional().default(false),
      simulateRateLimit: z.boolean().optional().default(false),
    },
  },
  async ({
    productName,
    storyboardPrompt,
    jobId,
    accountId,
    promptCanvas1,
    modelImagePath,
    productImagePath,
    dimensionsCm,
    videoEngine,
    veoModel,
    videoDurationSec,
    sharedBrowserProfile,
    geminiApiKey,
    defaultModelImagePath,
    skipNotify,
    simulateRateLimit,
  }) => {
    const state = readOfficeState();
    const effectiveConfig: OfficeConfig = {
      ...state.config,
      videoEngine: videoEngine ?? state.config.videoEngine,
      veoModel: (veoModel as OfficeConfig['veoModel']) || state.config.veoModel,
      videoDurationSec: videoDurationSec ?? state.config.videoDurationSec ?? 10,
      sharedBrowserProfile: sharedBrowserProfile ?? state.config.sharedBrowserProfile,
      geminiApiKey: geminiApiKey || state.config.geminiApiKey,
      defaultModelImagePath: defaultModelImagePath || state.config.defaultModelImagePath,
    };
    let rotatedFrom: string | null = null;

    if (simulateRateLimit) {
      const current = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
      if (current) {
        current.status = 'rate_limited';
        current.lastError = 'rate_limit_exceeded';
        current.rotationsToday += 1;
        rotatedFrom = current.label;
      }
    }

    for (const acc of state.flowAccounts) {
      if (acc.status === 'active' && acc.usedToday >= acc.dailyLimit) {
        acc.status = 'insufficient_credits';
        acc.lastError = 'insufficient_credits';
        acc.rotationsToday += 1;
        rotatedFrom = acc.label;
      }
    }

    const active =
      (accountId
        ? state.flowAccounts.find(
            (a) => a.id === accountId && a.status === 'active' && a.usedToday < a.dailyLimit
          )
        : undefined) ?? state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);

    if (!active) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: 'insufficient_credits',
              retryable: true,
              message: 'Seluruh akun Google Flow di pool telah mencapai batas kredit harian.',
            }),
          },
        ],
      };
    }

    let videoFilePath: string | null = null;
    let videoUrl: string | null = null;
    let durationSec = 10;
    let providerLabel = `Google Flow Pool (${active.label})`;

    if (effectiveConfig.videoEngine !== 'simulation') {
      const targetJobId = jobId || `mcp-${Date.now().toString(36)}`;
      const syntheticJob: VideoJob = {
        id: targetJobId,
        cycleNumber: state.metrics.videosCompleted + 1,
        productName,
        category: 'Affiliate',
        sourcePlatform: 'tiktok',
        targetPlatform: 'tiktok',
        priceIdr: 99000,
        commissionPercent: 10,
        trendScore: 90,
        dimensionsCm,
        modelImagePath,
        productImagePath,
        promptCanvas1: promptCanvas1 || storyboardPrompt,
        status: 'generating_video',
        currentAgent: 'editor',
        generationAttempts: 1,
        revisionLoops: 0,
        flowAccountUsed: active.label,
        uploadAccountUsed: null,
        uploadDelaySec: 0,
        durationSec: effectiveConfig.videoDurationSec || 10,
        videoUrl: null,
        videoFilePath: null,
        videoProviderUsed: null,
        uploadPublishId: null,
        uploadRemoteStatus: null,
        tokens: { analisis: 0, editor: 0, upload: 0, manajer: 0, total: 0 },
        costUsd: 0,
        storyboard: [
          {
            panel: 1,
            timeRange: '0.0s-8.0s',
            visualPrompt: storyboardPrompt,
            camera: 'Studio 9:16',
            dialogue: productName,
            subtitleLine: productName.toUpperCase(),
          },
        ],
        caption: productName,
        hashtags: ['#tiktokaffiliate'],
        errorMessage: null,
        createdAt: new Date().toISOString(),
        completedAt: null,
        logs: [],
      };

      let latestCreditSnap: FlowCreditSnapshot | null = null;
      try {
        const res = await generateRealVideo({
          job: syntheticJob,
          account: active,
          config: effectiveConfig,
          isStopped: () => false,
          onProgress: (percent, label) => {
            void reportJobProgress({ jobId: targetJobId, percent, label });
          },
          onCreditSnapshot: (snap) => {
            latestCreditSnap = snap;
          },
        });
        videoFilePath = res.filePath;
        videoUrl = res.publicUrl;
        durationSec = res.durationSec;
        providerLabel = res.providerLabel;
      } catch (err) {
        const videoErr = err instanceof VideoGenerationError ? err : null;
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: videoErr?.code ?? 'generation_failed',
                retryable: videoErr?.retryableWithPoolRotation ?? false,
                accountId: active.id,
                creditSnapshot: latestCreditSnap,
                message: err instanceof Error ? err.message : String(err),
              }),
            },
          ],
        };
      }

      if (!videoFilePath || !videoUrl) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: 'generation_failed',
                retryable: false,
                accountId: active.id,
                creditSnapshot: latestCreditSnap,
                message: `Render Google Flow (${active.label}) belum menghasilkan file MP4 valid.`,
              }),
            },
          ],
        };
      }

      // Persist credit snapshot when running standalone via MCP
      if (latestCreditSnap && !skipNotify) {
        const freshState = readOfficeState();
        const freshAcc = freshState.flowAccounts.find((a) => a.id === active.id);
        if (freshAcc) {
          freshAcc.realCreditsRemaining = (latestCreditSnap as FlowCreditSnapshot).credits;
          if ((latestCreditSnap as FlowCreditSnapshot).email) freshAcc.email = (latestCreditSnap as FlowCreditSnapshot).email!;
          if ((latestCreditSnap as FlowCreditSnapshot).planTier) freshAcc.planTier = (latestCreditSnap as FlowCreditSnapshot).planTier;
          if ((latestCreditSnap as FlowCreditSnapshot).resetLabel) freshAcc.creditResetLabel = (latestCreditSnap as FlowCreditSnapshot).resetLabel;
          freshAcc.creditCheckedAt = (latestCreditSnap as FlowCreditSnapshot).checkedAt;
          writeOfficeState(freshState);
        }
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                ok: true,
                videoAssetId: `flow-vid-${Date.now().toString(36)}`,
                videoFilePath,
                videoUrl,
                providerLabel,
                durationSec,
                accountId: active.id,
                accountUsed: active.label,
                creditSnapshot: latestCreditSnap,
                rotatedFrom,
                remainingOnAccount: Math.max(0, active.dailyLimit - (active.usedToday + 1)),
                promptDigestLength: storyboardPrompt.length,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    const nextUsedToday = active.usedToday + 1;
    if (!skipNotify) {
      const freshState = readOfficeState();
      const freshAcc = freshState.flowAccounts.find((a) => a.id === active.id);
      if (freshAcc) {
        freshAcc.usedToday += 1;
        freshAcc.lastUsedAt = new Date().toISOString();
        if (freshAcc.usedToday >= freshAcc.dailyLimit) {
          freshAcc.status = 'insufficient_credits';
          freshAcc.lastError = 'Kuota harian habis setelah render ini';
        }
        writeOfficeState(freshState);
      }
    }

    if (!skipNotify) {
      await notifyOfficeUi({
        type: rotatedFrom ? 'account_rotate' : 'packet_transfer',
        fromNode: 'editor',
        toNode: 'flow_pool',
        color: rotatedFrom ? '#f59e0b' : '#a855f7',
        label: rotatedFrom
          ? `MCP Auto-Rotate (${rotatedFrom} -> ${active.label}) untuk ${productName}`
          : `MCP Google Flow Render (${active.label})`,
      });
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              videoAssetId: `flow-vid-${Date.now().toString(36)}`,
              videoFilePath,
              videoUrl,
              providerLabel,
              durationSec,
              accountId: active.id,
              accountUsed: active.label,
              rotatedFrom,
              remainingOnAccount: Math.max(0, active.dailyLimit - nextUsedToday),
              promptDigestLength: storyboardPrompt.length,
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

server.registerTool(
  'rotate_flow_account',
  {
    description: 'Rotasi manual sesi/cookie akun Google Flow ke akun cadangan berikutnya.',
    inputSchema: {
      reason: z.string().default('rate_limit_exceeded'),
    },
  },
  async ({ reason }) => {
    const state = readOfficeState();
    const current = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
    if (current) {
      current.status = 'cooldown';
      current.lastError = reason;
      current.rotationsToday += 1;
    }
    const next = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
    writeOfficeState(state);

    await notifyOfficeUi({
      type: 'account_rotate',
      fromNode: 'flow_pool',
      toNode: 'editor',
      color: '#f59e0b',
      label: `MCP Rotate Flow: ${current?.label ?? 'none'} -> ${next?.label ?? 'exhausted'}`,
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ rotatedFrom: current?.label ?? null, activeAccount: next ?? null }, null, 2),
        },
      ],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
