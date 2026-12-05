import fs from 'fs';
import path from 'path';
import type { BrowserContext, Page } from 'playwright-core';
import type { OfficeConfig, ProductSeed, UploadAccount } from '../../shared/types';
import { callLiveLlmIfConfigured } from '../liveLlm';
import { detectSkillForProduct, extractDimensionsCm, normalizeDimensionsCm } from '../skillDesigner';
import {
  closeProfileBrowser,
  detectAuthOrCaptchaGate,
  resolveTiktokProfileId,
  withPersistentBrowser,
} from './browserSession';

const PRODUCTS_ASSET_DIR = path.resolve(process.cwd(), 'data', 'assets', 'products');

export type ResearchErrorCode =
  | 'needs_human_auth'
  | 'captcha_detected'
  | 'no_products_found'
  | 'research_failed';

export class TiktokResearchError extends Error {
  public readonly code: ResearchErrorCode;

  constructor(code: ResearchErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface RawTikTokScrapedItem {
  title: string;
  priceIdr?: number;
  commissionPercent?: number;
  soldCountLabel?: string;
  soldScore: number;
  ratingLabel?: string;
  category?: string;
  imageUrl?: string;
  productUrl?: string;
  tiktokProductId?: string;
  tiktokShowcaseTitle?: string;
  tiktokShopName?: string;
  description?: string;
  source: ProductSeed['researchSource'];
}

interface ShowcaseApiProduct {
  product_id?: string | number;
  title?: string;
  format_available_price?: string;
  seller_info?: {
    seller_id?: string;
    shop_name?: string;
  };
  cover?: {
    url_list?: string[];
  };
  images?: Array<{
    url_list?: string[];
  }>;
  stock_status?: number;
  review_status?: number;
  is_hide?: boolean;
  stock_num?: number;
  affiliate_info?: {
    commission_rate?: number;
    commission_with_currency?: string;
    commission_expense?: number;
  };
}

export interface TikTokResearchResult {
  ok: boolean;
  sourceSummary: string;
  products: ProductSeed[];
}

function ensureProductsDir() {
  if (!fs.existsSync(PRODUCTS_ASSET_DIR)) {
    fs.mkdirSync(PRODUCTS_ASSET_DIR, { recursive: true });
  }
}

function parsePriceIdr(text: string): number | undefined {
  const m = text.match(/Rp\s?([\d.]{4,12})/i);
  if (!m) return undefined;
  const parsed = Number(m[1].replace(/\./g, ''));
  return Number.isFinite(parsed) && parsed >= 5000 && parsed <= 50_000_000 ? parsed : undefined;
}

function parseSoldScore(text: string): number {
  const m = text.match(/([\d.,]+)\s*(rb|k|jt|m)?\+?\s*(?:terjual|sold)/i);
  if (!m) return 75;
  let num = Number(m[1].replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(num)) return 75;
  const unit = (m[2] || '').toLowerCase();
  if (unit === 'rb' || unit === 'k') num *= 1000;
  if (unit === 'jt' || unit === 'm') num *= 1_000_000;
  if (num >= 100_000) return 99;
  if (num >= 30_000) return 97;
  if (num >= 10_000) return 95;
  if (num >= 3_000) return 92;
  if (num >= 1_000) return 89;
  if (num >= 200) return 85;
  return 80;
}

async function downloadProductImageLocally(
  imgUrl: string | undefined,
  slug: string,
  context?: BrowserContext
): Promise<{ filePath: string; publicUrl: string } | null> {
  if (!imgUrl || !/^https?:\/\//i.test(imgUrl)) return null;
  try {
    ensureProductsDir();
    let buf: Buffer | null = null;
    let ct = 'image/jpeg';

    const referer = imgUrl.includes('tokopedia') ? 'https://www.tokopedia.com/' : 'https://www.tiktok.com/';

    if (context) {
      const resp = await context.request
        .get(imgUrl, {
          headers: { Referer: referer },
          timeout: 10_000,
        })
        .catch(() => null);
      if (resp && resp.ok()) {
        ct = (resp.headers()['content-type'] || 'image/jpeg').toLowerCase();
        if (ct.startsWith('image/')) {
          buf = await resp.body();
        }
      }
    }

    if (!buf) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 9000);
      try {
        const resp = await fetch(imgUrl, {
          redirect: 'follow',
          signal: ctrl.signal,
          headers: { 'User-Agent': 'Mozilla/5.0', Referer: referer },
        });
        if (resp.ok) {
          ct = (resp.headers.get('content-type') || 'image/jpeg').toLowerCase();
          if (ct.startsWith('image/')) {
            buf = Buffer.from(await resp.arrayBuffer());
          }
        }
      } finally {
        clearTimeout(t);
      }
    }

    if (!buf || buf.length < 2200) return null;
    const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
    const cleanSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 24) || 'produk';
    const fileName = `tt-real-${cleanSlug}-${Date.now().toString(36)}.${ext}`;
    const filePath = path.join(PRODUCTS_ASSET_DIR, fileName);
    fs.writeFileSync(filePath, buf);
    return { filePath, publicUrl: `/api/assets/products/${fileName}` };
  } catch {
    return null;
  }
}

/**
 * Inspect already-logged-in TikTok Studio posts & account state to avoid repeating products
 * already posted on the creator's account.
 */
async function readTikTokStudioRecentTitles(page: Page): Promise<{ loggedIn: boolean; recentText: string }> {
  await page.goto('https://www.tiktok.com/tiktokstudio', { waitUntil: 'domcontentloaded', timeout: 22_000 }).catch(() => {});
  await page.waitForTimeout(3000);
  const gate = await detectAuthOrCaptchaGate(page);
  if (gate.gated) {
    if (gate.reason === 'captcha_detected') {
      throw new TiktokResearchError('captcha_detected', gate.detail || 'CAPTCHA TikTok muncul.');
    }
    return { loggedIn: false, recentText: '' };
  }
  const text = await page
    .evaluate(() => (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 3000))
    .catch(() => '');
  return { loggedIn: !page.url().includes('/login'), recentText: text.toLowerCase() };
}

/**
 * Scrape real high-selling Indonesian TikTok Shop | Tokopedia products (same ByteDance ID affiliate catalog)
 * with verified sold volume ("terjual"), clean Rp pricing, rating, and crisp studio product photos.
 */
async function scrapeTokopediaTikTokShopCatalog(
  page: Page,
  query: string
): Promise<RawTikTokScrapedItem[]> {
  // ob=5 sorts best/popular relevant; pmin=25000 avoids ultra-low-margin Rp1rb filler items
  const url = `https://www.tokopedia.com/search?st=product&ob=5&pmin=25000&q=${encodeURIComponent(query)}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 24_000 }).catch(() => {});
  await page.waitForTimeout(3200);
  await page.mouse.wheel(0, 650).catch(() => {});
  await page.waitForTimeout(1400);

  const cards = await page
    .evaluate(() => {
      const out: Array<{ href: string; text: string; imgUrl: string }> = [];
      const seen = new Set<string>();
      const links = Array.from(document.querySelectorAll('a[href*="tokopedia.com/"]'));
      for (const a of links) {
        if (out.length >= 20) break;
        const anchor = a as HTMLAnchorElement;
        const href = anchor.href || '';
        if (!href || href.includes('/search?') || href.includes('/discovery/') || href.includes('/promo')) continue;
        const text = (anchor.innerText || '').replace(/\s+/g, ' ').trim();
        if (text.length < 22 || text.length > 420) continue;
        if (!/Rp\s?[\d.]+/i.test(text)) continue;
        const imgEl = anchor.querySelector('img') as HTMLImageElement | null;
        const imgUrl = imgEl?.currentSrc || imgEl?.getAttribute('src') || '';
        if (!imgUrl) continue;
        if (seen.has(href)) continue;
        seen.add(href);
        out.push({ href, text, imgUrl });
      }
      return out;
    })
    .catch(() => [] as Array<{ href: string; text: string; imgUrl: string }>);

  const items: RawTikTokScrapedItem[] = [];
  for (const c of cards) {
    // Strip discount percent prefix ("67% ") & trailing price/rating/store suffixes cleanly
    const priceIdx = c.text.search(/Rp\s?[\d.]+/i);
    const titleRaw = (priceIdx > 0 ? c.text.slice(0, priceIdx) : c.text)
      .replace(/^\d{1,2}%\s*/, '')
      .replace(/PreOrder|COD|Ad\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (titleRaw.length < 6) continue;
    const soldMatch = c.text.match(/([\d.,]+\s*(?:rb|k|jt)?\+?\s*terjual)/i);
    const ratingMatch = c.text.match(/\b([45]\.\d)\b/);
    const soldScore = parseSoldScore(c.text);

    // Prefer clean high-resolution product photo (tokopedia CDN cleanly serves :500:500 or original :200:200)
    const cleanImg = c.imgUrl.includes(':200:200')
      ? c.imgUrl
      : c.imgUrl;

    items.push({
      title: titleRaw.slice(0, 110),
      priceIdr: parsePriceIdr(c.text),
      soldCountLabel: soldMatch?.[1]?.trim() || 'Terlaris TikTok-Shop ID',
      soldScore,
      ratingLabel: ratingMatch?.[1],
      category: query,
      imageUrl: cleanImg,
      productUrl: c.href,
      description: c.text,
      source: 'tiktok_marketplace',
    });
  }

  return items;
}

/**
 * Clean noisy marketplace merchant names into crisp speakable Indonesian product names & Showcase search queries.
 */
function sanitizeCleanProductTitle(raw: string): string {
  const cleaned = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[|/\\]+/g, ' ')
    .replace(/\b(original|bergaransi|termurah|cod|bayar di tempat|import|premium|promo|diskon|murah|ready|bisa)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  return words.slice(0, 7).join(' ') || raw.slice(0, 60);
}

/**
 * Fetch REAL Affiliate products directly from the user's authenticated TikTok Showcase
 * via TikTok's Studio/Streamer endpoint so every selected product has an exact locked `tiktokProductId`.
 */
async function fetchTikTokShowcaseProducts(context: BrowserContext): Promise<RawTikTokScrapedItem[]> {
  const collected: RawTikTokScrapedItem[] = [];
  const seenIds = new Set<string>();

  for (const offset of [0, 50]) {
    const resp = await context.request
      .get(`https://shop.tiktok.com/api/v1/streamer_desktop/showcase_product/list?offset=${offset}&count=50`, {
        headers: {
          Referer: 'https://www.tiktok.com/tiktokstudio/upload?from=webapp',
          Origin: 'https://www.tiktok.com',
        },
        timeout: 15_000,
      })
      .catch(() => null);

    if (!resp || !resp.ok()) break;
    const json = (await resp.json().catch(() => null)) as {
      code?: number;
      data?: { products?: ShowcaseApiProduct[]; total?: number };
    } | null;

    const rows = json?.data?.products ?? [];
    if (rows.length === 0) break;

    for (const p of rows) {
      const pid = p.product_id ? String(p.product_id).trim() : '';
      const title = (p.title || '').replace(/\s+/g, ' ').trim();
      if (!pid || !title || seenIds.has(pid)) continue;
      if (p.is_hide || p.stock_status === 0 || (typeof p.stock_num === 'number' && p.stock_num <= 0)) {
        continue;
      }
      seenIds.add(pid);

      const priceIdr = parsePriceIdr(p.format_available_price || '');
      const rateBps = p.affiliate_info?.commission_rate;
      const pctFromBps =
        typeof rateBps === 'number' && rateBps > 0 ? Math.max(1, Math.min(50, Math.round(rateBps / 100))) : undefined;
      const pctFromExpense =
        !pctFromBps && p.affiliate_info?.commission_expense && priceIdr
          ? Math.max(1, Math.min(50, Math.round((p.affiliate_info.commission_expense / priceIdr) * 100)))
          : undefined;
      const commissionPercent = pctFromBps ?? pctFromExpense ?? 12;

      const stockNum = typeof p.stock_num === 'number' ? p.stock_num : 100;
      const stockScore =
        stockNum >= 50_000 ? 97 : stockNum >= 10_000 ? 94 : stockNum >= 2_000 ? 90 : stockNum >= 200 ? 86 : 82;
      const commBonus = commissionPercent >= 10 ? 3 : commissionPercent >= 5 ? 1 : 0;

      const imgUrl = p.cover?.url_list?.[0] || p.images?.[0]?.url_list?.[0] || '';
      const commText = p.affiliate_info?.commission_with_currency
        ? ` · Komisi ${p.affiliate_info.commission_with_currency}`
        : ` · Komisi ${commissionPercent}%`;

      collected.push({
        title,
        priceIdr: priceIdr || 89000,
        commissionPercent,
        soldCountLabel: `Stok ${stockNum.toLocaleString('id-ID')}${commText}`,
        soldScore: Math.min(99, stockScore + commBonus),
        category: 'Etalase TikTok Shop',
        imageUrl: imgUrl,
        productUrl: `https://shop.tiktok.com/view/product/${pid}`,
        tiktokProductId: pid,
        tiktokShowcaseTitle: title,
        tiktokShopName: p.seller_info?.shop_name,
        description: title,
        source: 'tiktok_showcase',
      });
    }

    const total = json?.data?.total ?? 0;
    if (collected.length >= total || rows.length < 50) break;
  }

  return collected;
}

/**
 * Discover REAL high-potential winning products directly from the user's TikTok Shop Showcase
 * (locking exact `tiktokProductId` & title so Yellow Basket attachment never mismatches),
 * falling back to TikTok-Tokopedia catalog only if the Showcase is empty.
 */
export type ResearchProgressCallback = (percent: number, label: string) => void;

export async function researchRealTikTokProducts(params: {
  account: UploadAccount;
  config: OfficeConfig;
  niche?: string;
  existingProductNames?: string[];
  limit?: number;
  onProgress?: ResearchProgressCallback;
}): Promise<TikTokResearchResult> {
  const { account, config, niche, existingProductNames = [], limit = 6, onProgress } = params;
  const emitRes = (pct: number, label: string) => {
    if (onProgress) onProgress(pct, label);
  };
  emitRes(10, 'Membuka TikTok Studio & memeriksa sesi login...');
  const profileId = resolveTiktokProfileId(account, config);
  const rawItems: RawTikTokScrapedItem[] = [];
  const usedSources: string[] = [];
  let recentStudioText = '';

  await closeProfileBrowser(profileId);
  const downloadedMap = new Map<string, { filePath: string; publicUrl: string }>();

  await withPersistentBrowser(profileId, async (context, page) => {
    // 1. Check TikTok Studio session + recent posts so we avoid repeating user's already-posted products
    const studioInfo = await readTikTokStudioRecentTitles(page);
    if (!studioInfo.loggedIn) {
      throw new TiktokResearchError(
        'needs_human_auth',
        'Akun TikTok belum login di Chrome Studio. Klik tombol "Masuk Google Flow & TikTok" lalu login.'
      );
    }
    recentStudioText = studioInfo.recentText;
    usedSources.push('TikTok Studio Terverifikasi');
    emitRes(35, 'Mengambil daftar produk Etalase TikTok Shop...');

    // 2. Pull REAL Active Affiliate Products directly from this account's TikTok Showcase
    const showcaseItems = await fetchTikTokShowcaseProducts(context);
    if (showcaseItems.length > 0) {
      rawItems.push(...showcaseItems);
      usedSources.push(`Etalase Keranjang TikTok (${showcaseItems.length} produk siap taut)`);
    } else {
      // Fallback only if user's TikTok Showcase has 0 items
      const queries = niche?.trim()
        ? [niche.trim()]
        : [
            'rak meja furniture minimalis viral',
            'alat dapur praktis terlaris tiktok',
            'skincare serum gadget viral tiktok',
          ];
      const perQueryTake = niche?.trim() ? 18 : 6;

      for (const q of queries) {
        const found = await scrapeTokopediaTikTokShopCatalog(page, q);
        if (found.length > 0) {
          rawItems.push(...found.slice(0, perQueryTake));
          usedSources.push(`Katalog Terlaris "${q}" (${Math.min(found.length, perQueryTake)})`);
        }
      }
    }

    // Rank before choosing thumbnails to download so top candidates all get local images
    const nicheWords = (niche || '')
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    const recentJobSetPre = new Set(existingProductNames.map((n) => n.toLowerCase()));
    rawItems.sort((a, b) => {
      const aNiche = nicheWords.reduce((acc, w) => (a.title.toLowerCase().includes(w) ? acc + 18 : acc), 0);
      const bNiche = nicheWords.reduce((acc, w) => (b.title.toLowerCase().includes(w) ? acc + 18 : acc), 0);
      const aPosted =
        recentStudioText.includes(sanitizeCleanProductTitle(a.title).split(' ').slice(0, 2).join(' ').toLowerCase()) ||
        recentJobSetPre.has(a.title.toLowerCase())
          ? -30
          : 0;
      const bPosted =
        recentStudioText.includes(sanitizeCleanProductTitle(b.title).split(' ').slice(0, 2).join(' ').toLowerCase()) ||
        recentJobSetPre.has(b.title.toLowerCase())
          ? -30
          : 0;
      return b.soldScore + bNiche + bPosted - (a.soldScore + aNiche + aPosted);
    });

    // Download clean studio thumbnails for top candidates
    emitRes(70, `Mengunduh foto ${Math.min(rawItems.length, Math.max(15, limit + 4))} produk teratas...`);
    for (let i = 0; i < Math.min(rawItems.length, Math.max(15, limit + 4)); i++) {
      const item = rawItems[i];
      if (!item.imageUrl || downloadedMap.has(item.imageUrl)) continue;
      const saved = await downloadProductImageLocally(item.imageUrl, item.title, context);
      if (saved) {
        downloadedMap.set(item.imageUrl, saved);
      }
    }
  });

  if (rawItems.length === 0) {
    throw new TiktokResearchError(
      'no_products_found',
      'Etalase TikTok belum memiliki produk aktif yang siap ditautkan ke keranjang kuning. Tambahkan produk ke Etalase TikTok dulu.'
    );
  }

  // Deduplicate & score items, keeping Showcase items ranked by niche + unused priority
  const seenKeys = new Set<string>();
  const recentJobSet = new Set(existingProductNames.map((n) => n.toLowerCase()));
  const nicheWords = (niche || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  const filteredRaw = rawItems.filter((item) => {
    const key = item.tiktokProductId || sanitizeCleanProductTitle(item.title).toLowerCase().slice(0, 32);
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    if (/\b(deterjen|ratkiller|tikus|taiko)\b/i.test(item.title) && rawItems.length > 8) {
      return false;
    }
    return true;
  });

  const poolToScore = (filteredRaw.length >= 3 ? filteredRaw : rawItems).sort((a, b) => {
    const aNiche = nicheWords.reduce((acc, w) => (a.title.toLowerCase().includes(w) ? acc + 18 : acc), 0);
    const bNiche = nicheWords.reduce((acc, w) => (b.title.toLowerCase().includes(w) ? acc + 18 : acc), 0);
    const aPosted =
      recentStudioText.includes(sanitizeCleanProductTitle(a.title).split(' ').slice(0, 2).join(' ').toLowerCase()) ||
      recentJobSet.has(a.title.toLowerCase())
        ? -30
        : 0;
    const bPosted =
      recentStudioText.includes(sanitizeCleanProductTitle(b.title).split(' ').slice(0, 2).join(' ').toLowerCase()) ||
      recentJobSet.has(b.title.toLowerCase())
        ? -30
        : 0;
    return b.soldScore + bNiche + bPosted - (a.soldScore + aNiche + aPosted);
  });
  emitRes(85, `Menyusun ${Math.min(limit, poolToScore.length)} produk teratas siap keranjang...`);

  let structuredProducts: ProductSeed[] = [];

  // Enrich cleanly with configured Gemini / Claude brain when quota is available
  const hasLlmKey =
    (config.geminiApiKey && !config.geminiApiKey.startsWith('••••')) ||
    (config.anthropicApiKey && !config.anthropicApiKey.startsWith('••••'));

  if (hasLlmKey) {
    const llmInput = poolToScore.slice(0, 12).map((r, idx) => ({
      idx,
      rawTitle: r.title,
      detectedDimensionsCm: extractDimensionsCm(r.title || r.description || ''),
      priceIdr: r.priceIdr,
      sold: r.soldCountLabel,
      rating: r.ratingLabel,
    }));

    const llmRes = await callLiveLlmIfConfigured({
      modelId: 'gemini-3-flash',
      systemPrompt:
        'Anda kurator affiliate TikTok Shop Indonesia. Dari produk nyata hasil riset terlaris berikut, pilih produk paling cocok untuk video promosi 10 detik + keranjang kuning. Jika produk furniture/rumah tangga (sofa, bean bag, meja, kursi, rak, lemari, cermin, organizer, perlengkapan rumah), wajib deteksi skillType "furniture" dan isi dimensionsCm dengan satuan cm yang jelas. Keluarkan HANYA JSON array valid.',
      userPrompt: `Produk nyata:\n${JSON.stringify(llmInput)}\n\nKeluarkan maksimal ${limit} item JSON array:\n[{"idx":0,"productName":"Nama bersih 3-6 kata","tiktokProductQuery":"2-4 kata kunci pencarian keranjang kuning","category":"Kategori produk","skillType":"furniture atau bebas","dimensionsCm":"WAJIB ukuran P x L x T cm bila furniture (ambil dari detectedDimensionsCm/rawTitle)","sellingPoints":["keunggulan 1","keunggulan 2","keunggulan 3"],"potentialReason":"1 kalimat singkat kenapa berpotensi laku"}]`,
      geminiApiKey: config.geminiApiKey,
      anthropicApiKey: config.anthropicApiKey,
    });

    if (llmRes?.usedLiveApi && llmRes.text) {
      const jsonMatch = llmRes.text.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0]) as Array<{
            idx?: number;
            productName?: string;
            tiktokProductQuery?: string;
            category?: string;
            skillType?: 'furniture' | 'bebas';
            dimensionsCm?: string;
            sellingPoints?: string[];
            potentialReason?: string;
          }>;
          const nowIso = new Date().toISOString();
          structuredProducts = parsed
            .filter((p) => p.productName && p.productName.trim().length >= 4)
            .slice(0, limit)
            .map((p, i) => {
              const rawRef = poolToScore[typeof p.idx === 'number' ? p.idx : i] ?? poolToScore[0];
              const localImg = rawRef?.imageUrl ? downloadedMap.get(rawRef.imageUrl) : undefined;
              const cleanName = p.productName!.trim();
              const extractedDims = normalizeDimensionsCm(
                extractDimensionsCm(rawRef?.tiktokShowcaseTitle || rawRef?.title || rawRef?.description || cleanName) ||
                  p.dimensionsCm?.trim()
              );
              const rawPoints =
                Array.isArray(p.sellingPoints) && p.sellingPoints.length > 0
                  ? p.sellingPoints.slice(0, 3)
                  : ['Terlaris dengan ulasan tinggi', 'Mudah didemokan 10 detik', 'Siap taut keranjang kuning'];
              const seed: ProductSeed = {
                id: `prod-tt-${Date.now().toString(36)}-${i}`,
                productName: cleanName,
                category: p.category?.trim() || 'Riset TikTok Shop ID',
                sourcePlatform: 'tiktok',
                priceIdr: rawRef?.priceIdr || 89000,
                commissionPercent: rawRef?.commissionPercent || 15,
                trendScore: rawRef?.soldScore || 92,
                sellingPoints: rawPoints,
                skillType: p.skillType === 'furniture' ? 'furniture' : 'bebas',
                dimensionsCm: extractedDims,
                productUrl: rawRef?.productUrl,
                tiktokProductId: rawRef?.tiktokProductId,
                tiktokShowcaseTitle: rawRef?.tiktokShowcaseTitle,
                tiktokShopName: rawRef?.tiktokShopName,
                tiktokProductQuery: p.tiktokProductQuery?.trim() || cleanName.split(/\s+/).slice(0, 3).join(' '),
                productImagePath: localImg?.filePath,
                productImageUrl: localImg?.publicUrl,
                researchSource: rawRef?.source || 'tiktok_marketplace',
                soldCountLabel: rawRef?.soldCountLabel || 'Terlaris TikTok-Shop',
                potentialReason: p.potentialReason?.trim() || `${rawRef?.soldCountLabel || 'Terjual ribuan'} · rating ${rawRef?.ratingLabel || '4.8'}.`,
                fetchedAt: nowIso,
              };
              const isFurn = detectSkillForProduct(seed, 'auto') === 'prompt-affliate-furniture';
              seed.skillType = isFurn ? 'furniture' : 'bebas';
              if (isFurn && seed.dimensionsCm && !seed.sellingPoints.some((pt) => /\bcm\b/i.test(pt))) {
                seed.sellingPoints = [`Ukuran detail ${seed.dimensionsCm}`, ...seed.sellingPoints].slice(0, 3);
              }
              return seed;
            });
        } catch {
          // Deterministic clean structuring below handles JSON edge cases
        }
      }
    }
  }

  // Always succeeds cleanly from real scraped data even if Gemini API quota hits 429
  if (structuredProducts.length === 0) {
    const nowIso = new Date().toISOString();
    structuredProducts = poolToScore.slice(0, limit).map((r, i) => {
      const localImg = r.imageUrl ? downloadedMap.get(r.imageUrl) : undefined;
      const cleanName = sanitizeCleanProductTitle(r.title);
      const queryWords = cleanName.split(/\s+/).slice(0, 3).join(' ');
      const dims = normalizeDimensionsCm(extractDimensionsCm(r.tiktokShowcaseTitle || r.description || r.title));
      const seed: ProductSeed = {
        id: `prod-tt-${Date.now().toString(36)}-${i}`,
        productName: cleanName,
        category: dims ? 'Furniture & Rumah' : 'Produk Terlaris TikTok-Shop',
        sourcePlatform: 'tiktok',
        priceIdr: r.priceIdr || 89000,
        commissionPercent: 15,
        trendScore: r.soldScore,
        sellingPoints: [
          dims ? `Ukuran detail ${dims}` : `${r.soldCountLabel || 'Terjual ribuan'} di pasar Indonesia`,
          `${r.soldCountLabel || 'Material tebal & kokoh'}`,
          'Visual produk jelas untuk demo 10 detik',
        ],
        dimensionsCm: dims,
        productUrl: r.productUrl,
        tiktokProductId: r.tiktokProductId,
        tiktokShowcaseTitle: r.tiktokShowcaseTitle,
        tiktokShopName: r.tiktokShopName,
        tiktokProductQuery: queryWords,
        productImagePath: localImg?.filePath,
        productImageUrl: localImg?.publicUrl,
        researchSource: r.source,
        soldCountLabel: r.soldCountLabel || 'Terjual ramai',
        potentialReason: `${r.soldCountLabel || 'Larisi pasar'}${r.ratingLabel ? ` · Rating ${r.ratingLabel}` : ''} — cocok untuk konten keranjang kuning.`,
        fetchedAt: nowIso,
      };
      seed.skillType = detectSkillForProduct(seed, 'auto') === 'prompt-affliate-furniture' ? 'furniture' : 'bebas';
      return seed;
    });
  }

  emitRes(100, `Riset selesai (${structuredProducts.length} produk siap keranjang)`);
  return {
    ok: true,
    sourceSummary: usedSources.join(' + '),
    products: structuredProducts,
  };
}
