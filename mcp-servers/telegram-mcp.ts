import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod/v4';
import { notifyOfficeUi, readOfficeState, reportJobProgress, writeOfficeState } from './shared-state';
import {
  deliverVideoToTelegramAccount,
  discoverTelegramGroups,
  discoverTelegramWebChats,
  TelegramDeliveryError,
  testTelegramDestination,
  testTelegramWebDestination,
} from '../server/providers/telegramSender';
import { getBrowserProfileStatus, resolveTelegramProfileId } from '../server/providers/browserSession';
import type { TelegramAccount, VideoJob } from '../shared/types';

const server = new McpServer({
  name: 'telegram-affiliate-mcp',
  version: '1.0.0',
});

function pickTelegramAccount(state: ReturnType<typeof readOfficeState>, explicitId?: string): TelegramAccount | undefined {
  const accounts = state.telegramAccounts ?? [];
  if (explicitId?.trim()) {
    const match = accounts.find((a) => a.id === explicitId.trim());
    if (match) return match;
  }
  if (state.config.selectedTelegramAccountId) {
    const sel = accounts.find((a) => a.id === state.config.selectedTelegramAccountId);
    if (sel && sel.enabled) return sel;
  }
  return accounts.find((a) => a.enabled) ?? accounts[0];
}

server.registerTool(
  'list_telegram_accounts',
  {
    description: 'Daftar semua akun Telegram (Chrome QR Web / Bot Token) dan daftar grup tujuan di KANTOR AI.',
    inputSchema: {},
  },
  async () => {
    const state = readOfficeState();
    const accounts = (state.telegramAccounts ?? []).map((acc) => {
      const pId = resolveTelegramProfileId(acc);
      const prof = getBrowserProfileStatus(pId);
      return {
        id: acc.id,
        label: acc.label,
        authMode: acc.authMode,
        enabled: acc.enabled,
        defaultTarget: acc.defaultTarget,
        hasBotToken: Boolean(acc.botToken),
        botTokenHint: acc.botToken ? `••••${acc.botToken.slice(-4)}` : null,
        chromeLoggedIn: Boolean(prof.telegramLoggedIn),
        sentToday: acc.sentToday,
        status: acc.status,
      };
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              selectedTelegramAccountId: state.config.selectedTelegramAccountId || null,
              accounts,
              groups: state.telegramGroups ?? [],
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
  'discover_telegram_targets',
  {
    description: 'Deteksi daftar grup/chat Telegram otomatis dari sesi Chrome Telegram Web (scan QR) atau Bot Token (@BotFather).',
    inputSchema: {
      telegramAccountId: z.string().optional(),
      botToken: z.string().optional(),
    },
  },
  async ({ telegramAccountId, botToken }) => {
    try {
      const state = readOfficeState();
      const acc = pickTelegramAccount(state, telegramAccountId);
      const token =
        botToken && !botToken.startsWith('••••')
          ? botToken.trim()
          : acc?.botToken?.trim() || state.config.telegramBotToken?.trim() || '';

      if (acc?.authMode === 'bot_token' || (!acc && token)) {
        const res = await discoverTelegramGroups(token);
        return {
          content: [{ type: 'text', text: JSON.stringify({ ok: true, authMode: 'bot_token', ...res }, null, 2) }],
        };
      }

      const profileId = acc ? resolveTelegramProfileId(acc) : 'tg-acc-1';
      const res = await discoverTelegramWebChats(profileId, acc?.id);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ ok: true, authMode: 'telegram_web', botUsername: res.accountName, groups: res.groups }, null, 2),
          },
        ],
      };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
      };
    }
  }
);

server.registerTool(
  'test_telegram_connection',
  {
    description: 'Kirim pesan tes koneksi ke grup/chat Telegram untuk akun Telegram terpilih.',
    inputSchema: {
      telegramAccountId: z.string().optional(),
      chatId: z.string().optional(),
      topicId: z.string().optional(),
    },
  },
  async ({ telegramAccountId, chatId, topicId }) => {
    try {
      const state = readOfficeState();
      const acc = pickTelegramAccount(state, telegramAccountId);
      const target = chatId?.trim() || acc?.defaultTarget?.trim() || 'Saved Messages';

      if (acc?.authMode === 'bot_token' || (!acc && state.config.telegramBotToken?.trim())) {
        const token = acc?.botToken?.trim() || state.config.telegramBotToken?.trim() || '';
        const res = await testTelegramDestination({
          botToken: token,
          chatId: target,
          topicId: topicId?.trim() || acc?.defaultTopicId,
        });
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, authMode: 'bot_token', ...res }, null, 2) }] };
      }

      const profileId = acc ? resolveTelegramProfileId(acc) : 'tg-acc-1';
      const res = await testTelegramWebDestination({ profileId, targetQuery: target });
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, authMode: 'telegram_web', ...res }, null, 2) }] };
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
      };
    }
  }
);

server.registerTool(
  'send_affiliate_video_telegram',
  {
    description:
      'Kirim video MP4 resolusi tertinggi + paket salin Judul/Caption/Hashtag + panduan lengkap Keranjang Kuning ke Grup/Chat Telegram via Chrome Telegram Web atau Bot API.',
    inputSchema: {
      telegramAccountId: z.string().optional(),
      chatId: z.string().optional(),
      targetQuery: z.string().optional(),
      topicId: z.string().optional(),
      groupLabel: z.string().optional(),
      accountHandle: z.string(),
      mp4FilePath: z.string(),
      asDocument: z.boolean().optional(),
      jobId: z.string().optional(),
      productName: z.string(),
      priceIdr: z.number().optional().default(0),
      commissionPercent: z.number().optional().default(10),
      videoTitle: z.string().optional(),
      caption: z.string(),
      hashtags: z.array(z.string()).optional(),
      tiktokProductId: z.string().optional(),
      tiktokShowcaseTitle: z.string().optional(),
      tiktokShopName: z.string().optional(),
      tiktokProductQuery: z.string().optional(),
      productUrl: z.string().optional(),
      durationSec: z.number().optional().default(10),
      batchIndex: z.number().int().optional(),
      batchTotal: z.number().int().optional(),
      skipStateWrite: z.boolean().optional().default(false),
    },
  },
  async ({
    telegramAccountId,
    chatId,
    targetQuery,
    topicId,
    groupLabel,
    accountHandle,
    mp4FilePath,
    asDocument,
    jobId,
    productName,
    priceIdr,
    commissionPercent,
    videoTitle,
    caption,
    hashtags,
    tiktokProductId,
    tiktokShowcaseTitle,
    tiktokShopName,
    tiktokProductQuery,
    productUrl,
    durationSec,
    batchIndex,
    batchTotal,
    skipStateWrite,
  }) => {
    const state = readOfficeState();
    const acc = pickTelegramAccount(state, telegramAccountId);

    if (jobId) {
      await reportJobProgress({
        jobId,
        percent: 84,
        label: `Mengirim video via Telegram MCP (${acc?.label || 'Telegram'})...`,
      });
    }

    const syntheticJob: VideoJob = {
      id: jobId || `mcp-tg-${Date.now().toString(36)}`,
      cycleNumber: batchIndex ?? 0,
      batchIndex,
      batchTotal,
      productName,
      category: 'TikTok Affiliate',
      sourcePlatform: 'tiktok',
      targetPlatform: 'tiktok',
      priceIdr: priceIdr ?? 0,
      commissionPercent: commissionPercent ?? 10,
      trendScore: 99,
      productUrl,
      tiktokProductId,
      tiktokShowcaseTitle,
      tiktokShopName,
      tiktokProductQuery,
      videoTitle,
      progressPercent: 85,
      status: 'uploading',
      currentAgent: 'upload',
      generationAttempts: 1,
      revisionLoops: 0,
      flowAccountUsed: null,
      uploadAccountUsed: accountHandle,
      uploadDelaySec: 0,
      durationSec: durationSec ?? 10,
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
      const result = await deliverVideoToTelegramAccount({
        account: acc,
        fallbackBotToken: state.config.telegramBotToken,
        chatId,
        targetQuery,
        topicId,
        groupLabel,
        accountHandle,
        mp4Path: mp4FilePath,
        job: syntheticJob,
        asDocument: asDocument ?? (state.config.telegramSendAsDocument ?? true),
      });

      if (!skipStateWrite) {
        const fresh = readOfficeState();
        const freshAcc = acc ? fresh.telegramAccounts?.find((x) => x.id === acc.id) : undefined;
        if (freshAcc) {
          freshAcc.sentToday += 1;
          freshAcc.lastSentAt = new Date().toISOString();
          freshAcc.lastError = null;
          freshAcc.status = 'ready';
          writeOfficeState(fresh);
        }
        await notifyOfficeUi({
          type: 'upload_jitter',
          fromNode: 'upload',
          toNode: 'mcp_rack',
          color: '#0ea5e9',
          label: `MCP Telegram (${acc?.label || 'Telegram'}) · Terkirim`,
        });
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                ok: true,
                telegramAccountId: acc?.id || null,
                telegramAccountLabel: acc?.label || null,
                authMode: acc?.authMode || (state.config.telegramBotToken ? 'bot_token' : 'telegram_web'),
                ...result,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (err) {
      const msg = err instanceof TelegramDeliveryError || err instanceof Error ? err.message : String(err);
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
      };
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
