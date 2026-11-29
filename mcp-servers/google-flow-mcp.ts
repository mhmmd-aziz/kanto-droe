import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod/v4';
import { notifyOfficeUi, readOfficeState, writeOfficeState } from './shared-state';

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
      'Generate video 10 detik dari prompt 12-panel. Otomatis merotasi akun saat mendeteksi insufficient_credits atau rate_limit_exceeded.',
    inputSchema: {
      productName: z.string(),
      storyboardPrompt: z.string(),
      simulateRateLimit: z.boolean().optional().default(false),
    },
  },
  async ({ productName, storyboardPrompt, simulateRateLimit }) => {
    const state = readOfficeState();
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

    const active = state.flowAccounts.find((a) => a.status === 'active' && a.usedToday < a.dailyLimit);
    if (!active) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: 'insufficient_credits',
              message: 'Seluruh akun Google Flow di pool telah mencapai batas kredit harian.',
            }),
          },
        ],
      };
    }

    active.usedToday += 1;
    active.lastUsedAt = new Date().toISOString();
    if (active.usedToday >= active.dailyLimit) {
      active.status = 'insufficient_credits';
      active.lastError = 'Kuota harian habis setelah render ini';
    }
    writeOfficeState(state);

    await notifyOfficeUi({
      type: rotatedFrom ? 'account_rotate' : 'packet_transfer',
      fromNode: 'editor',
      toNode: 'flow_pool',
      color: rotatedFrom ? '#f59e0b' : '#a855f7',
      label: rotatedFrom
        ? `MCP Auto-Rotate (${rotatedFrom} -> ${active.label}) untuk ${productName}`
        : `MCP Google Flow Render 10s (${active.label})`,
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ok: true,
              videoAssetId: `flow-vid-${Date.now().toString(36)}`,
              durationSec: 10,
              accountUsed: active.label,
              rotatedFrom,
              remainingOnAccount: Math.max(0, active.dailyLimit - active.usedToday),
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
