import type {
  ModelId,
  ProductSeed,
  ProductSkillType,
  StoryboardPanel,
} from '../shared/types';
import { callLiveLlmIfConfigured } from './liveLlm';
import { MODEL_SPECS } from '../shared/models';

export type ActiveSkillName =
  | 'prompt-affliate-furniture'
  | '10-s-tiktok-affiliate-storyboard-video-prompt-generator-10s';

export interface SkillDesignResult {
  skillUsed: ActiveSkillName;
  storyboard: StoryboardPanel[];
  videoTitle: string;
  caption: string;
  hashtags: string[];
  promptCanvas1: string;
  captionCanvas2: string;
  modelVisualAnchor?: string;
  productVisualAnchor?: string;
  usedLiveLlm: boolean;
  llmProviderError?: string;
  tokensUsed: number;
}

const FURNITURE_REGEXES: RegExp[] = [
  /\bfurnitur[ae]?\b/i,
  /\bperabot(?:an)?\b/i,
  /\bmeja\b/i,
  /\bkursi\b/i,
  /\brak\b/i,
  /\blemari\b/i,
  /\bsofa\b/i,
  /\bbean\s*bag\b/i,
  /\bkasur\b/i,
  /\bmatras\b/i,
  /\bdipan\b/i,
  /\branjang\b/i,
  /\bnakas\b/i,
  /\bkabinet\b/i,
  /\bcredenza\b/i,
  /\blaci\b/i,
  /\bbuf+et\b/i,
  /\bbangku\b/i,
  /\bstool\b/i,
  /\bottoman\b/i,
  /\bbench\b/i,
  /\bcermin\b/i,
  /\bstanding\s*mirror\b/i,
  /\bstand\s*hanger\b/i,
  /\bgantungan\s*baju\b/i,
  /\bjemuran\b/i,
  /\bambalan\b/i,
  /\bpartisi\b/i,
  /\btroll?ey\b/i,
  /\btroli\b/i,
  /\bkontainer\b/i,
  /\bkotak\s*(?:penyimpanan|sepatu)\b/i,
  /\bkeranjang\s*(?:baju|laundry|pakaian)\b/i,
  /\bperlengkapan\s*(?:rumah|kamar)\b/i,
  /\bdekorasi\s*rumah\b/i,
  /\brumah\s*estetik\b/i,
  /\bhome\s*(?:&|and)?\s*living\b/i,
  /\b(?:desk|table)\s*organizer\b/i,
  /\bkarpet\b/i,
  /\btirai\b/i,
  /\bgordyn\b/i,
  /\bgorden\b/i,
];

export function normalizeDimensionsCm(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const normalized = raw
    .replace(/sentimeter/gi, 'cm')
    .replace(/(\d)\s*(?:cm)?\s*[\u00d7*x]\s*(?=(?:[plt]\s*[:=]?\s*)?\d)/gi, '$1 x ')
    .replace(/\s*cm\b/gi, ' cm')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return undefined;

  // Match 3D (e.g. 108 x 108 x 85) or 2D (e.g. 80 x 40) dimensions without greedy \s* traps
  const threeD = normalized.match(
    /(\d+(?:[.,]\d+)?)\s+x\s+(?:[plt]\s*[:=]?\s*)?(\d+(?:[.,]\d+)?)\s+x\s+(?:[plt]\s*[:=]?\s*)?(\d+(?:[.,]\d+)?)/i
  );
  if (threeD) {
    return `${threeD[1]} x ${threeD[2]} x ${threeD[3]} cm`;
  }

  const twoD = normalized.match(
    /(\d+(?:[.,]\d+)?)\s+x\s+(?:[plt]\s*[:=]?\s*)?(\d+(?:[.,]\d+)?)/i
  );
  if (twoD) {
    return `${twoD[1]} x ${twoD[2]} cm`;
  }

  const singleLabeled = normalized.match(
    /\b((?:diameter|panjang|lebar|tinggi|tebal|ukuran)\s*\d+(?:[.,]\d+)?)\s*cm\b/i
  );
  if (singleLabeled) {
    return `${singleLabeled[1].replace(/\s+/g, ' ').trim()} cm`;
  }

  if (!/\d/.test(normalized)) return undefined;
  return /\bcm\b/i.test(normalized) ? normalized : `${normalized} cm`;
}

export function extractDimensionsCm(text?: string | null): string | undefined {
  if (!text) return undefined;
  const hasCmUnit = /\b\d[\d\s.,*x\u00d7a-z:=-]*\b(cm|sentimeter)\b/i.test(text);
  const prepped = text
    .replace(/sentimeter/gi, 'cm')
    .replace(/(\d)\s*(cm)?\s*[\u00d7*x]\s*(?=(?:[plt]\s*[:=]?\s*)?\d)/gi, (_, d, u) => `${d}${u ? ' cm' : ''} x `);

  // Match explicit 3-dimension or 2-dimension expression that carries cm at least once nearby
  const dimRx = /(\d+(?:[.,]\d+)?(?:\s*cm)?\s+x\s+\d+(?:[.,]\d+)?(?:\s*cm)?(?:\s+x\s+\d+(?:[.,]\d+)?(?:\s*cm)?)?)/gi;
  for (const m of prepped.matchAll(dimRx)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const windowStr = prepped.slice(start, Math.min(prepped.length, end + 16));
    if (/\bcm\b/i.test(windowStr)) {
      return normalizeDimensionsCm(m[0]);
    }
  }

  if (!hasCmUnit) return undefined;

  const labeled = text.match(
    /\b((?:p|panjang|l|lebar|t|tinggi|diameter)\s*[:=]?\s*\d+(?:[.,]\d+)?\s*(?:cm)?(?:\s*[,;/]\s*(?:p|panjang|l|lebar|t|tinggi)\s*[:=]?\s*\d+(?:[.,]\d+)?\s*(?:cm)?){0,2})\s*(?:cm|sentimeter)\b/i
  );
  if (labeled) {
    const nums = labeled[0].match(/\d+(?:[.,]\d+)?/g);
    if (nums && nums.length >= 2) {
      return `${nums.slice(0, 3).join(' x ')} cm`;
    }
  }

  const single = text.match(/\b(diameter|panjang|lebar|tinggi|ukuran)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(?:cm|sentimeter)\b/i);
  if (single) {
    return `${single[1].toLowerCase()} ${single[2]} cm`;
  }
  return undefined;
}

export function detectSkillForProduct(
  product: ProductSeed,
  preferred: ProductSkillType = 'auto'
): ActiveSkillName {
  if (preferred === 'furniture') {
    return 'prompt-affliate-furniture';
  }
  if (preferred === 'bebas') {
    return '10-s-tiktok-affiliate-storyboard-video-prompt-generator-10s';
  }
  const haystack = `${product.productName} ${product.tiktokShowcaseTitle ?? ''} ${product.category}`;
  const isFurniture = FURNITURE_REGEXES.some((rx) => rx.test(haystack));
  if (isFurniture) {
    return 'prompt-affliate-furniture';
  }
  if (product.skillType === 'furniture' && product.researchSource === 'manual') {
    return 'prompt-affliate-furniture';
  }
  return '10-s-tiktok-affiliate-storyboard-video-prompt-generator-10s';
}

/**
 * Strip strictly forbidden multi-frame / collage trigger words from Canvas 1 prompt
 * so Google Flow opens directly into a continuous single-camera 9:16 live-action frame.
 */
export function sanitizeAntiGridPrompt(raw: string): string {
  return raw
    .replace(/\b(split[-\s]?screen|story\s?board|kolase|collage|grid)\b/gi, 'single scene')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const HANGING_ID_WORDS = new Set([
  'yang',
  'dengan',
  'dan',
  'atau',
  'untuk',
  'di',
  'ke',
  'dari',
  'pada',
  'secara',
  'serta',
  'hingga',
  'karena',
  'agar',
  'sebagai',
  'buat',
  'udah',
]);

const RESEARCH_METRIC_NOISE_RX =
  /(tren\s*7h|permintaan\s*[>≥]\s*kreator|toko\s+kompetitor|komisi\s+rp|stok\s+[\d.,]+|skor\s+\d+\/100|free\s+sample|performa\s+7\s*hari|kompetisi\s+kreator|siap\s+taut\s+keranjang|promo\s+tiktok\s+shop)/i;

const APPAREL_PRODUCT_RX =
  /\b(daster|dress|gaun|baju|kemeja|blouse|atasan|kaos|t-?shirt|jaket|hoodie|cardigan|sweater|celana|rok|gamis|tunik|kebaya|mukena|hijab|kerudung|jilbab|piyama|setelan|outerwear|jumpsuit|pakaian)\b/i;

export function isWearableApparelProduct(product: Pick<ProductSeed, 'productName' | 'tiktokShowcaseTitle' | 'category'>): boolean {
  const hay = `${product.productName} ${product.tiktokShowcaseTitle ?? ''} ${product.category ?? ''}`;
  return APPAREL_PRODUCT_RX.test(hay);
}

/**
 * Strip internal research dashboard stats (e.g. "Tren 7h Hijau", "Stok 6.611",
 * "Komisi Rp9.049") so analytics never leak into video prompts or voiceover scripts.
 */
export function sanitizeProductSellingPointsForVideo(points?: string[]): string[] {
  if (!points?.length) return [];
  const cleaned: string[] = [];
  for (const raw of points) {
    const subParts = raw
      .split(/[·|;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 4 && !RESEARCH_METRIC_NOISE_RX.test(s));
    for (const part of subParts) {
      if (!cleaned.includes(part)) cleaned.push(part);
    }
  }
  return cleaned;
}

function cleanIndonesianPhrase(raw: string, maxWords = 4): string {
  const words = raw
    .replace(/\s+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, maxWords);
  while (words.length > 2 && HANGING_ID_WORDS.has(words[words.length - 1].toLowerCase().replace(/[^a-z]/g, ''))) {
    words.pop();
  }
  return words.join(' ').trim();
}

/**
 * Enforce TikTok Shop Affiliate policy compliance on generated titles, scripts,
 * subtitles, and captions (no volatile hardcoded currency prices, no false urgency,
 * no exaggerated medical/body claims, no unverified superlatives).
 */
export function enforceTikTokAffiliateCompliance(raw: string): string {
  return raw
    .replace(/\b(?:cuma|hanya|mulai|promo)?\s*rp\.?\s*\d[\d.,]*(?:\s*(?:ribuan|ribu|rb|juta|jt))?\b/gi, 'harga promo keranjang')
    .replace(/\b(?:stok\s+(?:terbatas|hampir\s+habis)|habis\s+hari\s+ini|cuma\s+hari\s+ini)\b/gi, 'promo aktif sekarang')
    .replace(/\b(?:bikin\s+(?:badan\s+)?langsing|kurus\s+instan|putih\s+(?:instan|permanen)|menyembuhkan|mengobati|pasti\s+sembuh|muat\s+seratus\s+kilo|100%\s+ampuh|anti\s+pecah\s+selamanya|termurah\s+sedunia)\b/gi, 'nyaman dipakai harian')
    .replace(/\bwajib\s+punya\b/gi, 'pilihan praktis')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildDeterministicActsAndScript(params: {
  product: ProductSeed;
  skillUsed: ActiveSkillName;
}): {
  lines: [string, string, string, string, string, string, string, string];
  fullScript: string;
  videoTitle: string;
  caption: string;
  hashtags: string[];
} {
  const { product, skillUsed } = params;
  const shortName = product.productName
    .replace(/\b(serbaguna|minimalis|wireless|portable|premium|jumbo)\b/gi, '')
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join(' ');
  const cleanPoints = sanitizeProductSellingPointsForVideo(product.sellingPoints);
  const pt1 = enforceTikTokAffiliateCompliance(
    cleanIndonesianPhrase(cleanPoints[0] || (isWearableApparelProduct(product) ? 'bahan adem halus' : 'bahan kokoh tebal'), 4)
  );
  const pt2 = enforceTikTokAffiliateCompliance(
    cleanIndonesianPhrase(cleanPoints[1] || (isWearableApparelProduct(product) ? 'potongan rapi nyaman' : 'desain praktis awet'), 4)
  );
  const catSlug = product.category.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16) || 'Affiliate';
  const prodSlug = shortName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 18) || 'ProdukViral';

  if (skillUsed === 'prompt-affliate-furniture') {
    const cleanDim = normalizeDimensionsCm(
      product.dimensionsCm || extractDimensionsCm(`${product.productName} ${product.tiktokShowcaseTitle ?? ''} ${cleanPoints.join(' ')}`)
    );
    const dimText = cleanDim
      ? `Ukuran ${cleanDim.replace(/\s*x\s*/gi, 'x')}`
      : 'Ukuran pas standar cm';
    const line1A = 'Ruangan berantakan bikin sempit?';
    const line1B = `Pakai ${shortName} ini!`;
    const line2A = dimText;
    const line2B = /kokoh|kuat|tebal|tahan/i.test(pt2) ? pt2 : 'Material tebal sangat kokoh';
    const line3A = 'Semua barang tersusun rapi';
    const line3B = 'Kamar langsung lega nyaman';
    const line4A = 'Cek detail produknya';
    const line4B = 'klik keranjang kuning sekarang!';

    const hashtags = [`#${prodSlug}`, '#FurnitureEstetik', '#DekorasiRumah', '#RacunTikTok', '#TikTokShop'].slice(0, 5);
    const videoTitle = enforceTikTokAffiliateCompliance(`${shortName} Bikin Ruangan Rapi`.split(/\s+/).slice(0, 8).join(' '));
    const caption = enforceTikTokAffiliateCompliance(
      `${shortName}${product.dimensionsCm ? ` (${product.dimensionsCm})` : ''} material kokoh dan hemat ruang untuk menata rumah lebih rapi. Cek detail dan varian lengkap di keranjang kuning!`
    );

    return {
      lines: [line1A, line1B, line2A, line2B, line3A, line3B, line4A, line4B],
      fullScript: `${line1A} ${line1B} ${line2A}, ${line2B}. ${line3A}, ${line3B}. ${line4A} ${line4B}`,
      videoTitle,
      caption,
      hashtags,
    };
  }

  const isApparel = isWearableApparelProduct(product);
  const line1A = isApparel ? 'Cari outfit nyaman harian?' : 'Cari perlengkapan praktis harian?';
  const line1B = `Lihat ${shortName} ini!`;
  const line2A = pt1 || 'Bahan halus rapi';
  const line2B = pt2 || 'Detail potongan pas';
  const line3A = isApparel ? 'Nyaman dipakai seharian' : 'Praktis dipakai setiap hari';
  const line3B = isApparel ? 'Motif dan warnanya persis' : 'Fungsi sesuai kebutuhan harian';
  const line4A = 'Cek varian dan detailnya';
  const line4B = 'klik keranjang kuning sekarang!';

  const hashtags = [`#${prodSlug}`, `#${catSlug}`, '#FypTikTok', '#RacunTikTok', '#TikTokShop'].slice(0, 5);
  const videoTitle = enforceTikTokAffiliateCompliance(`${shortName} Detail Asli`.split(/\s+/).slice(0, 8).join(' '));
  const caption = enforceTikTokAffiliateCompliance(
    `Detail asli ${shortName}: ${pt1.toLowerCase()}, ${pt2.toLowerCase()}. Cek spesifikasi dan pilihan warnanya langsung di keranjang kuning!`
  );

  return {
    lines: [line1A, line1B, line2A, line2B, line3A, line3B, line4A, line4B],
    fullScript: `${line1A} ${line1B} ${line2A}, ${line2B}. ${line3A}, ${line3B}. ${line4A} ${line4B}`,
    videoTitle,
    caption,
    hashtags,
  };
}

function buildDeterministic12Panels(
  product: ProductSeed,
  skillUsed: ActiveSkillName,
  lines: [string, string, string, string, string, string, string, string]
): StoryboardPanel[] {
  const isFurn = skillUsed === 'prompt-affliate-furniture';
  const p1 = product.sellingPoints[0] ?? 'Kualitas material tebal';
  const p2 = product.sellingPoints[1] ?? 'Praktis dipakai harian';
  const normalizedDim = normalizeDimensionsCm(
    product.dimensionsCm || extractDimensionsCm(`${product.productName} ${product.tiktokShowcaseTitle ?? ''}`)
  );
  const dim = normalizedDim ? `ukuran ${normalizedDim}` : 'detail ukuran cm & struktur fisik';
  const ranges = [
    '0.0s-0.8s',
    '0.8s-1.6s',
    '1.6s-2.5s',
    '2.5s-3.3s',
    '3.3s-4.2s',
    '4.2s-5.0s',
    '5.0s-5.8s',
    '5.8s-6.7s',
    '6.7s-7.5s',
    '7.5s-8.3s',
    '8.3s-9.2s',
    '9.2s-10.0s',
  ];

  const panels: Array<[string, string, string, string]> = isFurn
    ? [
        [`Scene 1 - Hook: Model perempuan memegang/menunjuk ${product.productName} di ruangan cerah dengan ekspresi antusias | SFX: Whoosh!`, 'Dynamic push-in', lines[0], lines[0].toUpperCase()],
        [`Scene 2 - Keunggulan Fisik & Ukuran: Model memperlihatkan ${dim} dan struktur fisik ${product.productName} dari dekat | SFX: Klik/Pop!`, 'Smooth close-up', lines[1], lines[1].toUpperCase()],
        [`Scene 3 - Variasi & Detail: Model menunjukkan detail sudut/kompartemen ${product.productName} | SFX: Pop Pop!`, 'Detail pan 45°', lines[2], lines[2].toUpperCase()],
        [`Scene 4 - Penggunaan Nyata: Model menata barang pada ${product.productName} secara rapi dan estetik | SFX: Ding!`, 'Medium steady', lines[3], lines[3].toUpperCase()],
        [`Scene 5 - Daya Tahan Material: Close-up tangan model mengetuk/menguji kekokohan material ${p1} | SFX: Click/Stretch!`, 'Macro 60mm', lines[4], lines[4].toUpperCase()],
        [`Scene 6 - Kemudahan Perawatan: Model memperagakan fitur praktis ${p2} dengan mudah | SFX: Splash/Swoosh!`, 'Slider lateral', lines[4], lines[4].toUpperCase()],
        [`Scene 7 - Bukti Nyata Before-After: Reaksi puas model melihat ruangan langsung tertata rapi | SFX: Ting!`, 'Wide room shot', lines[5], 'TERBUKTI RAPI!'],
        [`Scene 8 - Hemat Tempat: Model menggeser/menempatkan ${product.productName} rapi di sudut ruangan | SFX: Whoosh/Klik!`, 'Smooth pan', lines[5], 'HEMAT TEMPAT'],
        [`Scene 9 - Estetika & Nilai: Model tersenyum bersama ${product.productName} di latar ruang cerah | SFX: Ding!`, 'Portrait glow', 'Material rapi & fungsional', 'MATERIAL RAPI!'],
        [`Scene 10 - Kelengkapan: Tampilan penuh ${product.productName} dengan pose jempol puas model | SFX: Pop!`, 'Hero full frame', lines[6], 'SESUAI ETALASE'],
        [`Scene 11 - Sorotan Detail Produk: Zoom jelas ke fisik produk agar sama persis dengan etalase | SFX: Whoosh!`, 'Zoom pulse', lines[6], 'CEK KERANJANG'],
        [`Scene 12 - Closing CTA: Hero shot model menunjuk ikon keranjang kuning kiri bawah | SFX: Ding + Musik Upbeat`, 'Clean hero close', lines[7], 'KLIK KERANJANG!'],
      ]
    : [
        [`Scene 1 - Hook: Model perempuan antusias menunjukkan ${product.productName} ke kamera | SFX: Whoosh!`, 'Whip push-in', lines[0], lines[0].toUpperCase()],
        [`Scene 2 - Keunggulan Fisik: Close-up detail & kualitas fisik ${product.productName} | SFX: Klik/Pop!`, 'Macro close-up', lines[1], lines[1].toUpperCase()],
        [`Scene 3 - Variasi & Detail: Sudut detail warna/tekstur ${product.productName} | SFX: Pop Pop!`, 'Orbital pan 45°', lines[2], lines[2].toUpperCase()],
        [`Scene 4 - Penggunaan Nyata: Model menggunakan ${product.productName} sesuai fungsi utamanya | SFX: Ding!`, 'Medium action', lines[3], lines[3].toUpperCase()],
        [`Scene 5 - Daya Tahan Material: Close-up tangan menguji performa/material ${p1} | SFX: Click/Stretch!`, 'Macro dolly', lines[4], lines[4].toUpperCase()],
        [`Scene 6 - Kemudahan Fitur: Model mendemonstrasikan fitur praktis ${p2} | SFX: Splash/Swoosh!`, 'Slider lateral', lines[4], lines[4].toUpperCase()],
        [`Scene 7 - Bukti Nyata: Ekspresi puas model melihat hasil pemakaian langsung | SFX: Ting!`, 'Clean close portrait', lines[5], 'NYATA JELAS!'],
        [`Scene 8 - Kepraktisan: Model menampilkan ${product.productName} dengan jelas & natural | SFX: Whoosh/Klik!`, 'Smooth pan', lines[5], 'DETAIL SESUAI'],
        [`Scene 9 - Estetika & Nilai: Model tersenyum dengan ${product.productName} di ruangan cerah | SFX: Ding!`, 'Portrait glow', 'Kualitas bahan terjaga', 'DETAIL RAPI!'],
        [`Scene 10 - Kelengkapan: Model menunjukkan detail produk secara utuh dengan jempol puas | SFX: Pop!`, 'Medium hero', lines[6], 'SESUAI FOTO!'],
        [`Scene 11 - Sorotan Keranjang: Zoom jelas ke produk utama dengan warna asli akurat | SFX: Whoosh!`, 'Zoom pulse', lines[6], 'CEK KERANJANG'],
        [`Scene 12 - Closing CTA: Hero shot model menunjuk keranjang kuning kiri bawah | SFX: Ding + Musik Upbeat`, 'Static clean hero', lines[7], 'KLIK KERANJANG!'],
      ];

  return panels.map(([visualPrompt, camera, dialogue, subtitleLine], idx) => ({
    panel: idx + 1,
    timeRange: ranges[idx],
    visualPrompt,
    camera,
    dialogue,
    subtitleLine,
  }));
}

function assembleCanvas1Prompt(params: {
  product: ProductSeed;
  skillUsed: ActiveSkillName;
  modelDescription: string;
  modelVisualAnchor?: string;
  productVisualAnchor?: string;
  isApparel?: boolean;
  productHasOtherPerson?: boolean;
  hasModelPhoto: boolean;
  hasProductPhoto: boolean;
  lines: [string, string, string, string, string, string, string, string];
  fullScript: string;
}): string {
  const {
    product,
    skillUsed,
    modelDescription,
    modelVisualAnchor,
    productVisualAnchor,
    isApparel,
    productHasOtherPerson,
    hasModelPhoto,
    hasProductPhoto,
    lines,
    fullScript,
  } = params;
  const normalizedDim = normalizeDimensionsCm(
    product.dimensionsCm || extractDimensionsCm(`${product.productName} ${product.tiktokShowcaseTitle ?? ''}`)
  );
  const cleanPoints = sanitizeProductSellingPointsForVideo(product.sellingPoints);
  const specParts = [
    product.productName,
    normalizedDim ? `exact physical dimensions ${normalizedDim}` : '',
    cleanPoints.slice(0, 2).join(', '),
  ].filter(Boolean);

  const resolvedModelDesc =
    modelVisualAnchor?.trim() ||
    modelDescription?.trim() ||
    'the exact Indonesian woman from Reference Image 1';
  const resolvedProductDesc =
    productVisualAnchor?.trim() ||
    `${product.productName}${normalizedDim ? ` (${normalizedDim})` : ''}${cleanPoints[0] ? `, ${cleanPoints[0]}` : ''}`;

  const modelIndexNote = hasModelPhoto
    ? `IMAGE 1 STRICT MODEL IDENTITY LOCK: Keep the EXACT person from the 1st uploaded reference image (${resolvedModelDesc}) in EVERY frame — identical face geometry, eyes, nose, lips, skin tone, hairstyle/hijab, and body proportions. Do NOT swap faces, blend faces, or invent another presenter.`
    : `MODEL SUBJECT: ${resolvedModelDesc}, consistent facial features and appearance across every frame.`;

  const apparelOrProductLock = (() => {
    if (!hasProductPhoto) {
      return `PRODUCT LOCK: Accurately showcase "${resolvedProductDesc}" cleanly in natural lighting without distortion.`;
    }
    if (isApparel) {
      return `IMAGE 2 STRICT APPAREL & PRODUCT LOCK: Dress ONLY the exact woman from Image 1 wearing the EXACT garment "${product.productName}" shown in the 2nd uploaded reference image (${resolvedProductDesc}). Keep 100% identical fabric color, pattern/motif, neckline, sleeve style, dress length, and drape.${
        productHasOtherPerson || hasModelPhoto
          ? ' IMPORTANT: Completely discard/ignore any other model face or hair inside Reference Image 2 — keep ONLY the face, hair/hijab, and body of Reference Image 1.'
          : ''
      }`;
    }
    return `IMAGE 2 STRICT PRODUCT FIDELITY LOCK (ANTI-MISMATCH): The item shown and held by the presenter MUST match the EXACT physical product in the 2nd uploaded reference image ("${product.productName}": ${resolvedProductDesc})${
      normalizedDim ? `, scale ${normalizedDim}` : ''
    }. Keep 100% identical shape, true-to-life color, label/graphics, material texture, and proportions across every frame — NEVER substitute a generic lookalike or alter product parts.${
      productHasOtherPerson
        ? ' Ignore any secondary hand/person inside Reference Image 2 and keep ONLY the product itself with Reference Image 1 presenter.'
        : ''
    }`;
  })();

  const usageBeat = isApparel
    ? `model turns slightly and pinches/shows the real fabric texture, motif, and stitching of ${product.productName} with natural five fingers while speaking without pause`
    : skillUsed === 'prompt-affliate-furniture'
    ? `model visually indicates the real physical scale (${normalizedDim || 'compact room-fit cm dimensions'}) with her hand span and tests the sturdiness of ${product.productName} with five natural fingers while pronouncing the cm measurement`
    : `model holds and shows clear close-up angles of ${product.productName} with five natural fingers without blocking key product details`;

  const actionBeat = isApparel
    ? `modeling ${product.productName} naturally in bright neutral light so full cut, color, and pattern stay crystal clear`
    : skillUsed === 'prompt-affliate-furniture'
    ? `neatly organizing everyday items on or beside ${product.productName} in the room`
    : `actively demonstrating ${product.productName} in realistic daily use with crisp focus`;

  const rawPrompt = [
    `Full-screen vertical 9:16 live-action TikTok Shop affiliate video, 1080x1920, single continuous camera opening immediately at 0.00s in neutral daylight studio lighting (accurate true colors, zero dark tint, no watermark) showcasing ${specParts.join(' · ')}.`,
    modelIndexNote,
    apparelOrProductLock,
    `TIKTOK SHOP VIDEO QUALITY & COMPLIANCE: Keep the exact product sharp, uncropped, and clearly visible in-frame for at least 85% of the clip so it matches the linked TikTok Yellow Basket item 1:1. Natural human hands (five fingers, no warping or melting into object), zero garbled floating text overlays, zero fake price tags.`,
    `4-ACT CONTINUOUS SPEECH SEQUENCE (0.00s - 9.80s, ZERO EMPTY GAPS):`,
    `- Act 1 - Hook & Reveal (0.00s - 2.30s): Smooth push-in on the exact Image 1 model presenting the exact Image 2 product while speaking briskly in Indonesian. Single-line safe-zone subtitle swaps cleanly: (0.00s-1.15s) "${lines[0]}" -> (1.15s-2.30s) "${lines[1]}". SFX: subtle whoosh.`,
    `- Act 2 - Physical Proof (2.30s - 5.00s): Smooth close-up as ${usageBeat}. Single-line safe-zone subtitle: (2.30s-3.65s) "${lines[2]}" -> (3.65s-5.00s) "${lines[3]}". SFX: soft click.`,
    `- Act 3 - Real-Life Use (5.00s - 7.50s): Medium shot showing model ${actionBeat}. Single-line safe-zone subtitle: (5.00s-6.25s) "${lines[4]}" -> (6.25s-7.50s) "${lines[5]}". SFX: soft ding.`,
    `- Act 4 - Closing CTA (7.50s - 9.80s): Hero shot of smiling Image 1 model beside the intact Image 2 product pointing toward the bottom-left yellow shopping basket icon. Single-line safe-zone subtitle: (7.50s-8.65s) "${lines[6]}" -> (8.65s-9.80s) "${lines[7]}".`,
    `INDONESIAN LIP-SYNC VOICEOVER (0.0s - 9.8s): "${fullScript}"`,
    `SAFE-ZONE SUBTITLE & AUDIO: Place single-line Indonesian captions centered inside the TikTok UI safe zone (62% to 74% vertical position from top, clear of bottom 24% basket/caption bar and right 16% buttons), high-contrast bold white/yellow text with thick black outline, 100% synced to crisp female Indonesian voiceover over light 15% upbeat music.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return sanitizeAntiGridPrompt(rawPrompt);
}

/**
 * Inspect an uploaded model photo using Gemini Vision so `defaultModelDescription`
 * accurately reflects the actual face/hair/hijab/outfit of the uploaded image.
 */
export async function describeUploadedModelPhoto(params: {
  imagePath: string;
  geminiApiKey?: string;
}): Promise<string | null> {
  if (!params.geminiApiKey || params.geminiApiKey.startsWith('••••') || !params.imagePath) {
    return null;
  }
  const res = await callLiveLlmIfConfigured({
    modelId: 'gemini-2.5-flash',
    systemPrompt:
      'Describe ONLY visible physical traits of the Indonesian presenter model in the photo in 1 concise Indonesian sentence (age look, hairstyle/hijab color, top clothing color/style, neutral smile). No preamble.',
    userPrompt:
      'Jelaskan ciri fisik visual persis model pada foto ini dalam 1 kalimat singkat Bahasa Indonesia (tanpa tebakan lokasi yang tidak relevan).',
    imagePaths: [params.imagePath],
    geminiApiKey: params.geminiApiKey,
    maxOutputTokens: 256,
  });
  const text = res?.usedLiveApi ? res.text.replace(/\s+/g, ' ').trim() : '';
  return text && text.length >= 12 ? text.slice(0, 240) : null;
}

export async function buildSkillDesignPackage(params: {
  product: ProductSeed;
  preferredSkill?: ProductSkillType;
  modelDescription: string;
  hasModelPhoto: boolean;
  hasProductPhoto: boolean;
  modelImagePath?: string;
  productImagePath?: string;
  skillContent: string;
  preferredModelId: ModelId;
  geminiApiKey?: string;
  anthropicApiKey?: string;
}): Promise<SkillDesignResult> {
  const detectedDim = normalizeDimensionsCm(
    params.product.dimensionsCm ||
      extractDimensionsCm(
        `${params.product.productName} ${params.product.tiktokShowcaseTitle ?? ''} ${params.product.sellingPoints?.join(' ') ?? ''}`
      )
  );
  const cleanSellingPoints = sanitizeProductSellingPointsForVideo(params.product.sellingPoints);
  const enrichedProduct: ProductSeed = {
    ...params.product,
    dimensionsCm: detectedDim,
    sellingPoints: cleanSellingPoints.length ? cleanSellingPoints : ['Material rapi dan nyaman', 'Detail fisik sesuai etalase'],
  };
  const skillUsed = detectSkillForProduct(enrichedProduct, params.preferredSkill ?? 'auto');
  const isApparel = isWearableApparelProduct(enrichedProduct);
  const fallbackData = buildDeterministicActsAndScript({ product: enrichedProduct, skillUsed });
  let lines = fallbackData.lines;
  let fullScript = fallbackData.fullScript;
  let videoTitle = fallbackData.videoTitle;
  let caption = fallbackData.caption;
  let hashtags = fallbackData.hashtags;
  let storyboard = buildDeterministic12Panels(enrichedProduct, skillUsed, lines);
  let modelVisualAnchor: string | undefined;
  let productVisualAnchor: string | undefined;
  let productHasOtherPerson = isApparel;
  let usedLiveLlm = false;
  let llmProviderError: string | undefined;
  let tokensUsed = 0;

  let activeModel = params.preferredModelId;
  if (
    MODEL_SPECS[activeModel]?.provider === 'anthropic' &&
    !params.anthropicApiKey &&
    params.geminiApiKey
  ) {
    activeModel = 'gemini-2.5-flash';
  }

  // Avoid leaking default sage-top description if the user uploaded a custom model image
  const isCustomModelFile = Boolean(
    params.modelImagePath && !params.modelImagePath.toLowerCase().endsWith('default-model-cewek.jpg')
  );
  const safeModelDescription =
    isCustomModelFile && /atasan rajut sage pastel/i.test(params.modelDescription)
      ? 'wanita muda Indonesia sesuai persis foto referensi model yang diunggah'
      : params.modelDescription;

  if (params.geminiApiKey || params.anthropicApiKey) {
    const isFurn = skillUsed === 'prompt-affliate-furniture';
    const furnitureInstruction = isFurn
      ? `\nKHUSUS SKILL FURNITURE: Produk ini kategori furniture/rumah! WAJIB sebutkan detail ukuran cm ${
          detectedDim ? `("${detectedDim}")` : '(cantumkan ukuran cm realistis produk)'
        } serta kekokohan material secara eksplisit di "lines[2]" (Act 2A) agar diucapkan & tampil di subtitle.`
      : '';
    const attachmentMapping =
      params.modelImagePath && params.productImagePath
        ? 'LAMPIRAN GAMBAR:\n- GAMBAR PERTAMA = FOTO MODEL PRESENTER (kunci wajah, warna kulit, gaya rambut/hijab orang ini 100%).\n- GAMBAR KEDUA = FOTO PRODUK ASLI DARI KERANJANG KUNING TIKTOK (kunci bentuk, warna, motif, potongan, detail fisik produk ini 100%; bila ada orang lain di foto produk, ABAIKAN orang tersebut).'
        : params.modelImagePath
        ? 'LAMPIRAN GAMBAR: Foto Model Presenter yang wajib dijaga kemiripan wajah & penampilannya 100%.'
        : params.productImagePath
        ? 'LAMPIRAN GAMBAR: Foto Produk Asli dari Keranjang Kuning TikTok yang bentuk & warnanya wajib identik 100%.'
        : 'Tidak ada lampiran gambar.';

    const userPrompt = `${attachmentMapping}

Produk: ${enrichedProduct.productName}
${enrichedProduct.tiktokShowcaseTitle ? `Judul Lengkap Etalase: ${enrichedProduct.tiktokShowcaseTitle}` : ''}
Kategori: ${enrichedProduct.category}${isApparel ? ' (Produk Fashion/Busana Pakai)' : ''}
${detectedDim ? `Ukuran cm: ${detectedDim}` : ''}
Keunggulan produk (non-statistik): ${enrichedProduct.sellingPoints.join(', ')}
Deskripsi dasar model: ${safeModelDescription}
Skill aktif: ${skillUsed}${furnitureInstruction}

ATURAN KETAT KUALITAS & ANTI-PELANGGARAN TIKTOK SHOP AFFILIATE:
1. Isi "modelVisualAnchor" dalam bahasa Inggris ringkas berdasarkan GAMBAR PERTAMA SAJA (bentuk wajah, warna kulit, gaya rambut/hijab, pakaian asli; jika produk fashion/daster, tegaskan wajah/rambut tetap dari Gambar Pertama sambil memakai produk Gambar Kedua).
2. Isi "productVisualAnchor" dalam bahasa Inggris spesifik berdasarkan GAMBAR KEDUA SAJA (warna persis, motif/corak, bahan, potongan kerah/lengan/tutup/tombol, proporsi fisik nyata agar 100% identik dengan Keranjang Kuning).
3. Set "productHasOtherPerson": true bila di Gambar Kedua tampak ada manusia memakai/memegang produk.
4. DILARANG menulis harga nominal ("Rp..."), klaim berlebihan ("100% ampuh", "bikin langsing", "muat 100kg", "termurah"), urgensi palsu ("stok habis"), atau angka metrik riset di "lines", "videoTitle", maupun "caption".
5. Tiap elemen "lines" wajib frasa Bahasa Indonesia UTUH 3-5 kata (DILARANG terpotong di kata "yang/dengan/dan/untuk"). CTA "klik keranjang kuning sekarang" HANYA di lines[7].

Keluarkan JSON valid SAJA tanpa markdown:
{
  "modelVisualAnchor": "short exact English visual identity from Image 1",
  "productVisualAnchor": "short exact English physical visual details from Image 2",
  "productHasOtherPerson": true,
  "isWearableApparel": ${isApparel},
  "videoTitle": "judul singkat max 8 kata bebas klaim berlebih",
  "caption": "1-2 kalimat jujur & natural tanpa harga angka mengarah ke keranjang kuning",
  "hashtags": ["#tag1", "#tag2", "#tag3", "#RacunTikTok", "#TikTokShop"],
  "lines": ["1A", "1B", "2A${isFurn ? ` (WAJIB ukuran ${detectedDim || 'cm'})` : ''}", "2B", "3A", "3B", "4A", "klik keranjang kuning sekarang!"],
  "storyboard": [
    {"panel":1,"timeRange":"0.0s-0.8s","visualPrompt":"...","camera":"...","dialogue":"...","subtitleLine":"..."}
  ]
}
Berikan tepat 8 item pada "lines" dan tepat 12 item ringkas pada "storyboard".`;

    const imagePaths = [params.modelImagePath, params.productImagePath].filter(
      (p): p is string => Boolean(p)
    );
    const llmRes = await callLiveLlmIfConfigured({
      modelId: activeModel,
      systemPrompt: params.skillContent,
      userPrompt,
      imagePaths,
      jsonMode: true,
      maxOutputTokens: 8192,
      geminiApiKey: params.geminiApiKey,
      anthropicApiKey: params.anthropicApiKey,
    });

    if (llmRes?.usedLiveApi) {
      usedLiveLlm = true;
      tokensUsed = llmRes.totalTokens;
      try {
        const cleanedRaw = llmRes.text
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/```$/i, '')
          .trim();
        const match = cleanedRaw.match(/\{[\s\S]*\}/);
        if (!match) {
          throw new Error('Output LLM tidak berbentuk JSON lengkap');
        }
        const parsed = JSON.parse(match[0]) as {
          modelVisualAnchor?: string;
          productVisualAnchor?: string;
          productHasOtherPerson?: boolean;
          videoTitle?: string;
          caption?: string;
          hashtags?: string[];
          lines?: string[];
          storyboard?: StoryboardPanel[];
        };
        if (typeof parsed.modelVisualAnchor === 'string' && parsed.modelVisualAnchor.trim().length > 8) {
          modelVisualAnchor = parsed.modelVisualAnchor.trim().slice(0, 260);
        }
        if (typeof parsed.productVisualAnchor === 'string' && parsed.productVisualAnchor.trim().length > 8) {
          productVisualAnchor = parsed.productVisualAnchor.trim().slice(0, 320);
        }
        if (typeof parsed.productHasOtherPerson === 'boolean') {
          productHasOtherPerson = parsed.productHasOtherPerson;
        }
        if (typeof parsed.videoTitle === 'string' && parsed.videoTitle.trim()) {
          videoTitle = enforceTikTokAffiliateCompliance(parsed.videoTitle).split(/\s+/).slice(0, 8).join(' ');
        }
        if (typeof parsed.caption === 'string' && parsed.caption.trim()) {
          caption = enforceTikTokAffiliateCompliance(parsed.caption);
        }
        if (Array.isArray(parsed.hashtags) && parsed.hashtags.length > 0) {
          hashtags = parsed.hashtags
            .map((h) => (h.startsWith('#') ? h : `#${h.replace(/\s+/g, '')}`))
            .slice(0, 5);
        }
        if (Array.isArray(parsed.lines) && parsed.lines.length === 8 && parsed.lines.every((l) => typeof l === 'string' && l.trim())) {
          const compliantLines = parsed.lines.map((l) => enforceTikTokAffiliateCompliance(cleanIndonesianPhrase(l, 6))) as typeof lines;
          lines = compliantLines;
          if (isFurn && !/(\d+\s*(?:cm|sentimeter))/i.test(`${lines[2]} ${lines[3]}`)) {
            lines[2] = detectedDim ? `Ukuran ${detectedDim.replace(/\s*x\s*/gi, 'x')}` : 'Ukuran pas standar cm';
          }
          fullScript = `${lines[0]} ${lines[1]}. ${lines[2]}, ${lines[3]}. ${lines[4]}, ${lines[5]}. ${lines[6]} ${lines[7]}`;
        }
        if (Array.isArray(parsed.storyboard) && parsed.storyboard.length >= 6) {
          storyboard = parsed.storyboard.slice(0, 12);
        }
      } catch (parseErr) {
        llmProviderError = `JSON Vision fallback (${parseErr instanceof Error ? parseErr.message : 'parse error'})`;
      }
    } else if (llmRes?.providerError) {
      llmProviderError = llmRes.providerError;
    }
  }

  // Ensure Panel 2 of storyboard highlights exact cm dimensions for furniture
  if (skillUsed === 'prompt-affliate-furniture' && detectedDim && storyboard[1]) {
    if (!/\bcm\b/i.test(`${storyboard[1].visualPrompt} ${storyboard[1].dialogue} ${storyboard[1].subtitleLine}`)) {
      storyboard[1] = {
        ...storyboard[1],
        visualPrompt: `${storyboard[1].visualPrompt} (Tampilkan perbandingan fisik ukuran ${detectedDim} dengan jelas)`,
        dialogue: lines[2],
        subtitleLine: lines[2].toUpperCase(),
      };
    }
  }

  const promptCanvas1 = assembleCanvas1Prompt({
    product: enrichedProduct,
    skillUsed,
    modelDescription: safeModelDescription,
    modelVisualAnchor,
    productVisualAnchor,
    isApparel,
    productHasOtherPerson,
    hasModelPhoto: params.hasModelPhoto,
    hasProductPhoto: params.hasProductPhoto,
    lines,
    fullScript,
  });

  const cleanHashtags = hashtags.slice(0, 5);
  const captionCanvas2 = `${videoTitle}\n\n${caption}\n\n${cleanHashtags.join(' ')}`.trim();

  return {
    skillUsed,
    storyboard,
    videoTitle,
    caption,
    hashtags: cleanHashtags,
    promptCanvas1,
    captionCanvas2,
    modelVisualAnchor,
    productVisualAnchor,
    usedLiveLlm,
    llmProviderError,
    tokensUsed,
  };
}
