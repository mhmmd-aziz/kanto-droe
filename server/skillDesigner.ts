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
  usedLiveLlm: boolean;
  llmProviderError?: string;
  tokensUsed: number;
}

const FURNITURE_KEYWORDS = [
  'furniture',
  'furnitur',
  'meja',
  'kursi',
  'rak',
  'lemari',
  'sofa',
  'kasur',
  'nakas',
  'kabinet',
  'laci',
  'buffet',
  'bufet',
  'bangku',
  'cermin',
  'kotak penyimpanan',
  'kotak sepatu',
  'perlengkapan rumah',
  'rumah estetik',
  'organizer',
];

export function detectSkillForProduct(
  product: ProductSeed,
  preferred: ProductSkillType = 'auto'
): ActiveSkillName {
  if (preferred === 'furniture' || product.skillType === 'furniture') {
    return 'prompt-affliate-furniture';
  }
  if (preferred === 'bebas' || product.skillType === 'bebas') {
    return '10-s-tiktok-affiliate-storyboard-video-prompt-generator-10s';
  }
  const haystack = `${product.productName} ${product.category} ${product.dimensionsCm ?? ''}`.toLowerCase();
  const isFurniture = FURNITURE_KEYWORDS.some((kw) => haystack.includes(kw));
  return isFurniture
    ? 'prompt-affliate-furniture'
    : '10-s-tiktok-affiliate-storyboard-video-prompt-generator-10s';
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
    .replace(/\b(serbaguna|minimalis|wireless|portable)\b/gi, '')
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join(' ');
  const pt1 = (product.sellingPoints[0] || 'bahan kokoh tebal').split(/\s+/).slice(0, 4).join(' ');
  const pt2 = (product.sellingPoints[1] || 'desain praktis awet').split(/\s+/).slice(0, 4).join(' ');
  const catSlug = product.category.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16) || 'Affiliate';
  const prodSlug = shortName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 18) || 'ProdukViral';

  if (skillUsed === 'prompt-affliate-furniture') {
    const dimText = product.dimensionsCm
      ? `Ukuran ${product.dimensionsCm.replace(/\s+/g, '')}`
      : pt1;
    const line1A = 'Ruangan berantakan bikin sempit?';
    const line1B = `Pakai ${shortName} ini!`;
    const line2A = dimText;
    const line2B = pt2;
    const line3A = 'Semua barang tersusun rapi';
    const line3B = 'Kamar langsung lega estetik!';
    const line4A = 'Mumpung promo lagi aktif,';
    const line4B = 'klik keranjang kuning sekarang!';

    const hashtags = [`#${prodSlug}`, `#FurnitureEstetik`, '#DekorasiRumah', '#RacunTikTok', '#TikTokShop'].slice(0, 5);
    const videoTitle = `${shortName} Bikin Ruangan Auto Rapi`.split(/\s+/).slice(0, 8).join(' ');
    const caption = `${shortName}${product.dimensionsCm ? ` (${product.dimensionsCm})` : ''} kokoh dan hemat tempat, bikin sudut rumah langsung rapi estetik. Cek promonya di keranjang kuning sekarang!`;

    return {
      lines: [line1A, line1B, line2A, line2B, line3A, line3B, line4A, line4B],
      fullScript: `${line1A} ${line1B} ${line2A}, ${line2B}. ${line3A}, ${line3B} ${line4A} ${line4B}`,
      videoTitle,
      caption,
      hashtags,
    };
  }

  const line1A = 'Masih ribet tiap hari?';
  const line1B = `Cobain ${shortName} ini!`;
  const line2A = pt1;
  const line2B = pt2;
  const line3A = 'Dipakai praktis anti repot';
  const line3B = 'Hasil langsung kelihatan nyata!';
  const line4A = 'Mumpung stok promo ada,';
  const line4B = 'klik keranjang kuning sekarang!';

  const hashtags = [`#${prodSlug}`, `#${catSlug}`, '#FypTikTok', '#RacunTikTok', '#TikTokShop'].slice(0, 5);
  const videoTitle = `${shortName} Viral Wajib Punya`.split(/\s+/).slice(0, 8).join(' ');
  const caption = `Solusi simpel buat harian: ${shortName} udah ${pt1.toLowerCase()}. Mumpung lagi promo Rp${product.priceIdr.toLocaleString('id-ID')}, buruan klik keranjang kuning!`;

  return {
    lines: [line1A, line1B, line2A, line2B, line3A, line3B, line4A, line4B],
    fullScript: `${line1A} ${line1B} ${line2A}, ${line2B}. ${line3A}, ${line3B} ${line4A} ${line4B}`,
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
  const dim = product.dimensionsCm ? `ukuran ${product.dimensionsCm}` : p1;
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
        [`Scene 9 - Estetika & Nilai: Model tersenyum bersama ${product.productName} di latar ruang estetik | SFX: Ding!`, 'Portrait glow', `Cuma Rp${Math.round(product.priceIdr / 1000)} ribuan`, 'HEMAT BANGET!'],
        [`Scene 10 - Kelengkapan: Tampilan penuh ${product.productName} dengan pose jempol puas model | SFX: Pop!`, 'Hero full frame', lines[6], 'WORTH IT!'],
        [`Scene 11 - Urgensi Promo: Zoom cepat ke produk + badge stok promo terbatas Rp${product.priceIdr.toLocaleString('id-ID')} | SFX: Whoosh!`, 'Zoom pulse', lines[6], 'STOK TERBATAS'],
        [`Scene 12 - Closing CTA: Hero shot model menunjuk ikon keranjang kuning kiri bawah | SFX: Ding + Musik Upbeat`, 'Clean hero close', lines[7], 'KLIK KERANJANG!'],
      ]
    : [
        [`Scene 1 - Hook: Model perempuan antusias menunjukkan ${product.productName} ke kamera | SFX: Whoosh!`, 'Whip push-in', lines[0], lines[0].toUpperCase()],
        [`Scene 2 - Keunggulan Fisik: Close-up detail & kualitas fisik ${product.productName} | SFX: Klik/Pop!`, 'Macro close-up', lines[1], lines[1].toUpperCase()],
        [`Scene 3 - Variasi & Detail: Sudut detail warna/tekstur ${product.productName} | SFX: Pop Pop!`, 'Orbital pan 45°', lines[2], lines[2].toUpperCase()],
        [`Scene 4 - Penggunaan Nyata: Model menggunakan ${product.productName} sesuai fungsi utamanya | SFX: Ding!`, 'Medium action', lines[3], lines[3].toUpperCase()],
        [`Scene 5 - Daya Tahan Material: Close-up tangan menguji performa/material ${p1} | SFX: Click/Stretch!`, 'Macro dolly', lines[4], lines[4].toUpperCase()],
        [`Scene 6 - Kemudahan Fitur: Model mendemonstrasikan fitur praktis ${p2} | SFX: Splash/Swoosh!`, 'Slider lateral', lines[4], lines[4].toUpperCase()],
        [`Scene 7 - Bukti Nyata: Ekspresi puas model melihat hasil pemakaian langsung | SFX: Ting!`, 'Clean close portrait', lines[5], 'TERBUKTI AMPUH!'],
        [`Scene 8 - Kepraktisan: Model menyimpan/membawa ${product.productName} dengan praktis | SFX: Whoosh/Klik!`, 'Smooth pan', lines[5], 'SUPER PRAKTIS'],
        [`Scene 9 - Estetika & Nilai: Model tersenyum dengan ${product.productName} di ruangan cerah | SFX: Ding!`, 'Portrait glow', `Cuma Rp${Math.round(product.priceIdr / 1000)} ribuan`, 'HEMAT BANGET!'],
        [`Scene 10 - Kelengkapan: Model menunjukkan paket lengkap produk dengan jempol puas | SFX: Pop!`, 'Medium hero', lines[6], 'WORTH IT!'],
        [`Scene 11 - Urgensi Promo: Zoom ke produk dengan highlight promo terbatas | SFX: Whoosh!`, 'Zoom pulse', lines[6], 'STOK TERBATAS'],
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
  hasModelPhoto: boolean;
  hasProductPhoto: boolean;
  lines: [string, string, string, string, string, string, string, string];
  fullScript: string;
}): string {
  const { product, skillUsed, modelDescription, hasModelPhoto, hasProductPhoto, lines, fullScript } = params;
  const specParts = [
    product.productName,
    product.dimensionsCm ? `dimensions ${product.dimensionsCm}` : '',
    product.sellingPoints.slice(0, 2).join(', '),
  ].filter(Boolean);
  const refNote =
    hasModelPhoto && hasProductPhoto
      ? 'Use the first uploaded reference image strictly as the Indonesian female presenter model and the second uploaded reference image strictly as the exact product being demonstrated.'
      : hasModelPhoto
      ? 'Use the uploaded reference image strictly as the Indonesian female presenter model presenting the product.'
      : hasProductPhoto
      ? 'Use the uploaded reference image strictly as the exact product demonstrated by the presenter.'
      : '';

  const usageBeat =
    skillUsed === 'prompt-affliate-furniture'
      ? `model tests sturdiness of ${product.productName}${product.dimensionsCm ? ` (${product.dimensionsCm})` : ''}`
      : `model demonstrates the build quality and core features of ${product.productName}`;

  const actionBeat =
    skillUsed === 'prompt-affliate-furniture'
      ? `neatly organizing items on or beside ${product.productName} in the room`
      : `actively using ${product.productName} effortlessly with a bright smile`;

  const rawPrompt = [
    `Full-screen vertical 9:16 live-action commercial video, 1080x1920, single continuous camera perspective opening immediately at 0.00 seconds with smooth dynamic push-in motion on ${modelDescription} in a bright aesthetic room actively presenting ${specParts.join(' · ')}.`,
    refNote,
    `SUBJECT & PRODUCT CONSISTENCY: Keep the exact facial features, hairstyle, outfit of the female presenter model and the exact shape, color, dimensions, material texture, and proportions of ${product.productName} consistent across every frame.`,
    `4-ACT CONTINUOUS HIGH-DENSITY SPEECH SEQUENCE (10.0 SECONDS TIGHT PACING, ZERO EMPTY GAPS):`,
    `- Act 1 - Hook & Product Reveal (0.00s - 2.30s): Instant live-action movement from frame one; the model enthusiastically gestures toward ${product.productName} while speaking briskly with natural lip-sync. Synchronized single-line bottom subtitle updates line-by-line: Line 1 (0.00s-1.15s) "${lines[0]}" then replaces cleanly with Line 2 (1.15s-2.30s) "${lines[1]}", bold bright yellow and electric blue keyword highlights with thick black outline. SFX: crisp whoosh.`,
    `- Act 2 - Physical & Material Proof (2.30s - 5.00s): Quick smooth close-up as the ${usageBeat} with natural five fingers visible while speaking without pause. Synchronized single-line bottom subtitle: Line 1 (2.30s-3.65s) "${lines[2]}" then replaces cleanly with Line 2 (3.65s-5.00s) "${lines[3]}", neon green and white bold highlights with thick black outline. SFX: soft click and pop.`,
    `- Act 3 - Real-Life Usage & Benefit (5.00s - 7.50s): Fast practical demonstration showing the model ${actionBeat}, maintaining brisk continuous dialogue. Synchronized single-line bottom subtitle: Line 1 (5.00s-6.25s) "${lines[4]}" then replaces cleanly with Line 2 (6.25s-7.50s) "${lines[5]}", electric blue and bright yellow highlights. SFX: gentle ding.`,
    `- Act 4 - Final Closing CTA (7.50s - 10.00s): Hero closing shot as camera gently zooms in on the smiling model beside ${product.productName}; she points toward the bottom-left yellow shopping basket icon and finishes cleanly at 9.8s. Synchronized single-line bottom subtitle: Line 1 (7.50s-8.65s) "${lines[6]}" then replaces cleanly with Line 2 (8.65s-9.80s) "${lines[7]}", bright yellow and neon green highlights. SFX: upbeat ding.`,
    `FULL-DURATION INDONESIAN LIP-SYNC SCRIPT (CONTINUOUS 0.0s - 9.8s): "${fullScript}"`,
    `SUBTITLE & AUDIO DIRECTION: Dynamic TikTok single-line bottom-center subtitles (one short 3-4 word line at a time, never stacked) synced word-for-word to Indonesian female native voiceover at brisk energetic conversational pace (~2.4 words/sec) over 15% upbeat background music. Clean foreground vocal, no TikTok watermark.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return sanitizeAntiGridPrompt(rawPrompt);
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
  const skillUsed = detectSkillForProduct(params.product, params.preferredSkill ?? 'auto');
  const fallbackData = buildDeterministicActsAndScript({ product: params.product, skillUsed });
  let lines = fallbackData.lines;
  let fullScript = fallbackData.fullScript;
  let videoTitle = fallbackData.videoTitle;
  let caption = fallbackData.caption;
  let hashtags = fallbackData.hashtags;
  let storyboard = buildDeterministic12Panels(params.product, skillUsed, lines);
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

  if (params.geminiApiKey || params.anthropicApiKey) {
    const isFurn = skillUsed === 'prompt-affliate-furniture';
    const userPrompt = `Produk: ${params.product.productName}
Kategori: ${params.product.category}
${params.product.dimensionsCm ? `Ukuran cm: ${params.product.dimensionsCm}` : ''}
Harga: Rp${params.product.priceIdr}
Keunggulan: ${params.product.sellingPoints.join(', ')}
Model presenter: ${params.modelDescription}
Skill aktif: ${skillUsed}

Buat output JSON PERSIS sesuai aturan skill di atas (total naskah tepat 22-26 kata Bahasa Indonesia tanpa basa-basi, CTA "klik keranjang kuning sekarang" HANYA boleh di line4b, dilarang menyebut kata terlarang di lines/caption):
{
  "videoTitle": "judul singkat maksimal 8 kata",
  "caption": "1-2 kalimat pendek mengarah ke keranjang kuning",
  "hashtags": ["#tag1", "#tag2", "#tag3", "#RacunTikTok", "#TikTokShop"],
  "lines": ["1A", "1B", "2A${isFurn && params.product.dimensionsCm ? ' (cantumkan ukuran cm)' : ''}", "2B", "3A", "3B", "4A", "4B (klik keranjang kuning sekarang)"],
  "storyboard": [
    {"panel":1,"timeRange":"0.0s-0.8s","visualPrompt":"...","camera":"...","dialogue":"...","subtitleLine":"..."}
  ]
}
Berikan tepat 8 item pada "lines" (masing-masing 3-4 kata) dan tepat 12 item pada "storyboard".`;

    const imagePaths = [params.modelImagePath, params.productImagePath].filter(
      (p): p is string => Boolean(p)
    );
    const llmRes = await callLiveLlmIfConfigured({
      modelId: activeModel,
      systemPrompt: params.skillContent,
      userPrompt,
      imagePaths,
      geminiApiKey: params.geminiApiKey,
      anthropicApiKey: params.anthropicApiKey,
    });

    if (llmRes?.usedLiveApi) {
      usedLiveLlm = true;
      tokensUsed = llmRes.totalTokens;
      try {
        const match = llmRes.text.match(/\{[\s\S]*\}/);
        if (match) {
          const parsed = JSON.parse(match[0]) as {
            videoTitle?: string;
            caption?: string;
            hashtags?: string[];
            lines?: string[];
            storyboard?: StoryboardPanel[];
          };
          if (typeof parsed.videoTitle === 'string' && parsed.videoTitle.trim()) {
            videoTitle = parsed.videoTitle.trim().split(/\s+/).slice(0, 8).join(' ');
          }
          if (typeof parsed.caption === 'string' && parsed.caption.trim()) {
            caption = parsed.caption.trim();
          }
          if (Array.isArray(parsed.hashtags) && parsed.hashtags.length > 0) {
            hashtags = parsed.hashtags
              .map((h) => (h.startsWith('#') ? h : `#${h.replace(/\s+/g, '')}`))
              .slice(0, 5);
          }
          if (Array.isArray(parsed.lines) && parsed.lines.length === 8 && parsed.lines.every((l) => typeof l === 'string' && l.trim())) {
            lines = parsed.lines.map((l) => l.trim()) as typeof lines;
            fullScript = `${lines[0]} ${lines[1]}. ${lines[2]}, ${lines[3]}. ${lines[4]}, ${lines[5]}. ${lines[6]} ${lines[7]}`;
          }
          if (Array.isArray(parsed.storyboard) && parsed.storyboard.length >= 6) {
            storyboard = parsed.storyboard.slice(0, 12);
          }
        }
      } catch {
        // Keep structured deterministic fallback if JSON parse fails
      }
    } else if (llmRes?.providerError) {
      llmProviderError = llmRes.providerError;
    }
  }

  const promptCanvas1 = assembleCanvas1Prompt({
    product: params.product,
    skillUsed,
    modelDescription: params.modelDescription,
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
    usedLiveLlm,
    llmProviderError,
    tokensUsed,
  };
}
