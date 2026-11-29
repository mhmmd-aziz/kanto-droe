import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod/v4';
import { notifyOfficeUi, readOfficeState } from './shared-state';

const server = new McpServer({
  name: 'shopee-tiktok-trends-mcp',
  version: '1.0.0',
});

server.registerTool(
  'fetch_trending_affiliate_products',
  {
    description: 'Ambil daftar produk affiliate viral dari katalog Shopee & TikTok dengan skor tren tertinggi.',
    inputSchema: {
      platform: z.enum(['shopee', 'tiktok', 'all']).default('all'),
      limit: z.number().int().min(1).max(30).default(5),
    },
  },
  async ({ platform, limit }) => {
    const state = readOfficeState();
    const filtered = state.productCatalog
      .filter((p) => platform === 'all' || p.sourcePlatform === platform)
      .sort((a, b) => b.trendScore - a.trendScore)
      .slice(0, limit);

    await notifyOfficeUi({
      type: 'packet_transfer',
      fromNode: 'mcp_rack',
      toNode: 'analisis',
      color: '#06b6d4',
      label: `MCP fetch_trending_affiliate_products (${filtered.length} produk)`,
    });

    return {
      content: [{ type: 'text', text: JSON.stringify({ products: filtered }, null, 2) }],
    };
  }
);

server.registerTool(
  'get_product_specs',
  {
    description: 'Ambil detail spesifikasi, harga, komisi, dan selling points dari ID produk tertentu.',
    inputSchema: {
      productId: z.string().min(1),
    },
  },
  async ({ productId }) => {
    const state = readOfficeState();
    const product = state.productCatalog.find((p) => p.id === productId);
    if (!product) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Produk ${productId} tidak ditemukan.` }],
      };
    }

    return {
      content: [{ type: 'text', text: JSON.stringify(product, null, 2) }],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
