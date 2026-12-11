import type { AgentId, ModelId, ModelSpec, OfficeConfig } from './types';

export const MODEL_SPECS: Record<ModelId, ModelSpec> = {
  'gemini-2.5-flash': {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    provider: 'google',
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 1.0,
    dailyEstimate30VideosUsd: [0.15, 0.35],
    monthlyEstimateUsd: [5, 10],
    characteristics:
      'Sangat cepat, murah, konteks besar (muat banyak skill tanpa bengkak biaya). Ideal untuk Analisis, Upload, dan Manajer.',
    badge: 'Fast & Ultra Budget',
  },
  'gemini-3-flash': {
    id: 'gemini-3-flash',
    name: 'Gemini 3 Flash',
    provider: 'google',
    inputPerMillionUsd: 0.35,
    outputPerMillionUsd: 1.2,
    dailyEstimate30VideosUsd: [0.18, 0.38],
    monthlyEstimateUsd: [6, 11],
    characteristics:
      'Generasi Flash terbaru dengan kecepatan tinggi & konteks panjang untuk tool-calling MCP harian.',
    badge: 'Next-Gen Flash',
  },
  'gemini-2.5-pro': {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    provider: 'google',
    inputPerMillionUsd: 1.25,
    outputPerMillionUsd: 5.0,
    dailyEstimate30VideosUsd: [1.2, 2.2],
    monthlyEstimateUsd: [35, 65],
    characteristics:
      'Kuat untuk analisis data produk mendalam + reasoning multi-agen serta komposisi prompt detail.',
    badge: 'Deep Reasoning',
  },
  'claude-3.5-sonnet': {
    id: 'claude-3.5-sonnet',
    name: 'Claude 3.5 Sonnet',
    provider: 'anthropic',
    inputPerMillionUsd: 3.0,
    outputPerMillionUsd: 15.0,
    dailyEstimate30VideosUsd: [2.5, 4.2],
    monthlyEstimateUsd: [75, 125],
    characteristics:
      'Sangat patuh pada instruksi skill kompleks & tool calling MCP berantai (12-panel storyboard + subtitle).',
    badge: 'High Skill Compliance',
  },
  'claude-3.7-sonnet': {
    id: 'claude-3.7-sonnet',
    name: 'Claude 3.7 Sonnet',
    provider: 'anthropic',
    inputPerMillionUsd: 3.0,
    outputPerMillionUsd: 15.0,
    dailyEstimate30VideosUsd: [2.7, 4.5],
    monthlyEstimateUsd: [80, 135],
    characteristics:
      'Kepatuhan skill tertinggi untuk prompt visual 12 panel padat, dialog natural, dan MCP chaining.',
    badge: 'Flagship Editor Brain',
  },
};

export function calculateTokenCostUsd(modelId: ModelId, totalTokens: number): number {
  const spec = MODEL_SPECS[modelId] ?? MODEL_SPECS['gemini-2.5-flash'];
  // Assume ~72% input tokens (system prompt + skills + MCP JSON) and ~28% output tokens
  const inputTokens = totalTokens * 0.72;
  const outputTokens = totalTokens * 0.28;
  return (
    (inputTokens / 1_000_000) * spec.inputPerMillionUsd +
    (outputTokens / 1_000_000) * spec.outputPerMillionUsd
  );
}

export function estimateDailyProjection(
  agentModels: Record<AgentId, ModelId>,
  config: Pick<OfficeConfig, 'targetVideosPerDay' | 'revisionLoopProbability' | 'retryProbability' | 'idrPerUsd'>
) {
  // Baseline tokens per video:
  // Analisis: 3,000 - 5,000 (avg 4,000)
  // Editor: 6,000 - 10,000 (avg 8,000)
  // Upload + Manajer: 2,000 - 3,000 (Upload avg 1,500, Manajer avg 1,000)
  const baseByAgent: Record<AgentId, [number, number]> = {
    analisis: [3000, 5000],
    editor: [6000, 10000],
    upload: [1200, 1800],
    manajer: [800, 1200],
  };

  const loopFactor = 1 + config.revisionLoopProbability * 0.25;
  const videos = config.targetVideosPerDay;

  let minTokensPerVideo = 0;
  let maxTokensPerVideo = 0;
  let minCostPerDayUsd = 0;
  let maxCostPerDayUsd = 0;

  (Object.keys(baseByAgent) as AgentId[]).forEach((agentId) => {
    const [minT, maxT] = baseByAgent[agentId];
    const modelId = agentModels[agentId];
    minTokensPerVideo += minT;
    maxTokensPerVideo += maxT;
    minCostPerDayUsd += calculateTokenCostUsd(modelId, minT * videos);
    maxCostPerDayUsd += calculateTokenCostUsd(modelId, maxT * videos * loopFactor);
  });

  const avgGenerationsPerDay = Math.round(videos * (1 + config.retryProbability));
  const recommendedAccountsMin = Math.max(1, Math.ceil(avgGenerationsPerDay / 10));
  const recommendedAccountsMax = Math.max(recommendedAccountsMin, Math.ceil(avgGenerationsPerDay / 6));

  return {
    minTokensPerVideo,
    maxTokensPerVideo,
    minTokensPerDay: minTokensPerVideo * videos,
    maxTokensPerDay: Math.round(maxTokensPerVideo * videos * loopFactor),
    minCostPerDayUsd,
    maxCostPerDayUsd,
    minCostPerDayIdr: Math.round(minCostPerDayUsd * config.idrPerUsd),
    maxCostPerDayIdr: Math.round(maxCostPerDayUsd * config.idrPerUsd),
    monthlyCostMinUsd: minCostPerDayUsd * 30,
    monthlyCostMaxUsd: maxCostPerDayUsd * 30,
    avgGenerationsPerDay,
    recommendedAccountsRange: [recommendedAccountsMin, recommendedAccountsMax] as [number, number],
  };
}

export function formatIdr(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export interface ResearchNichePreset {
  id: string;
  label: string;
  searchQueries: string[];
  keywords: string[];
  excludeKeywords?: string[];
}

export const RESEARCH_NICHES: ResearchNichePreset[] = [
  {
    id: '',
    label: 'Semua Lagi Laris',
    searchQueries: [],
    keywords: [],
  },
  {
    id: 'furniture rumah minimalis estetik',
    label: 'Furniture & Rumah',
    searchQueries: [
      'rak lemari meja minimalis estetik',
      'organizer penyimpanan kamar rumah',
      'meja lipat nakas tempat tidur estetik',
      'lemari plastik portable troli dapur',
      'hanger jemuran baju sprei karpet minimalis',
      'kotak penyimpanan storage serbaguna estetik',
    ],
    keywords: [
      'furniture',
      'furnitur',
      'rak',
      'lemari',
      'wardrobe',
      'cabinet',
      'meja',
      'kursi',
      'sofa',
      'bean bag',
      'nakas',
      'laci',
      'troli',
      'organizer',
      'penyimpanan',
      'storage',
      'kotak simpan',
      'sprei',
      'selimut',
      'gorden',
      'karpet',
      'cermin',
      'jemuran',
      'hanger',
      'gantungan baju',
      'sapu',
      'pel',
      'keset',
      'perlengkapan rumah',
    ],
    excludeKeywords: ['skincare', 'serum', 'liptint', 'lipstick', 'daster', 'mukena', 'kipas', 'panci', 'wajan', 'wok'],
  },
  {
    id: 'alat dapur praktis viral',
    label: 'Alat Dapur',
    searchQueries: [
      'alat dapur masak praktis viral',
      'panci wajan chopper rice cooker',
      'blender mini frother pisau dapur set',
      'tumbler thermos botol minum stainless',
      'wadah makanan kotak makan kedap udara',
      'air fryer teko listrik kompor portable',
    ],
    keywords: [
      'dapur',
      'kitchen',
      'kitchenware',
      'masak',
      'cookware',
      'panci',
      'wajan',
      'wok',
      'pan',
      'grill',
      'blender',
      'chopper',
      'juicer',
      'mixer',
      'frother',
      'rice cooker',
      'magic com',
      'slow cooker',
      'pisau',
      'talenan',
      'oil pot',
      'saringan',
      'spatula',
      'sendok',
      'piring',
      'gelas',
      'tumbler',
      'mug',
      'thermos',
      'thermal',
      'botol minum',
      'teko',
      'air fryer',
      'oven',
      'kompor',
      'kotak makan',
      'lunch box',
      'food container',
      'food cabinet',
      'electronic dapur',
      'elektronik dapur',
    ],
  },
  {
    id: 'skincare kecantikan viral',
    label: 'Skincare & Beauty',
    searchQueries: [
      'skincare serum sunscreen viral',
      'liptint cushion kecantikan viral',
      'peeling serum niacinamide brightening viral',
      'moisturizer toner cleanser wajah glowing',
      'bedak maskara eyebrow lip cream viral',
      'parfum wanita body lotion hair dryer',
    ],
    keywords: [
      'skincare',
      'kecantikan',
      'beauty',
      'serum',
      'peeling',
      'toner',
      'moisturizer',
      'pelembab',
      'sunscreen',
      'sunblock',
      'cleanser',
      'facial',
      'sabun muka',
      'masker wajah',
      'sheet mask',
      'niacinamide',
      'retinol',
      'salicylic',
      'pdrn',
      'brightening',
      'glowing',
      'acne',
      'jerawat',
      'liptint',
      'lip tint',
      'lipstick',
      'lipgloss',
      'lip cream',
      'cushion',
      'foundation',
      'bedak',
      'maskara',
      'eyebrow',
      'blush',
      'eyeshadow',
      'parfum',
      'body lotion',
      'bodycare',
      'catokan',
      'hair dryer',
      'hairdryer',
      'perawatan kulit',
    ],
  },
  {
    id: 'aksesoris hp gadget unik',
    label: 'Gadget & HP',
    searchQueries: [
      'aksesoris hp gadget unik',
      'powerbank tws tripod phone holder hp',
      'earphone headset bluetooth wireless viral',
      'fast charger kabel type c magsafe hp',
      'fan cooler hp gaming sarung jempol hp',
      'speaker bluetooth keyboard wireless smartwatch',
    ],
    keywords: [
      'gadget',
      'hp',
      'handphone',
      'smartphone',
      'ponsel',
      'iphone',
      'android',
      'samsung',
      'xiaomi',
      'oppo',
      'vivo',
      'realme',
      'aksesoris hp',
      'aksesoris handphone',
      'aksesoris komputer',
      'gaming',
      'sarung jempol',
      'case hp',
      'casing',
      'tempered glass',
      'charger',
      'adapter',
      'fast charging',
      'kabel data',
      'usb',
      'type-c',
      'type c',
      'lightning',
      'powerbank',
      'power bank',
      'magsafe',
      'tws',
      'earphone',
      'earbuds',
      'headset',
      'headphone',
      'soundbar',
      'speaker',
      'audio',
      'bluetooth',
      'wireless',
      'holder',
      'phone holder',
      'stand hp',
      'tripod',
      'tongsis',
      'selfie',
      'gimbal',
      'stabilizer',
      'ring light',
      'mic',
      'microphone',
      'smartwatch',
      'smart watch',
      'cooler hp',
      'fan cooler',
      'pendingin hp',
      'kipas mini',
      'kipas portable',
      'kipas lipat',
      'keyboard',
      'mouse',
      'webcam',
      'stylus',
      'otg',
      'hub',
      'monitor',
      'led bar',
    ],
    excludeKeywords: [
      'panci',
      'wajan',
      'wok',
      'chopper',
      'rice cooker',
      'lemari',
      'daster',
      'mukena',
      'skincare',
      'lampu camping',
      'lampu emergency',
      'solar panel',
      'lentera',
    ],
  },
];

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWholeToken(haystack: string, phrase: string): boolean {
  const escaped = escapeRegexLiteral(phrase.trim().toLowerCase());
  if (!escaped) return false;
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(haystack);
}

export function getResearchNichePreset(niche?: string): ResearchNichePreset | undefined {
  const trimmed = (niche || '').trim().toLowerCase();
  if (!trimmed) return undefined;
  return RESEARCH_NICHES.find((n) => n.id.toLowerCase() === trimmed || n.label.toLowerCase() === trimmed);
}

export interface ProductNicheCandidate {
  productName?: string;
  category?: string;
  tiktokShowcaseTitle?: string;
  tiktokProductQuery?: string;
}

export function scoreProductNicheMatch(product: ProductNicheCandidate, niche?: string): number {
  const trimmed = (niche || '').trim();
  if (!trimmed) return 0;

  const haystack = [
    product.productName || '',
    product.category || '',
    product.tiktokShowcaseTitle || '',
    product.tiktokProductQuery || '',
  ]
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!haystack) return 0;

  const preset = getResearchNichePreset(trimmed);
  if (preset && preset.keywords.length > 0) {
    if (preset.excludeKeywords?.some((ex) => hasWholeToken(haystack, ex))) {
      return 0;
    }
    let hits = 0;
    for (const kw of preset.keywords) {
      if (hasWholeToken(haystack, kw)) hits += 1;
    }
    return hits;
  }

  const tokens = trimmed
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  let hits = 0;
  for (const tok of tokens) {
    if (hasWholeToken(haystack, tok)) hits += 1;
  }
  return hits;
}

export function matchesProductNiche(product: ProductNicheCandidate, niche?: string): boolean {
  if (!(niche || '').trim()) return true;
  return scoreProductNicheMatch(product, niche) > 0;
}

/**
 * Extract ByteDance / TikTok Shop numeric product IDs (typically 19 digits starting with 17...)
 * from a Tokopedia or TikTok Shop URL path, ignoring query params like search_id/whid.
 */
export function extractProductIdsFromUrl(url?: string): string[] {
  if (!url) return [];
  const pathOnly = url.split('?')[0].split('#')[0];
  const matches = pathOnly.match(/\b17\d{15,21}\b/g) || [];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const id of matches) {
    if (!seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  return unique;
}
