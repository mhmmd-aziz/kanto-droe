import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod/v4';
import { notifyOfficeUi, readOfficeState, reportJobProgress, writeOfficeState } from './shared-state';
import { uploadRealToTikTok, TiktokUploadError } from '../server/providers/tiktokUploader';
import type { OfficeConfig, VideoJob } from '../shared/types';

const server = new McpServer({
  name: 'affiliate-upload-guard-mcp',
  version: '1.0.0',
});

server.registerTool(
  'check_shadowban_cooldown',
  {
    description: 'Hitung random delay jitter yang aman sebelum upload ke TikTok atau Shopee Video.',
    inputSchema: {
      platform: z.enum(['tiktok', 'shopee']),
    },
  },
  async ({ platform }) => {
    const state = readOfficeState();
    const candidate = state.uploadAccounts
      .filter((a) => a.enabled && a.platform === platform)
      .sort((a, b) => a.uploadedToday - b.uploadedToday)[0];

    if (!candidate) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Tidak ada akun ${platform} yang aktif.` }],
      };
    }

    const jitterDelaySec =
      Math.floor(Math.random() * (candidate.maxDelaySec - candidate.minDelaySec + 1)) + candidate.minDelaySec;

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              accountId: candidate.id,
              handle: candidate.handle,
              recommendedRandomDelaySec: jitterDelaySec,
              uploadedToday: candidate.uploadedToday,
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
  'upload_affiliate_video',
  {
    description: 'Upload video MP4 affiliate ke TikTok (nyata via Open API / TikTok Studio, atau simulasi jika mode simulasi).',
    inputSchema: {
      platform: z.enum(['tiktok', 'shopee']),
      videoAssetId: z.string(),
      accountId: z.string().optional(),
      mp4FilePath: z.string().optional(),
      productName: z.string().optional(),
      videoTitle: z.string().optional(),
      tiktokProductId: z.string().optional(),
      tiktokShowcaseTitle: z.string().optional(),
      tiktokProductQuery: z.string().optional(),
      requireYellowBasket: z.boolean().optional(),
      hashtags: z.array(z.string()).optional(),
      caption: z.string(),
      tiktokUploadEngine: z.enum(['simulation', 'tiktok_open_api', 'tiktok_studio_browser']).optional(),
      tiktokPublishMode: z.enum(['draft', 'publish']).optional(),
      tiktokPrivacyLevel: z.enum(['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY']).optional(),
      tiktokAccessToken: z.string().optional(),
      sharedBrowserProfile: z.boolean().optional(),
      skipNotify: z.boolean().optional().default(false),
    },
  },
  async ({
    platform,
    videoAssetId,
    accountId,
    mp4FilePath,
    productName,
    videoTitle,
    tiktokProductId,
    tiktokShowcaseTitle,
    tiktokProductQuery,
    requireYellowBasket,
    hashtags,
    caption,
    tiktokUploadEngine,
    tiktokPublishMode,
    tiktokPrivacyLevel,
    tiktokAccessToken,
    sharedBrowserProfile,
    skipNotify,
  }) => {
    const state = readOfficeState();
    const effectiveConfig: OfficeConfig = {
      ...state.config,
      tiktokUploadEngine: tiktokUploadEngine ?? state.config.tiktokUploadEngine,
      tiktokPublishMode: tiktokPublishMode ?? state.config.tiktokPublishMode,
      tiktokPrivacyLevel: tiktokPrivacyLevel ?? state.config.tiktokPrivacyLevel,
      tiktokAccessToken: tiktokAccessToken || state.config.tiktokAccessToken,
      sharedBrowserProfile: sharedBrowserProfile ?? state.config.sharedBrowserProfile,
      requireYellowBasket: requireYellowBasket ?? state.config.requireYellowBasket,
    };
    const candidate =
      (accountId
        ? state.uploadAccounts.find((a) => a.id === accountId && a.enabled && a.platform === platform)
        : undefined) ??
      state.uploadAccounts
        .filter((a) => a.enabled && a.platform === platform)
        .sort((a, b) => a.uploadedToday - b.uploadedToday)[0];

    if (!candidate) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({ error: 'missing_config', message: `Akun upload ${platform} tidak tersedia.` }),
          },
        ],
      };
    }

    const delaySec =
      Math.floor(Math.random() * (candidate.maxDelaySec - candidate.minDelaySec + 1)) + candidate.minDelaySec;

    let publishId = `up-${Date.now().toString(36)}`;
    let remoteStatus = 'SIMULATED';
    let detail = `Simulasi upload ${platform.toUpperCase()} (${candidate.handle})`;
    let yellowBasketStatus: string | undefined;
    let yellowBasketDetail: string | undefined;

    if (platform === 'tiktok' && effectiveConfig.tiktokUploadEngine !== 'simulation') {
      if (!mp4FilePath) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: 'missing_video_file',
                message: 'mp4FilePath wajib diisi untuk upload TikTok nyata.',
              }),
            },
          ],
        };
      }
      const syntheticJob: VideoJob = {
        id: videoAssetId,
        cycleNumber: state.metrics.videosCompleted + 1,
        productName: productName || 'Affiliate Product',
        category: 'Affiliate',
        sourcePlatform: 'tiktok',
        targetPlatform: 'tiktok',
        priceIdr: 99000,
        commissionPercent: 10,
        trendScore: 90,
        tiktokProductId,
        tiktokShowcaseTitle,
        tiktokProductQuery: tiktokProductQuery || productName,
        requireYellowBasket: effectiveConfig.requireYellowBasket,
        videoTitle,
        status: 'uploading',
        currentAgent: 'upload',
        generationAttempts: 1,
        revisionLoops: 0,
        flowAccountUsed: null,
        uploadAccountUsed: candidate.handle,
        uploadDelaySec: delaySec,
        durationSec: 10,
        videoUrl: null,
        videoFilePath: mp4FilePath,
        videoProviderUsed: null,
        uploadPublishId: null,
        uploadRemoteStatus: null,
        tokens: { analisis: 0, editor: 0, upload: 0, manajer: 0, total: 0 },
        costUsd: 0,
        storyboard: [],
        caption,
        hashtags: hashtags?.length ? hashtags.slice(0, 5) : ['#RacunTikTok', '#TikTokShop'],
        errorMessage: null,
        createdAt: new Date().toISOString(),
        completedAt: null,
        logs: [],
      };
      try {
        const upRes = await uploadRealToTikTok({
          job: syntheticJob,
          account: candidate,
          config: effectiveConfig,
          onProgress: (percent, label) => {
            void reportJobProgress({ jobId: videoAssetId, percent, label });
          },
        });
        publishId = upRes.publishId;
        remoteStatus = upRes.remoteStatus;
        detail = upRes.detail;
        yellowBasketStatus = upRes.yellowBasketStatus;
        yellowBasketDetail = upRes.yellowBasketDetail;
      } catch (err) {
        const upErr = err instanceof TiktokUploadError ? err : null;
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                error: upErr?.code ?? 'upload_failed',
                message: err instanceof Error ? err.message : String(err),
              }),
            },
          ],
        };
      }
    }

    if (!skipNotify) {
      const freshState = readOfficeState();
      const freshCandidate = freshState.uploadAccounts.find((a) => a.id === candidate.id);
      if (freshCandidate) {
        freshCandidate.uploadedToday += 1;
        freshCandidate.lastUploadedAt = new Date().toISOString();
        writeOfficeState(freshState);
      }
    }

    if (!skipNotify) {
      await notifyOfficeUi({
        type: 'upload_jitter',
        fromNode: 'upload',
        toNode: 'upload_gate',
        color: '#10b981',
        label: `MCP Upload ${platform.toUpperCase()} (${candidate.handle}) · ${remoteStatus}`,
      });
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              publishId,
              uploadId: publishId,
              remoteStatus,
              detail,
              yellowBasketStatus,
              yellowBasketDetail,
              videoAssetId,
              accountId: candidate.id,
              handle: candidate.handle,
              appliedJitterDelaySec: delaySec,
              captionPreview: caption.slice(0, 80),
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
