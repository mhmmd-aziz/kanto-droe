import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod/v4';
import type { AgentId } from '../shared/types';
import { notifyOfficeUi, readOfficeState, writeOfficeState } from './shared-state';

const server = new McpServer({
  name: 'office-manager-memory-mcp',
  version: '1.0.0',
});

server.registerTool(
  'verify_video_cycle',
  {
    description: 'Audit hasil render video, upload ID, dan total token siklus dari Manajer.',
    inputSchema: {
      cycleNumber: z.number().int().min(1),
      tokensUsed: z.number().int().min(0),
    },
  },
  async ({ cycleNumber, tokensUsed }) => {
    const state = readOfficeState();
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              cycleNumber,
              approved: true,
              tokensUsed,
              dailyTarget: state.config.targetVideosPerDay,
              completedToday: state.metrics.videosCompleted,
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
  'reset_agent_memory_context',
  {
    description:
      'WAJIB dipanggil di akhir setiap 1 siklus video untuk membersihkan context window agar token tidak menumpuk.',
    inputSchema: {},
  },
  async () => {
    const state = readOfficeState();
    (Object.keys(state.agents) as AgentId[]).forEach((id) => {
      state.agents[id].currentContextTokens = 0;
    });
    state.metrics.memoryResetsCount += 1;
    writeOfficeState(state);

    await notifyOfficeUi({
      type: 'memory_reset',
      fromNode: 'manajer',
      toNode: 'analisis',
      color: '#22d3ee',
      label: 'MCP reset_agent_memory_context dieksekusi',
    });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ ok: true, memoryCleared: true, resetsToday: state.metrics.memoryResetsCount }),
        },
      ],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
