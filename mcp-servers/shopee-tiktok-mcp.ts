import fs from 'fs';
import path from 'path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod/v4';
import { notifyOfficeUi, readOfficeState } from './shared-state';
import { getBrowserProfileStatus, resolveTiktokProfileId } from '../server/providers/browserSession';
import { detectSkillForProduct, extractDimensionsCm, normalizeDimensionsCm } from '../server/skillDesigner';
import {
  deduplicateProductCatalog,
  researchRealTikTokProducts,
  TiktokResearchError,
} from '../server/providers/tiktokResearcher';
import type { ProductSeed } from '../shared/types';
import { writeOfficeState } from './shared-state';

const PRODUCTS_ASSET_DIR = path.resolve(process.cwd(), 'data', 'assets', 'products');

function ensureProductsDir() {
  if (!fs.existsSync(PRODUCTS_ASSET_DIR)) {
    fs.mkdirSync(PRODUCTS_ASSET_DIR, { recursive: true });
  }
}

function extractMetaTag(html: string, key: string): string | null {
  const rx = new RegExp(
    `<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`,
    'i'
  );
  const rxRev = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`,
    'i'
  );
  const m = html.match(rx) || html.match(rxRev);
  return m?.[1]?.trim() || null;
}

async function fetchTikTokUrlMetadata(url: string): Promise<{
  title?: string;
  description?: string;
  imageUrl?: string;
  downloadedImagePath?: string;
  downloadedImagePublicUrl?: string;
  priceIdr?: number;
  dimensionsCm?: string;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const resp = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8',
      },
    });
    if (!resp.ok) return {};
    const html = await resp.text();
    const rawTitle =
      extractMetaTag(html, 'og:title') ||
      html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ||
      undefined;
    const title = rawTitle
      ?.replace(/\s*\|\s*TikTok.*$/i, '')
      .replace(/\s*on TikTok$/i, '')
      .trim();
    const description =
      extractMetaTag(html, 'og:description') || extractMetaTag(html, 'description') || undefined;
    const ogImage = extractMetaTag(html, 'og:image') || undefined;

    const fullText = `${title ?? ''} ${description ?? ''}`;
    const priceMatch = fullText.match(/Rp\s?([\d.]{4,12})/i);
    const parsedPrice = priceMatch ? Number(priceMatch[1].replace(/\./g, '')) : undefined;
    const dimensionsCm = extractDimensionsCm(fullText);

    let downloadedImagePath: string | undefined;
    let downloadedImagePublicUrl: string | undefined;

    if (ogImage && /^https?:\/\//i.test(ogImage)) {
      try {
        const imgResp = await fetch(ogImage, { redirect: 'follow', signal: controller.signal });
        const ct = (imgResp.headers.get('content-type') || '').toLowerCase();
        if (imgResp.ok && ct.startsWith('image/')) {
          const buf = Buffer.from(await imgResp.arrayBuffer());
          if (buf.length > 4000) {
            ensureProductsDir();
            const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
            const fileName = `tt-prod-${Date.now().toString(36)}.${ext}`;
            downloadedImagePath = path.join(PRODUCTS_ASSET_DIR, fileName);
            fs.writeFileSync(downloadedImagePath, buf);
            downloadedImagePublicUrl = `/api/assets/products/${fileName}`;
          }
        }
      } catch {
        // Non-fatal if image download blocked
      }
    }

    return {
      title,
      description,
      imageUrl: ogImage,
      downloadedImagePath,
      downloadedImagePublicUrl,
      priceIdr: parsedPrice && Number.isFinite(parsedPrice) && parsedPrice >= 1000 ? parsedPrice : undefined,
      dimensionsCm,
    };
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

const server = new McpServer({
  name: 'shopee-tiktok-trends-mcp',
  version: '1.0.0',
});

server.registerTool(
  'fetch_trending_affiliate_products',
  {
    description: 'Ambil daftar produk affiliate viral dari katalog TikTok & Shopee dengan skor tren tertinggi.',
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

server.registerTool(
  'analyze_tiktok_product',
  {
    description:
      'Analisis produk di TikTok terlebih dahulu (dari URL TikTok/Showcase atau kata kunci katalog), tentukan skill Furniture vs Produk Bebas, serta ekstrak ukuran cm & foto produk bila tersedia.',
    inputSchema: {
      productId: z.string().optional(),
      productName: z.string(),
      tiktokShowcaseTitle: z.string().optional(),
      category: z.string().optional(),
      productUrl: z.string().optional(),
      dimensionsCm: z.string().optional(),
      priceIdr: z.number().optional(),
      sellingPoints: z.array(z.string()).optional(),
      skillType: z.enum(['auto', 'furniture', 'bebas']).optional(),
      hasProductImage: z.boolean().optional(),
    },
  },
  async (args) => {
    const state = readOfficeState();
    let resolvedName = args.productName;
    let resolvedCategory = args.category || 'Affiliate TikTok';
    let resolvedPrice = args.priceIdr || 99000;
    const resolvedPoints = [...(args.sellingPoints || [])];
    let resolvedDimensions = normalizeDimensionsCm(
      args.dimensionsCm ||
        extractDimensionsCm(`${args.productName} ${args.tiktokShowcaseTitle ?? ''} ${resolvedPoints.join(' ')}`)
    );
    let scrapedUrlMeta: Awaited<ReturnType<typeof fetchTikTokUrlMetadata>> = {};

    if (args.productUrl && /^https?:\/\//i.test(args.productUrl.trim())) {
      scrapedUrlMeta = await fetchTikTokUrlMetadata(args.productUrl.trim());
      if (scrapedUrlMeta.title && (!resolvedName || resolvedName.startsWith('http'))) {
        resolvedName = scrapedUrlMeta.title;
      }
      if (scrapedUrlMeta.priceIdr) {
        resolvedPrice = scrapedUrlMeta.priceIdr;
      }
      if (scrapedUrlMeta.dimensionsCm && !resolvedDimensions) {
        resolvedDimensions = normalizeDimensionsCm(scrapedUrlMeta.dimensionsCm);
      }
      if (scrapedUrlMeta.description) {
        resolvedPoints.unshift(scrapedUrlMeta.description.slice(0, 75));
      }
    }

    const tempProduct: ProductSeed = {
      id: args.productId || 'temp',
      productName: resolvedName,
      tiktokShowcaseTitle: args.tiktokShowcaseTitle,
      category: resolvedCategory,
      sourcePlatform: 'tiktok',
      priceIdr: resolvedPrice,
      commissionPercent: 15,
      trendScore: 95,
      sellingPoints: resolvedPoints.length ? resolvedPoints : ['Kualitas kokoh', 'Promo TikTok Shop'],
      skillType: args.skillType ?? state.config.preferredSkillType ?? 'auto',
      dimensionsCm: resolvedDimensions,
    };

    const recommendedSkill = detectSkillForProduct(
      tempProduct,
      args.skillType ?? state.config.preferredSkillType ?? 'auto'
    );
    const isFurniture = recommendedSkill === 'prompt-affliate-furniture';
    if (isFurniture && resolvedDimensions && !resolvedPoints.some((pt) => /\bcm\b/i.test(pt))) {
      resolvedPoints.unshift(`Ukuran detail ${resolvedDimensions}`);
    }

    const analysis = {
      ok: true,
      analyzedSource: args.productUrl ? 'tiktok_url_live_fetch' : 'tiktok_trend_catalog',
      productName: resolvedName,
      category: isFurniture && !args.category ? 'Furniture & Perlengkapan Rumah' : resolvedCategory,
      priceIdr: resolvedPrice,
      dimensionsCm: resolvedDimensions,
      sellingPoints: (resolvedPoints.length ? resolvedPoints : tempProduct.sellingPoints).slice(0, 4),
      recommendedSkill,
      tiktokProductQuery: resolvedName.split(/\s+/).slice(0, 4).join(' '),
      downloadedProductImagePath:
        !args.hasProductImage ? scrapedUrlMeta.downloadedImagePath : undefined,
      downloadedProductImageUrl:
        !args.hasProductImage ? scrapedUrlMeta.downloadedImagePublicUrl : undefined,
      hookAngle: isFurniture
        ? 'Masalah ruangan berantakan & sempit -> langsung rapi hemat tempat'
        : 'Masalah harian bikin ribet -> solusi praktis cepat terasa',
    };

    return {
      content: [{ type: 'text', text: JSON.stringify(analysis, null, 2) }],
    };
  }
);

server.registerTool(
  'discover_real_tiktok_products',
  {
    description:
      'Riset produk REAL langsung dari TikTok (Etalase Studio, Affiliate Marketplace, Pencarian Viral & Creative Center ID), unduh foto produk asli, dan nilai potensi lakunya.',
    inputSchema: {
      niche: z.string().optional(),
      limit: z.number().int().min(1).max(25).default(6),
      skipNotify: z.boolean().optional().default(false),
    },
  },
  async ({ niche, limit, skipNotify }) => {
    const state = readOfficeState();
    const tiktokAccs = state.uploadAccounts.filter((a) => a.enabled && a.platform === 'tiktok');
    const chosenAcc =
      tiktokAccs.find((a) => a.id === state.config.selectedUploadAccountId) ?? tiktokAccs[0];
    const acc =
      (chosenAcc && getBrowserProfileStatus(resolveTiktokProfileId(chosenAcc, state.config)).tiktokLoggedIn
        ? chosenAcc
        : tiktokAccs.find((a) => getBrowserProfileStatus(resolveTiktokProfileId(a, state.config)).tiktokLoggedIn)) ??
      chosenAcc ??
      state.uploadAccounts[0];
    if (!acc) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({ error: 'no_account', message: 'Belum ada akun TikTok di konfigurasi.' }),
          },
        ],
      };
    }

    try {
      const completedJobs = state.jobs.filter((j) => j.status === 'completed');
      const existingNames = completedJobs.map((j) => j.productName);
      const promotedProductIds = completedJobs
        .map((j) => j.tiktokProductId || '')
        .filter(Boolean);
      const snapshots = state.productSnapshots ?? {};
      const rotationStep = state.researchCursor ?? 0;

      const res = await researchRealTikTokProducts({
        account: acc,
        config: state.config,
        niche,
        existingProductNames: existingNames,
        promotedProductIds,
        lastTopProductIds: state.lastTopProductIds ?? [],
        productSnapshots: snapshots,
        rotationStep,
        limit,
      });

      const nonSamples = state.productCatalog.filter((p) => p.researchSource !== 'sample');
      const samples = state.productCatalog.filter((p) => p.researchSource === 'sample');
      state.productCatalog = deduplicateProductCatalog([...res.products, ...nonSamples, ...samples], state.jobs).slice(0, 120);
      state.productSnapshots = snapshots;
      state.researchCursor = rotationStep + 1;
      state.lastTopProductIds = res.products
        .slice(0, 6)
        .map((p) => p.tiktokProductId || '')
        .filter(Boolean);
      state.config.lastResearchedAt = new Date().toISOString();
      state.config.lastResearchSummary = `${res.products.length} produk asli dari ${res.sourceSummary}`;
      if (typeof niche === 'string') {
        state.config.preferredResearchNiche = niche.trim();
      }
      writeOfficeState(state);

      if (!skipNotify) {
        await notifyOfficeUi({
          type: 'packet_transfer',
          fromNode: 'mcp_rack',
          toNode: 'analisis',
          color: '#06b6d4',
          label: `Riset TikTok Real: ${res.products.length} produk berpotensi laku ditemukan`,
        });
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
      };
    } catch (err) {
      const rErr = err instanceof TiktokResearchError ? err : null;
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: rErr?.code ?? 'research_failed',
              message: err instanceof Error ? err.message : String(err),
            }),
          },
        ],
      };
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
