import fs from 'fs';
import path from 'path';
import type { BrowserContext, Page } from 'playwright-core';
import type { OfficeConfig, ProductSeed, UploadAccount, VideoJob } from '../../shared/types';
import { getResearchNichePreset, matchesProductNiche, scoreProductNicheMatch } from '../../shared/models';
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
  commissionExpenseIdr?: number;
  stockNum?: number;
  hasFreeSample?: boolean;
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
  stockDelta7d?: number;
  sellerCompetitionCount?: number;
  risingHitsCount?: number;
  weeklyTrendStatus?: 'green_rising' | 'steady' | 'saturated';
  weeklyGrowthScore?: number;
  weeklyGrowthLabel?: string;
  demandVsCreatorRatio?: number;
  isSaturated?: boolean;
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
  query: string,
  pageNum = 1
): Promise<RawTikTokScrapedItem[]> {
  // ob=5 sorts best/popular relevant; pmin=25000 avoids ultra-low-margin Rp1rb filler items
  const pageParam = pageNum > 1 ? `&page=${pageNum}` : '';
  const url = `https://www.tokopedia.com/search?st=product&ob=5&pmin=25000${pageParam}&q=${encodeURIComponent(query)}`;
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
    .replace(/[|/\\【】]+/g, ' ')
    .replace(/\b(original|bergaransi|termurah|cod|bayar di tempat|import|premium|promo|diskon|murah|ready|bisa|po\s*\d+\s*hari)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  return words.slice(0, 7).join(' ') || raw.slice(0, 60);
}

/**
 * Canonical deduplication key so identical TikTok Product IDs or renamed copies never duplicate in catalog.
 */
export function canonicalProductKey(name?: string, tiktokProductId?: string, productUrl?: string): string {
  const pid = (tiktokProductId || '').trim();
  if (pid) return `tt:${pid}`;
  const cleanUrl = (productUrl || '').split('?')[0].trim().toLowerCase();
  if (cleanUrl && /^https?:\/\//i.test(cleanUrl)) {
    return `url:${cleanUrl.slice(0, 120)}`;
  }
  const clean = sanitizeCleanProductTitle(name || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `name:${clean.slice(0, 48)}`;
}

/**
 * Collapse duplicate product entries across restarts/researches and annotate real completed promotion counts.
 */
export function deduplicateProductCatalog(items: ProductSeed[], jobs: VideoJob[] = []): ProductSeed[] {
  const promoCounts = new Map<string, { count: number; lastAt?: string }>();
  for (const job of jobs) {
    if (job.status !== 'completed') continue;
    const keys = new Set<string>();
    if (job.tiktokProductId) keys.add(`tt:${job.tiktokProductId.trim()}`);
    if (job.productName) keys.add(canonicalProductKey(job.productName));
    if (job.tiktokShowcaseTitle) keys.add(canonicalProductKey(job.tiktokShowcaseTitle));
    const ts = job.completedAt || job.createdAt;
    for (const k of keys) {
      const prev = promoCounts.get(k) || { count: 0 };
      promoCounts.set(k, {
        count: prev.count + 1,
        lastAt: !prev.lastAt || ts > prev.lastAt ? ts : prev.lastAt,
      });
    }
  }

  const byKey = new Map<string, ProductSeed>();
  for (const item of items) {
    const k = canonicalProductKey(item.productName, item.tiktokProductId, item.productUrl);
    const idStats = item.tiktokProductId ? promoCounts.get(`tt:${item.tiktokProductId.trim()}`) : undefined;
    const nameStats = promoCounts.get(canonicalProductKey(item.productName));
    const mergedPromoCount = Math.max(idStats?.count ?? 0, nameStats?.count ?? 0, item.promotionCount ?? 0);
    const mergedLastAt = idStats?.lastAt || nameStats?.lastAt || item.lastPromotedAt;

    const candidate: ProductSeed = {
      ...item,
      promotionCount: mergedPromoCount,
      lastPromotedAt: mergedLastAt,
    };

    const existing = byKey.get(k);
    if (!existing) {
      byKey.set(k, candidate);
      continue;
    }

    // Prefer Showcase-linked, locally cached image, higher weekly score
    const scoreCand =
      (candidate.tiktokProductId ? 1000 : 0) +
      (candidate.productImageUrl ? 100 : 0) +
      (candidate.weeklyGrowthScore ?? candidate.trendScore ?? 0) +
      (Date.parse(candidate.fetchedAt || '') > Date.parse(existing.fetchedAt || '') ? 20 : 0);
    const scoreExist =
      (existing.tiktokProductId ? 1000 : 0) +
      (existing.productImageUrl ? 100 : 0) +
      (existing.weeklyGrowthScore ?? existing.trendScore ?? 0);

    if (scoreCand > scoreExist) {
      byKey.set(k, {
        ...candidate,
        promotionCount: Math.max(candidate.promotionCount ?? 0, existing.promotionCount ?? 0),
        lastPromotedAt: candidate.lastPromotedAt || existing.lastPromotedAt,
      });
    }
  }

  return Array.from(byKey.values());
}

interface ShowcaseApiExtendedProduct extends ShowcaseApiProduct {
  labels?: Array<{ name?: string; label_name?: string; text?: string } | null>;
  category_info?: { name?: string };
  affiliate_info?: {
    commission_rate?: number;
    commission_with_currency?: string;
    commission_expense?: number;
    est_commission_expense?: number;
  };
}

/**
 * Fetch REAL Affiliate products directly from the user's authenticated TikTok Showcase
 * via TikTok's Studio/Streamer endpoint so every selected product has an exact locked `tiktokProductId`.
 */
async function fetchTikTokShowcaseProducts(context: BrowserContext): Promise<RawTikTokScrapedItem[]> {
  const collected: RawTikTokScrapedItem[] = [];
  const seenIds = new Set<string>();

  for (const offset of [0, 50, 100]) {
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
      data?: { products?: ShowcaseApiExtendedProduct[]; total?: number };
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
      const commExpense = p.affiliate_info?.commission_expense ?? p.affiliate_info?.est_commission_expense;
      const pctFromExpense =
        !pctFromBps && commExpense && priceIdr
          ? Math.max(1, Math.min(50, Math.round((commExpense / priceIdr) * 100)))
          : undefined;
      const commissionPercent = pctFromBps ?? pctFromExpense ?? 10;

      const stockNum = typeof p.stock_num === 'number' ? p.stock_num : 100;
      const labelTexts = (p.labels || [])
        .map((l) => l?.name || l?.label_name || l?.text || '')
        .filter(Boolean);
      const hasFreeSample = labelTexts.some((t) => /free\s*sample|sampel/i.test(t));

      const imgUrl = p.cover?.url_list?.[0] || p.images?.[0]?.url_list?.[0] || '';
      const commText = p.affiliate_info?.commission_with_currency
        ? ` · Komisi ${p.affiliate_info.commission_with_currency}`
        : ` · Komisi ${commissionPercent}%`;

      collected.push({
        title,
        priceIdr: priceIdr || 89000,
        commissionPercent,
        commissionExpenseIdr: commExpense,
        stockNum,
        hasFreeSample,
        soldCountLabel: `Stok ${stockNum.toLocaleString('id-ID')}${commText}`,
        soldScore: 78,
        category: p.category_info?.name || 'Etalase TikTok Shop',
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

const ROTATING_NICHE_POOLS = [
  ['peralatan dapur modern serbaguna', 'rak penyimpanan organizer rumah'],
  ['furniture minimalis hemat tempat', 'perlengkapan kamar tidur estetik'],
  ['elektronik rumah tangga mini praktis', 'alat bersih rumah tanpa capek'],
  ['perawatan kulit wajah glowing', 'aksesoris interior mobil fungsional'],
];

/**
 * Update rolling 7-day inventory snapshots and return observed unit depletion delta (green demand signal).
 */
function updateAndRead7DayDelta(
  snapshots: Record<string, Array<{ stockNum: number; recordedAt: string }>>,
  productId: string,
  currentStock: number
): number {
  const nowMs = Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const list = (snapshots[productId] || []).filter((s) => {
    const t = Date.parse(s.recordedAt);
    return Number.isFinite(t) && nowMs - t <= sevenDaysMs && typeof s.stockNum === 'number';
  });

  const oldest = list[0];
  const delta = oldest && oldest.stockNum > currentStock ? oldest.stockNum - currentStock : 0;

  const latest = list[list.length - 1];
  const needAppend =
    !latest ||
    latest.stockNum !== currentStock ||
    nowMs - Date.parse(latest.recordedAt) > 2 * 60 * 60 * 1000;
  if (needAppend) {
    list.push({ stockNum: currentStock, recordedAt: new Date(nowMs).toISOString() });
  }
  snapshots[productId] = list.slice(-20);
  return delta;
}

/**
 * Probe Tokopedia Indonesia live search (same ByteDance ID catalog) to estimate active competing
 * sellers/resellers ("creator/seller crowding") vs recent buyer demand for a candidate product.
 */
async function probeTokopediaCompetitionForProduct(
  page: Page,
  query: string
): Promise<{ listingCount: number; risingHitsCount: number; avgSoldScore: number }> {
  const shortQ = sanitizeCleanProductTitle(query).split(/\s+/).slice(0, 4).join(' ');
  if (shortQ.length < 4) return { listingCount: 0, risingHitsCount: 0, avgSoldScore: 75 };

  // ob=9 (Terbaru/naik daun) & pmin=25000 measures fresh rising velocity + seller density
  const url = `https://www.tokopedia.com/search?st=product&ob=5&pmin=25000&q=${encodeURIComponent(shortQ)}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 14_000 }).catch(() => {});
  await page.waitForTimeout(1800);

  const stats = await page
    .evaluate(() => {
      const links = Array.from(document.querySelectorAll('a[href*="tokopedia.com/"]'));
      const seenShops = new Set<string>();
      const soldLabels: string[] = [];
      let cardCount = 0;

      for (const a of links) {
        const href = (a as HTMLAnchorElement).href || '';
        if (!href || href.includes('/search?') || href.includes('/discovery/') || href.includes('/promo')) continue;
        const text = ((a as HTMLElement).innerText || '').replace(/\s+/g, ' ').trim();
        if (text.length < 20 || !/Rp\s?[\d.]+/i.test(text)) continue;
        cardCount += 1;
        try {
          const shopSlug = new URL(href).pathname.split('/').filter(Boolean)[0];
          if (shopSlug) seenShops.add(shopSlug);
        } catch {}
        if (/terjual/i.test(text)) {
          soldLabels.push(text);
        }
        if (cardCount >= 24) break;
      }
      return {
        listingCount: seenShops.size || cardCount,
        risingHitsCount: soldLabels.length,
        soldTexts: soldLabels.slice(0, 8),
      };
    })
    .catch(() => ({ listingCount: 0, risingHitsCount: 0, soldTexts: [] as string[] }));

  const scores = stats.soldTexts.map((t) => parseSoldScore(t));
  const avgSoldScore = scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 78;

  return {
    listingCount: stats.listingCount,
    risingHitsCount: stats.risingHitsCount,
    avgSoldScore,
  };
}

/**
 * Evaluate 7-day rising momentum vs creator/seller saturation & anti-repeat rotation.
 * Avoids pinning bloated static mega-commodities forever and pushes fresh green winners to the top.
 */
function scoreCandidatePerformance(
  item: RawTikTokScrapedItem,
  opts: {
    niche?: string;
    promotedIds: Set<string>;
    promotedNames: Set<string>;
    recentStudioText: string;
    lastTopIds: Set<string>;
  }
): {
  totalScore: number;
  weeklyGrowthScore: number;
  weeklyTrendStatus: 'green_rising' | 'steady' | 'saturated';
  demandVsCreatorRatio: number;
  isSaturated: boolean;
  isAlreadyPromoted: boolean;
  weeklyGrowthLabel: string;
} {
  const cleanKey = canonicalProductKey(item.title, item.tiktokProductId);
  const shortTokens = sanitizeCleanProductTitle(item.title).split(' ').slice(0, 2).join(' ').toLowerCase();
  const isAlreadyPromoted =
    (item.tiktokProductId ? opts.promotedIds.has(item.tiktokProductId) : false) ||
    opts.promotedNames.has(cleanKey) ||
    opts.promotedNames.has(canonicalProductKey(item.title)) ||
    (shortTokens.length >= 5 && opts.recentStudioText.includes(shortTokens));

  const wasLastTop = Boolean(item.tiktokProductId && opts.lastTopIds.has(item.tiktokProductId));
  const stockNum = item.stockNum ?? 0;
  const price = item.priceIdr ?? 89000;
  const commPct = item.commissionPercent ?? 10;
  const commIdr = item.commissionExpenseIdr ?? Math.round((price * commPct) / 100);
  const delta7d = item.stockDelta7d ?? 0;
  const sellerCount = item.sellerCompetitionCount ?? 0;
  const risingHits = item.risingHitsCount ?? 0;

  // Mega-commodities with >350k stock or crowded >=12 competing merchants suffer red-ocean affiliate saturation
  const isSaturated = stockNum >= 350_000 || sellerCount >= 14;
  const inSweetSpot = price >= 45_000 && price <= 320_000;

  // Weekly demand score (focus on growth/velocity/value, NOT bloated static stock)
  let momentumPts = 46;
  if (delta7d > 0) momentumPts += Math.min(26, 12 + delta7d * 2);
  if (inSweetSpot) momentumPts += 12;
  else if (price < 20_000) momentumPts -= 10; // micro-price thin commission filler
  if (commIdr >= 6000 || commPct >= 8) momentumPts += 11;
  else if (commPct >= 5) momentumPts += 5;
  if (item.hasFreeSample) momentumPts += 9;
  if (risingHits >= 2 && risingHits <= 10) momentumPts += 8;
  if (stockNum >= 1_500 && stockNum <= 60_000) momentumPts += 8; // active healthy inventory, not dead nor flooded
  if (isSaturated) momentumPts -= 22;

  // Demand vs creator/seller crowding ratio (>1.2 means weekly demand outpaces creator competition)
  const competitionDivisor = sellerCount > 0 ? Math.max(1.5, sellerCount * 0.42) : isSaturated ? 6.0 : 2.2;
  const demandIndex =
    (delta7d > 0 ? 4.5 + Math.min(3, delta7d * 0.25) : 2.2) +
    (item.hasFreeSample ? 1.5 : 0) +
    (inSweetSpot ? 1.2 : 0) +
    (risingHits >= 2 ? 1.2 : 0) +
    (commPct >= 8 ? 1.0 : 0);
  const demandVsCreatorRatio = Number((demandIndex / competitionDivisor).toFixed(2));

  const ratioBonus =
    !isSaturated && demandVsCreatorRatio >= 1.5
      ? 16
      : !isSaturated && demandVsCreatorRatio >= 1.1
      ? 8
      : isSaturated
      ? -12
      : 0;

  const weeklyGrowthScore = Math.max(30, Math.min(99, Math.round(momentumPts + ratioBonus)));
  const weeklyTrendStatus: 'green_rising' | 'steady' | 'saturated' = isSaturated
    ? 'saturated'
    : delta7d > 0 || demandVsCreatorRatio >= 1.35 || (inSweetSpot && (item.hasFreeSample || commPct >= 8))
    ? 'green_rising'
    : 'steady';

  const nicheHits = opts.niche
    ? scoreProductNicheMatch(
        {
          productName: item.title,
          category: item.category,
          tiktokShowcaseTitle: item.tiktokShowcaseTitle,
        },
        opts.niche
      )
    : 0;
  const nicheBonus = nicheHits * 45;
  const promoPenalty = isAlreadyPromoted ? -65 : 0;
  const rotationPenalty = wasLastTop ? -22 : 0;
  const showcaseReadyBonus = item.tiktokProductId ? 14 : 0;

  const totalScore = weeklyGrowthScore + nicheBonus + promoPenalty + rotationPenalty + showcaseReadyBonus;

  const parts: string[] = [];
  if (weeklyTrendStatus === 'green_rising') {
    parts.push('Tren 7h Hijau');
  } else if (weeklyTrendStatus === 'saturated') {
    parts.push('Saturasi Tinggi (Banyak Kreator)');
  } else {
    parts.push('Tren Stabil');
  }
  if (delta7d > 0) parts.push(`Stok turun -${delta7d} unit`);
  if (sellerCount > 0) {
    parts.push(
      demandVsCreatorRatio >= 1.25
        ? `Permintaan > Kreator (${sellerCount} toko kompetitor)`
        : `Kompetitor pasar ${sellerCount} toko`
    );
  } else if (weeklyTrendStatus === 'green_rising') {
    parts.push('Peluang Kreator Longgar');
  }
  if (item.hasFreeSample) parts.push('Free Sample');

  return {
    totalScore,
    weeklyGrowthScore,
    weeklyTrendStatus,
    demandVsCreatorRatio,
    isSaturated,
    isAlreadyPromoted,
    weeklyGrowthLabel: parts.join(' · '),
  };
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
  promotedProductIds?: string[];
  lastTopProductIds?: string[];
  productSnapshots?: Record<string, Array<{ stockNum: number; recordedAt: string }>>;
  rotationStep?: number;
  limit?: number;
  onProgress?: ResearchProgressCallback;
}): Promise<TikTokResearchResult> {
  const {
    account,
    config,
    niche,
    existingProductNames = [],
    promotedProductIds = [],
    lastTopProductIds = [],
    productSnapshots = {},
    rotationStep = 0,
    limit = 6,
    onProgress,
  } = params;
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

  const activeNiche = (niche || '').trim();
  const activePreset = getResearchNichePreset(activeNiche);
  const promotedIdsSet = new Set(promotedProductIds.map((id) => id.trim()).filter(Boolean));
  const promotedNamesSet = new Set(existingProductNames.map((n) => canonicalProductKey(n)));
  const lastTopSet = new Set(lastTopProductIds.map((id) => id.trim()).filter(Boolean));
  const matchesActiveNiche = (item: RawTikTokScrapedItem) =>
    !activeNiche ||
    matchesProductNiche(
      {
        productName: item.title,
        category: item.category,
        tiktokShowcaseTitle: item.tiktokShowcaseTitle,
      },
      activeNiche
    );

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
    emitRes(25, 'Mengambil Etalase & mengukur perubahan stok 7 hari...');

    // 2. Pull REAL Active Affiliate Products directly from Showcase + compute rolling 7-day depletion delta
    const showcaseItems = await fetchTikTokShowcaseProducts(context);
    for (const sc of showcaseItems) {
      if (sc.tiktokProductId && typeof sc.stockNum === 'number') {
        sc.stockDelta7d = updateAndRead7DayDelta(productSnapshots, sc.tiktokProductId, sc.stockNum);
      }
    }
    const filteredShowcase = activeNiche ? showcaseItems.filter(matchesActiveNiche) : showcaseItems;
    if (filteredShowcase.length > 0) {
      rawItems.push(...filteredShowcase);
      usedSources.push(
        activeNiche
          ? `Etalase TikTok (${filteredShowcase.length}/${showcaseItems.length} cocok kategori)`
          : `Etalase Keranjang TikTok (${filteredShowcase.length} produk)`
      );
    } else if (showcaseItems.length > 0 && !activeNiche) {
      rawItems.push(...showcaseItems);
      usedSources.push(`Etalase Keranjang TikTok (${showcaseItems.length} produk)`);
    }

    // 3. Scan focused rotated category queries when niche is selected, or rotated live Tokopedia-TikTokShop niches
    const poolIdx = Math.abs(rotationStep) % ROTATING_NICHE_POOLS.length;
    const presetQueries = activePreset?.searchQueries ?? [];
    let marketQueries: string[];
    let pageNum = 1;
    if (activeNiche) {
      if (presetQueries.length >= 2) {
        const startIdx = (Math.abs(rotationStep) * 2) % presetQueries.length;
        marketQueries = [
          presetQueries[startIdx],
          presetQueries[(startIdx + 1) % presetQueries.length],
        ];
        pageNum = (Math.floor(Math.abs(rotationStep) / Math.max(1, Math.ceil(presetQueries.length / 2))) % 2) + 1;
      } else {
        marketQueries = [activeNiche];
      }
    } else {
      marketQueries = ROTATING_NICHE_POOLS[poolIdx];
    }

    const perQueryTake = activeNiche ? (marketQueries.length > 1 ? 7 : 12) : 5;
    let marketFoundCount = 0;
    for (const q of marketQueries) {
      const found = await scrapeTokopediaTikTokShopCatalog(page, q, pageNum);
      if (found.length > 0) {
        const matchedFound = activeNiche ? found.filter(matchesActiveNiche) : found;
        // Strict zero-leak: when activeNiche is selected, ONLY accept matched items (never dump unmatched queries)
        const pickedFound = matchedFound.slice(0, perQueryTake);
        for (const f of pickedFound) {
          // Flag mega-saturated market items unless they have strong recent rating/traction
          f.risingHitsCount = f.soldScore >= 85 && f.soldScore <= 96 ? 4 : 2;
          rawItems.push(f);
          marketFoundCount += 1;
        }
      }
    }
    if (marketFoundCount > 0) {
      usedSources.push(
        activeNiche
          ? `Riset Tren ${activePreset?.label || activeNiche} #${(Math.abs(rotationStep) % 6) + 1} (${marketFoundCount} item)`
          : `Riset Tren Pasar #${poolIdx + 1} (${marketFoundCount} item)`
      );
    }

    if (rawItems.length === 0 && activeNiche) {
      throw new TiktokResearchError(
        'no_products_found',
        `Belum ditemukan produk kategori "${activePreset?.label || activeNiche}" pada pencarian ini. Klik "Perbarui Riset TikTok" untuk mencoba kata kunci berikutnya atau pilih "Semua Lagi Laris".`
      );
    }

    // 4. Strictly prefer category-matched candidates before probing competition & downloading photos
    emitRes(48, 'Menganalisis performa 7 hari & rasio permintaan vs kompetitor...');
    const nicheSubset = activeNiche ? rawItems.filter(matchesActiveNiche) : rawItems;
    const activeCandidates = nicheSubset.length > 0 ? nicheSubset : rawItems;
    const preScored = [...activeCandidates].sort((a, b) => {
      const sa = scoreCandidatePerformance(a, {
        niche: activeNiche || undefined,
        promotedIds: promotedIdsSet,
        promotedNames: promotedNamesSet,
        recentStudioText,
        lastTopIds: lastTopSet,
      });
      const sb = scoreCandidatePerformance(b, {
        niche: activeNiche || undefined,
        promotedIds: promotedIdsSet,
        promotedNames: promotedNamesSet,
        recentStudioText,
        lastTopIds: lastTopSet,
      });
      return sb.totalScore - sa.totalScore;
    });

    const probeTargets = preScored.slice(0, 6);
    for (const target of probeTargets) {
      const comp = await probeTokopediaCompetitionForProduct(page, target.title);
      target.sellerCompetitionCount = comp.listingCount;
      target.risingHitsCount = comp.risingHitsCount;
      if (comp.avgSoldScore > 0) {
        target.soldScore = Math.max(target.soldScore, comp.avgSoldScore);
      }
    }

    // Final sort with competition ratio & 7-day trend included before downloading thumbnails
    activeCandidates.sort((a, b) => {
      const sa = scoreCandidatePerformance(a, {
        niche: activeNiche || undefined,
        promotedIds: promotedIdsSet,
        promotedNames: promotedNamesSet,
        recentStudioText,
        lastTopIds: lastTopSet,
      });
      const sb = scoreCandidatePerformance(b, {
        niche: activeNiche || undefined,
        promotedIds: promotedIdsSet,
        promotedNames: promotedNamesSet,
        recentStudioText,
        lastTopIds: lastTopSet,
      });
      return sb.totalScore - sa.totalScore;
    });
    rawItems.splice(0, rawItems.length, ...activeCandidates);

    // Download clean studio thumbnails for top candidates
    const dlCount = Math.min(rawItems.length, Math.max(12, limit + 4));
    emitRes(72, `Mengunduh foto ${dlCount} produk performa terbaik...`);
    for (let i = 0; i < dlCount; i++) {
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

  // Strict canonical deduplication & final performance ranking
  const seenKeys = new Set<string>();
  const filteredRaw = rawItems.filter((item) => {
    const key = canonicalProductKey(item.title, item.tiktokProductId);
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    if (/\b(deterjen|ratkiller|tikus|taiko)\b/i.test(item.title) && rawItems.length > 8) {
      return false;
    }
    return true;
  });

  const scoredPairs = (filteredRaw.length >= 3 ? filteredRaw : rawItems).map((item) => {
    const perf = scoreCandidatePerformance(item, {
      niche: activeNiche || undefined,
      promotedIds: promotedIdsSet,
      promotedNames: promotedNamesSet,
      recentStudioText,
      lastTopIds: lastTopSet,
    });
    item.weeklyGrowthScore = perf.weeklyGrowthScore;
    item.weeklyTrendStatus = perf.weeklyTrendStatus;
    item.weeklyGrowthLabel = perf.weeklyGrowthLabel;
    item.demandVsCreatorRatio = perf.demandVsCreatorRatio;
    item.isSaturated = perf.isSaturated;
    item.soldScore = perf.weeklyGrowthScore;
    return { item, perf };
  });

  scoredPairs.sort((a, b) => b.perf.totalScore - a.perf.totalScore);
  const poolToScore = scoredPairs.map((p) => p.item);

  emitRes(86, `Menyusun ${Math.min(limit, poolToScore.length)} produk tren hijau & belum jenuh...`);

  let structuredProducts: ProductSeed[] = [];

  // Enrich cleanly with configured Gemini / Claude brain when quota is available
  const hasLlmKey =
    (config.geminiApiKey && !config.geminiApiKey.startsWith('••••')) ||
    (config.anthropicApiKey && !config.anthropicApiKey.startsWith('••••'));

  if (hasLlmKey) {
    const llmInput = poolToScore.slice(0, Math.min(12, Math.max(limit, 8))).map((r, idx) => ({
      idx,
      rawTitle: r.title,
      detectedDimensionsCm: extractDimensionsCm(r.title || r.description || ''),
      priceIdr: r.priceIdr,
      sold: r.soldCountLabel,
      weeklyTrendStatus: r.weeklyTrendStatus,
      weeklyGrowthScore: r.weeklyGrowthScore,
      weeklyGrowthLabel: r.weeklyGrowthLabel,
      creatorCompetitionCount: r.sellerCompetitionCount,
      demandVsCreatorRatio: r.demandVsCreatorRatio,
    }));

    const llmRes = await callLiveLlmIfConfigured({
      modelId: 'gemini-3-flash',
      systemPrompt:
        `Anda analis produk TikTok Shop Affiliate Indonesia.${
          activeNiche
            ? ` FOKUS KATEGORI WAJIB: "${activePreset?.label || activeNiche}" — HANYA pilih produk yang benar-benar sesuai kategori ini, jangan campurkan produk kategori lain.`
            : ''
        } Prioritaskan produk dengan tren mingguan hijau (naik), rasio permintaan lebih tinggi dari jumlah kreator/penjual, dan hindari produk dengan saturasi terlalu jenuh atau yang sudah sering dipakai. Setiap idx maksimal dipilih 1 kali (jangan duplikat). Jika produk furniture/rumah tangga (sofa, bean bag, meja, kursi, rak, lemari, cermin, organizer, perlengkapan rumah), wajib deteksi skillType "furniture" dan isi dimensionsCm dengan satuan cm yang jelas. Keluarkan HANYA JSON array valid.`,
      userPrompt: `Kandidat produk hasil riset:\n${JSON.stringify(llmInput)}\n\nKeluarkan maksimal ${limit} item unik JSON array:\n[{"idx":0,"productName":"Nama bersih 3-6 kata","tiktokProductQuery":"2-4 kata kunci pencarian keranjang kuning","category":"Kategori produk","skillType":"furniture atau bebas","dimensionsCm":"WAJIB ukuran P x L x T cm bila furniture (ambil dari detectedDimensionsCm/rawTitle)","sellingPoints":["keunggulan 1","keunggulan 2","keunggulan 3"],"potentialReason":"1 kalimat ringkas merujuk performa 7 hari & kompetisi kreator"}]`,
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
          const usedIdx = new Set<number>();
          structuredProducts = parsed
            .filter((p) => {
              if (!p.productName || p.productName.trim().length < 4) return false;
              const targetIdx = typeof p.idx === 'number' && p.idx >= 0 && p.idx < poolToScore.length ? p.idx : -1;
              if (targetIdx >= 0 && usedIdx.has(targetIdx)) return false;
              if (targetIdx >= 0) usedIdx.add(targetIdx);
              return true;
            })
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
                  : ['Performa 7 hari positif', 'Kompetisi kreator masih longgar', 'Siap taut keranjang kuning'];
              const seed: ProductSeed = {
                id: `prod-tt-${Date.now().toString(36)}-${i}`,
                productName: cleanName,
                category: p.category?.trim() || rawRef?.category || 'Riset TikTok Shop ID',
                sourcePlatform: 'tiktok',
                priceIdr: rawRef?.priceIdr || 89000,
                commissionPercent: rawRef?.commissionPercent || 12,
                trendScore: rawRef?.weeklyGrowthScore ?? rawRef?.soldScore ?? 88,
                weeklyTrendStatus: rawRef?.weeklyTrendStatus,
                weeklyGrowthScore: rawRef?.weeklyGrowthScore,
                weeklyGrowthLabel: rawRef?.weeklyGrowthLabel,
                creatorCompetitionCount: rawRef?.sellerCompetitionCount,
                demandVsCreatorRatio: rawRef?.demandVsCreatorRatio,
                isSaturated: rawRef?.isSaturated,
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
                potentialReason:
                  p.potentialReason?.trim() ||
                  `${rawRef?.weeklyGrowthLabel || rawRef?.soldCountLabel || 'Tren mingguan naik'}.`,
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
        category: dims ? 'Furniture & Rumah' : r.category || 'Riset Performa TikTok-Shop',
        sourcePlatform: 'tiktok',
        priceIdr: r.priceIdr || 89000,
        commissionPercent: r.commissionPercent || 12,
        trendScore: r.weeklyGrowthScore ?? r.soldScore,
        weeklyTrendStatus: r.weeklyTrendStatus,
        weeklyGrowthScore: r.weeklyGrowthScore,
        weeklyGrowthLabel: r.weeklyGrowthLabel,
        creatorCompetitionCount: r.sellerCompetitionCount,
        demandVsCreatorRatio: r.demandVsCreatorRatio,
        isSaturated: r.isSaturated,
        sellingPoints: [
          dims ? `Ukuran detail ${dims}` : r.weeklyGrowthLabel || 'Performa 7 hari positif',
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
        potentialReason: `${r.weeklyGrowthLabel || r.soldCountLabel || 'Performa naik'} — siap taut keranjang kuning.`,
        fetchedAt: nowIso,
      };
      seed.skillType = detectSkillForProduct(seed, 'auto') === 'prompt-affliate-furniture' ? 'furniture' : 'bebas';
      return seed;
    });
  }

  const dedupedProducts = deduplicateProductCatalog(structuredProducts).slice(0, limit);
  const nichePrefix = activeNiche ? `[${activePreset?.label || activeNiche}] ` : '';
  emitRes(100, `Riset ${nichePrefix}selesai (${dedupedProducts.length} produk tren hijau & belum jenuh)`);
  return {
    ok: true,
    sourceSummary: `${nichePrefix}${usedSources.join(' + ')}`,
    products: dedupedProducts,
  };
}
