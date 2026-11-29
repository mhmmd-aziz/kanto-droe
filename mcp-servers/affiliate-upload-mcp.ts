import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod/v4';
import { notifyOfficeUi, readOfficeState, writeOfficeState } from './shared-state';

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
    description: 'Jadwalkan upload video affiliate 10s dengan random delay anti-shadowban.',
    inputSchema: {
      platform: z.enum(['tiktok', 'shopee']),
      videoAssetId: z.string(),
      caption: z.string(),
    },
  },
  async ({ platform, videoAssetId, caption }) => {
    const state = readOfficeState();
    const candidate = state.uploadAccounts
      .filter((a) => a.enabled && a.platform === platform)
      .sort((a, b) => a.uploadedToday - b.uploadedToday)[0];

    if (!candidate) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Akun upload ${platform} tidak tersedia.` }],
      };
    }

    const delaySec =
      Math.floor(Math.random() * (candidate.maxDelaySec - candidate.minDelaySec + 1)) + candidate.minDelaySec;

    candidate.uploadedToday += 1;
    candidate.lastUploadedAt = new Date().toISOString();
    writeOfficeState(state);

    await notifyOfficeUi({
      type: 'upload_jitter',
      fromNode: 'upload',
      toNode: 'upload_gate',
      color: '#10b981',
      label: `MCP Upload ${platform.toUpperCase()} (${candidate.handle}) · Jitter ${delaySec}s`,
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              uploadId: `up-${Date.now().toString(36)}`,
              videoAssetId,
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
