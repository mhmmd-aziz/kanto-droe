import fs from 'fs';
import path from 'path';
import type { Locator, Page } from 'playwright-core';
import type { GoogleFlowAccount, OfficeConfig, VideoJob } from '../../shared/types';
import { detectAuthOrCaptchaGate, resolveFlowProfileId, withPersistentBrowser } from './browserSession';
import { sanitizeAntiGridPrompt } from '../skillDesigner';
import { parseMp4Dimensions } from './telegramSender';

const VIDEOS_DIR = path.resolve(process.cwd(), 'data', 'videos');

export type VideoErrorCode =
  | 'missing_config'
  | 'rate_limit_exceeded'
  | 'insufficient_credits'
  | 'needs_human_auth'
  | 'generation_failed';

export class VideoGenerationError extends Error {
  public readonly code: VideoErrorCode;
  public readonly retryableWithPoolRotation: boolean;

  constructor(code: VideoErrorCode, message: string, retryableWithPoolRotation = false) {
    super(message);
    this.code = code;
    this.retryableWithPoolRotation = retryableWithPoolRotation;
  }
}

export type VideoProgressCallback = (percent: number, label: string) => void;

export interface FlowCreditSnapshot {
  credits: number | null;
  email?: string | null;
  planTier?: string | null;
  resetLabel?: string | null;
  checkedAt: string;
}

export type FlowCreditCallback = (snapshot: FlowCreditSnapshot) => void;

/**
 * Open Google Flow's top-right "Detail akun / Account details" popover and read real
 * credit balance, Google email, tier, and monthly reset schedule cleanly.
 */
export async function readGoogleFlowAccountInfoFromPage(page: Page): Promise<FlowCreditSnapshot> {
  const checkedAt = new Date().toISOString();
  const empty: FlowCreditSnapshot = { credits: null, email: null, planTier: null, resetLabel: null, checkedAt };

  try {
    const accountTrigger = page
      .locator(
        '[aria-label="Detail akun"], [aria-label="Account details"], [aria-label*="Detail akun" i], [aria-label*="Account detail" i]'
      )
      .first();

    if (!(await accountTrigger.isVisible().catch(() => false))) {
      return empty;
    }

    await accountTrigger.click({ force: true }).catch(() => {});

    let popupText = '';
    for (let attempt = 0; attempt < 6; attempt++) {
      await page.waitForTimeout(450);
      popupText = await page
        .evaluate(() => {
          const overlays = Array.from(
            document.querySelectorAll(
              '.cdk-overlay-container, .cdk-overlay-pane, [role="dialog"], [role="menu"], [data-radix-popper-content-wrapper]'
            )
          );
          const target = overlays.find((d) =>
            /kredit\s*google\s*flow|flow\s*credits|direset\s+pada|resets?\s+on|ganti\s+akun|switch\s+account/i.test(
              d.textContent || ''
            )
          );
          const raw = (target as HTMLElement | undefined)?.innerText || document.body?.innerText || '';
          return raw.replace(/\r/g, '');
        })
        .catch(() => '');

      if (/(\d+)\s*(?:kredit\s*google\s*flow|(?:google\s*)?flow\s*credits|kredit|credits)/i.test(popupText)) {
        break;
      }
    }

    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(250);

    const normalizedSingle = popupText.replace(/\s+/g, ' ').trim();
    const creditMatch =
      normalizedSingle.match(/(\d[\d.,]*)\s*kredit\s*google\s*flow/i) ||
      normalizedSingle.match(/(\d[\d.,]*)\s*(?:google\s*)?flow\s*credits/i) ||
      normalizedSingle.match(/(\d[\d.,]*)\s*(?:kredit|credits)\b/i);
    const creditsNum = creditMatch ? Number(creditMatch[1].replace(/[^\d]/g, '')) : null;

    const emailMatch = normalizedSingle.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const resetMatch =
      popupText.match(/(Direset\s+pada\s+[^\n]+)/i) ||
      popupText.match(/(Resets?\s+on\s+[^\n]+)/i) ||
      normalizedSingle.match(/(Direset\s+pada\s+\d+\s+\w+(?:\s+pukul\s+[\d.:]+)?)/i);
    const tierMatch = normalizedSingle.match(/\b(PLUS|PRO|ULTRA|FREE)\b/);

    return {
      credits: typeof creditsNum === 'number' && Number.isFinite(creditsNum) ? creditsNum : null,
      email: emailMatch?.[0] ?? null,
      planTier: tierMatch?.[1] ?? null,
      resetLabel: resetMatch?.[1]?.trim() ?? null,
      checkedAt,
    };
  } catch {
    await page.keyboard.press('Escape').catch(() => {});
    return empty;
  }
}

export async function checkGoogleFlowAccountCredits(
  account: GoogleFlowAccount,
  config: OfficeConfig
): Promise<FlowCreditSnapshot> {
  const profileId = resolveFlowProfileId(account, config);
  return withPersistentBrowser(profileId, async (_context, page) => {
    await page.goto('https://labs.google/fx/tools/flow', {
      waitUntil: 'domcontentloaded',
      timeout: 35_000,
    });
    await page.waitForTimeout(3000);

    const gate = await detectAuthOrCaptchaGate(page);
    if (gate.gated) {
      throw new VideoGenerationError(
        'needs_human_auth',
        gate.detail || `Akun ${account.label} perlu login manual di Chrome Google Flow.`
      );
    }

    await dismissCookieBanner(page);

    // "Detail akun" popover lives inside a Flow workspace (/project/), so open existing project first if on home list
    const hasTrigger = await page
      .locator('[aria-label="Detail akun"], [aria-label="Account details"]')
      .first()
      .isVisible()
      .catch(() => false);
    if (!hasTrigger && !page.url().includes('/project/')) {
      const existingProj = page
        .locator('a[href*="/project/"], *:has(> button[aria-label="Edit judul project"])')
        .first();
      const newProjBtn = page
        .locator('button, a')
        .filter({ hasText: /project baru|new project|create with flow|buat baru/i })
        .first();
      if (await existingProj.isVisible().catch(() => false)) {
        await existingProj.click({ force: true }).catch(() => {});
      } else if (await newProjBtn.isVisible().catch(() => false)) {
        await newProjBtn.click({ force: true }).catch(() => {});
      }
      await page.waitForURL(/\/project\//i, { timeout: 12_000 }).catch(() => {});
      await page.waitForTimeout(2400);
    }

    return readGoogleFlowAccountInfoFromPage(page);
  });
}

function readMp4DurationSec(buf: Buffer): number | null {
  try {
    const idx = buf.indexOf('mvhd');
    if (idx === -1 || idx + 36 > buf.length) return null;
    const version = buf[idx + 4];
    let timescale = 0;
    let duration = 0;
    if (version === 0) {
      timescale = buf.readUInt32BE(idx + 16);
      duration = buf.readUInt32BE(idx + 20);
    } else if (version === 1) {
      timescale = buf.readUInt32BE(idx + 24);
      duration = Number(buf.readBigUInt64BE(idx + 28));
    }
    if (!timescale || !Number.isFinite(duration) || duration <= 0) return null;
    const sec = Number((duration / timescale).toFixed(1));
    return sec > 0 && sec <= 300 ? sec : null;
  } catch {
    return null;
  }
}

export interface GeneratedVideoResult {
  filePath: string;
  publicUrl: string;
  durationSec: number;
  providerLabel: string;
  promptUsed: string;
}

function ensureVideosDir(): string {
  if (!fs.existsSync(VIDEOS_DIR)) {
    fs.mkdirSync(VIDEOS_DIR, { recursive: true });
  }
  return VIDEOS_DIR;
}

export function buildFlowVisualPrompt(job: VideoJob): string {
  if (job.promptCanvas1?.trim()) {
    return sanitizeAntiGridPrompt(job.promptCanvas1).slice(0, 3400);
  }
  const beats = job.storyboard
    .slice(0, 6)
    .map((p) => `${p.timeRange} [${p.camera}]: ${p.visualPrompt}`)
    .join('. ');

  return sanitizeAntiGridPrompt(
    `Full-screen vertical 9:16 live-action TikTok Shop affiliate commercial for "${job.productName}" (${job.category})${
      job.dimensionsCm ? `, dimensions ${job.dimensionsCm}` : ''
    }. Neutral daylight studio lighting (accurate true-to-life product color matching Yellow Basket), exact identity consistency for Reference Image 1 presenter model and exact 1:1 physical fidelity for Reference Image 2 product (five natural fingers, no hand or text distortion, no watermark). ${beats}.`
  ).slice(0, 3200);
}

/**
 * Generate a real vertical 9:16 MP4 video via Google Gemini API Veo (:predictLongRunning).
 */
export async function generateViaVeoApi(params: {
  job: VideoJob;
  account: GoogleFlowAccount;
  config: OfficeConfig;
  isStopped: () => boolean;
  onProgress?: VideoProgressCallback;
}): Promise<GeneratedVideoResult> {
  const { job, account, config, isStopped, onProgress } = params;
  const emitSub = (subPct: number, label: string) => {
    if (!onProgress) return;
    const clamped = Math.max(0, Math.min(100, subPct));
    const jobPct = Math.round(31 + (clamped / 100) * 41);
    onProgress(jobPct, label);
  };
  const apiKey =
    (account.apiKey && !account.apiKey.startsWith('••••') ? account.apiKey : '') ||
    (config.geminiApiKey && !config.geminiApiKey.startsWith('••••') ? config.geminiApiKey : '');

  if (!apiKey) {
    throw new VideoGenerationError(
      'missing_config',
      'Gemini API Key belum diisi. Isi key di tab MCP & Akun terlebih dahulu.'
    );
  }

  ensureVideosDir();
  const model = config.veoModel || 'veo-3.1-fast-generate-001';
  const prompt = buildFlowVisualPrompt(job);
  const initUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:predictLongRunning`;
  emitSub(12, `Mengirim render Veo (${model})...`);

  const initResp = await fetch(initUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      instances: [{ prompt }],
      parameters: {
        sampleCount: 1,
        aspectRatio: '9:16',
        resolution: '720p',
        durationSeconds: 8,
      },
    }),
  });

  if (!initResp.ok) {
    const errText = await initResp.text();
    const lower = errText.toLowerCase();
    if (initResp.status === 429 || lower.includes('resource_exhausted') || lower.includes('rate')) {
      throw new VideoGenerationError(
        'rate_limit_exceeded',
        `Veo API 429 rate_limit_exceeded (${account.label}): ${errText.slice(0, 180)}`,
        true
      );
    }
    if (initResp.status === 402 || initResp.status === 403 || lower.includes('quota') || lower.includes('billing')) {
      throw new VideoGenerationError(
        'insufficient_credits',
        `Veo API kuota/billing ditolak (${account.label}): ${errText.slice(0, 180)}`,
        true
      );
    }
    throw new VideoGenerationError(
      'generation_failed',
      `Veo API HTTP ${initResp.status}: ${errText.slice(0, 220)}`
    );
  }

  const initData = (await initResp.json()) as { name?: string };
  if (!initData.name) {
    throw new VideoGenerationError('generation_failed', 'Veo API tidak mengembalikan operation name.');
  }

  const pollUrl = `https://generativelanguage.googleapis.com/v1beta/${initData.name}`;
  const maxPolls = 48; // ~4 minutes at 5s interval
  let videoUri: string | null = null;

  for (let i = 0; i < maxPolls; i++) {
    if (isStopped()) {
      throw new VideoGenerationError('generation_failed', 'Proses dihentikan oleh pengguna.');
    }
    const estSub = Math.min(92, Math.round(25 + ((i + 1) / maxPolls) * 68));
    emitSub(estSub, `Google Veo sedang merender video (${estSub}%)...`);
    await new Promise((r) => setTimeout(r, 5000));

    const pollResp = await fetch(pollUrl, {
      headers: { 'x-goog-api-key': apiKey },
    });
    if (!pollResp.ok) {
      const errText = await pollResp.text();
      throw new VideoGenerationError(
        'generation_failed',
        `Polling Veo gagal (${pollResp.status}): ${errText.slice(0, 160)}`
      );
    }

    const pollJson = (await pollResp.json()) as {
      done?: boolean;
      error?: { message?: string; code?: number };
      response?: {
        generateVideoResponse?: {
          raiMediaFilteredReasons?: string[];
          generatedSamples?: Array<{ video?: { uri?: string } }>;
        };
      };
    };

    if (pollJson.error) {
      throw new VideoGenerationError(
        'generation_failed',
        `Veo operation error: ${pollJson.error.message || JSON.stringify(pollJson.error)}`
      );
    }

    if (pollJson.done) {
      const reasons = pollJson.response?.generateVideoResponse?.raiMediaFilteredReasons;
      if (reasons?.length) {
        throw new VideoGenerationError(
          'generation_failed',
          `Video difilter safety Veo: ${reasons.join(', ')}`
        );
      }
      videoUri = pollJson.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri ?? null;
      break;
    }
  }

  if (!videoUri) {
    throw new VideoGenerationError('generation_failed', 'Timeout menunggu render Veo selesai atau URI kosong.');
  }

  const dlResp = await fetch(videoUri, {
    headers: { 'x-goog-api-key': apiKey },
    redirect: 'follow',
  });
  if (!dlResp.ok) {
    throw new VideoGenerationError('generation_failed', `Gagal mengunduh MP4 dari Veo (${dlResp.status}).`);
  }

  const buffer = Buffer.from(await dlResp.arrayBuffer());
  if (buffer.length < 10_000) {
    throw new VideoGenerationError(
      'generation_failed',
      `File video unduhan Veo terlalu kecil (${buffer.length} bytes).`
    );
  }

  const filePath = path.join(VIDEOS_DIR, `${job.id}.mp4`);
  fs.writeFileSync(filePath, buffer);
  const measuredSec = readMp4DurationSec(buffer) ?? 8;
  emitSub(100, `Video MP4 ${measuredSec}s selesai diunduh dari Veo API`);

  return {
    filePath,
    publicUrl: `/api/videos/${job.id}.mp4`,
    durationSec: measuredSec,
    providerLabel: `Google Veo API (${model})`,
    promptUsed: prompt,
  };
}

/**
 * Dismiss Google Flow's bottom cookie notice banner (.glue-cookie-notification-bar)
 * so it never intercepts clicks on Flow's bottom toolbar, "+" ingredient button, or submit arrow.
 */
async function dismissCookieBanner(page: Page): Promise<void> {
  const banner = page.locator('#glue-cookie-notification-bar-1, .glue-cookie-notification-bar').first();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await banner.isVisible().catch(() => false))) break;

    const candidate = banner
      .locator(
        '.glue-cookie-notification-bar__accept, button:has-text("Oke"), button:has-text("OK"), button:has-text("Got it"), button:has-text("Mengerti"), button:has-text("Setuju"), button:has-text("Accept"), button:has-text("Terima"), button:has-text("Close"), button:has-text("Tutup"), a.glue-cookie-notification-bar__accept'
      )
      .first();

    const fallbackBtn = banner.locator('button:visible, [role="button"]:visible, a[role="button"]:visible').first();
    const targetBtn = (await candidate.isVisible().catch(() => false)) ? candidate : fallbackBtn;

    if (!(await targetBtn.isVisible().catch(() => false))) break;
    await targetBtn.click({ force: true, timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(350);
  }
}

/**
 * Click a Flow UI control cleanly; if a sticky bottom toast/cookie bar briefly intercepts pointer events,
 * dismiss the cookie bar again and retry with force click.
 */
async function safeFlowClick(page: Page, locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  try {
    await locator.click({ timeout: 8000 });
  } catch (err) {
    await dismissCookieBanner(page);
    await locator.click({ force: true, timeout: 8000 }).catch(() => {
      throw err;
    });
  }
}

/**
 * Drive Google Flow Web (https://labs.google/fx/tools/flow -> https://flow.google.com)
 * Supports Indonesian ("+ Project baru", "Pemicu setelan", "Video", "Bahan", "9:16", "x1",
 * "Tambahkan bahan ke kotak perintah", "Upload media", "Mulai pembuatan") and English UI,
 * attaches Female Model + Product reference photos first, fills the Skill Canvas 1 prompt,
 * and downloads the generated .mp4 locally.
 */
export async function generateViaFlowBrowser(params: {
  job: VideoJob;
  account: GoogleFlowAccount;
  config: OfficeConfig;
  isStopped: () => boolean;
  onProgress?: VideoProgressCallback;
  onCreditSnapshot?: FlowCreditCallback;
}): Promise<GeneratedVideoResult> {
  const { job, account, config, isStopped, onProgress, onCreditSnapshot } = params;
  const profileId = resolveFlowProfileId(account, config);
  const videosDir = ensureVideosDir();
  const prompt = buildFlowVisualPrompt(job);
  const targetMp4Path = path.join(videosDir, `${job.id}.mp4`);
  const targetDurationSec = Math.max(8, Math.min(15, Math.round(config.videoDurationSec || 10)));
  const emitSub = (subPct: number, label: string) => {
    if (!onProgress) return;
    const clamped = Math.max(0, Math.min(100, subPct));
    const jobPct = Math.round(31 + (clamped / 100) * 41);
    onProgress(jobPct, label);
  };
  emitSub(5, `Membuka Google Flow (${account.label})...`);

  const modelPhoto = job.modelImagePath || config.defaultModelImagePath;
  const productPhoto = job.productImagePath;
  const filesToAttach = [modelPhoto, productPhoto].filter(
    (p): p is string => Boolean(p && fs.existsSync(p))
  );

  return withPersistentBrowser(profileId, async (context, page) => {
    const capture: { buffer: Buffer | null; urls: string[] } = { buffer: null, urls: [] };

    page.on('response', async (resp) => {
      try {
        const ct = (resp.headers()['content-type'] || '').toLowerCase();
        const url = resp.url();
        if (
          resp.status() === 200 &&
          (ct.includes('video/mp4') || (url.includes('.mp4') && !url.includes('sample')))
        ) {
          capture.urls.push(url);
          const buf = await resp.body().catch(() => null);
          if (buf && buf.length > 50_000) {
            capture.buffer = buf;
          }
        }
      } catch {
        // Ignore streaming response read errors
      }
    });

    await page.goto('https://labs.google/fx/tools/flow', {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });
    await page.waitForTimeout(3000);

    const gate = await detectAuthOrCaptchaGate(page);
    if (gate.gated) {
      throw new VideoGenerationError(
        'needs_human_auth',
        gate.detail || `Akun ${account.label} perlu login manual di Chrome Google Flow.`
      );
    }

    // 1. Click "+ Project baru" (ID) or "New project" / "Create with Flow" (EN)
    const newProjectBtn = page
      .locator('button, a')
      .filter({ hasText: /project baru|new project|create with flow|buat baru/i })
      .first();

    if (await newProjectBtn.isVisible().catch(() => false)) {
      await newProjectBtn.click().catch(() => { });
      await page.waitForURL(/\/project\//i, { timeout: 15000 }).catch(() => { });
      await page.waitForTimeout(2500);
    }

    const postNavGate = await detectAuthOrCaptchaGate(page);
    if (postNavGate.gated) {
      throw new VideoGenerationError(
        'needs_human_auth',
        postNavGate.detail || `Akun ${account.label} diminta login Google saat membuka project Flow.`
      );
    }

    // Read real remaining Google Flow credit balance & account email before generating
    const creditInfo = await readGoogleFlowAccountInfoFromPage(page);
    if (onCreditSnapshot && (creditInfo.credits !== null || creditInfo.email)) {
      onCreditSnapshot(creditInfo);
    }
    if (creditInfo.credits !== null && creditInfo.credits <= 0) {
      throw new VideoGenerationError(
        'insufficient_credits',
        `Kredit Google Flow habis (0 kredit tersisa pada ${creditInfo.email || account.label}${
          creditInfo.resetLabel ? ` · ${creditInfo.resetLabel}` : ''
        }). Klik "Logout & Login Ulang" untuk ganti akun.`,
        true
      );
    }

    // 2. Dismiss cookie banner & onboarding modal ("A faster, easier-to-reach Flow Agent" -> "Mulai" / "Get started")
    await dismissCookieBanner(page);
    for (let i = 0; i < 3; i++) {
      const startBtn = page
        .locator('button')
        .filter({ hasText: /^mulai$|^get started$|^tutup$/i })
        .first();
      if (await startBtn.isVisible().catch(() => false)) {
        await startBtn.click().catch(() => { });
        await page.waitForTimeout(700);
        break;
      }
      const nextBtn = page
        .locator('[role="dialog"] button')
        .filter({ hasText: /arrow_forward|next|lanjut/i })
        .first();
      if (await nextBtn.isVisible().catch(() => false)) {
        await nextBtn.click().catch(() => { });
        await page.waitForTimeout(500);
      }
    }

    // 3. Close Flow Agent side panel if present & turn OFF Flow Agent spark switch
    const closeSidePanel = page.locator('button[aria-label="Tutup"], button[aria-label="Close"]').first();
    if (await closeSidePanel.isVisible().catch(() => false)) {
      await closeSidePanel.click().catch(() => { });
      await page.waitForTimeout(600);
    }

    const sparkToggle = page
      .locator('button[aria-label="Agen Flow"], button[aria-label*="Flow Agent" i]')
      .first();
    if (await sparkToggle.isVisible().catch(() => false)) {
      const sparkText = (await sparkToggle.textContent().catch(() => '')) || '';
      if (!sparkText.includes('spark_off')) {
        await sparkToggle.click().catch(() => { });
        await page.waitForTimeout(700);
      }
    }

    // 4. Open "Pemicu setelan" / Settings popover -> Video -> Bahan/Ingredients -> 9:16 -> 720p -> x1 -> Durasi 10 dtk
    emitSub(15, `Mengatur Flow: 9:16 · 720p · ${targetDurationSec} detik...`);
    await dismissCookieBanner(page);
    const settingsTrigger = page
      .locator('button[aria-label*="Pemicu setelan" i], button[aria-label*="Settings trigger" i]')
      .first();
    if (await settingsTrigger.isVisible().catch(() => false)) {
      const ensurePopoverOpen = async () => {
        const open = await page.locator('button[role="radio"]').first().isVisible().catch(() => false);
        if (!open) {
          await safeFlowClick(page, settingsTrigger).catch(() => {});
          await page.waitForTimeout(550);
        }
      };

      await ensurePopoverOpen();
      const videoRadio = page.locator('button[role="radio"], button').filter({ hasText: /Video/i }).last();
      if (await videoRadio.isVisible().catch(() => false)) {
        await videoRadio.click().catch(() => { });
        await page.waitForTimeout(450);
      }

      // Ensure Omni 1.2 Flash (or duration-slider capable model) if duration slider isn't visible
      await ensurePopoverOpen();
      const sliderLoc = page
        .locator(
          'input[type="range"][aria-label*="Durasi" i], input[type="range"][aria-label*="Duration" i], [role="slider"][aria-label*="Durasi" i], [role="slider"][aria-label*="Duration" i]'
        )
        .first();
      if (!(await sliderLoc.isVisible().catch(() => false))) {
        const modelBtn = page
          .locator('button[aria-label*="rangkaian model" i], button[aria-label*="select model" i]')
          .first();
        if (await modelBtn.isVisible().catch(() => false)) {
          await modelBtn.click({ force: true }).catch(() => {});
          await page.waitForTimeout(450);
          const omniItem = page
            .locator('[role="menuitem"], [role="option"], [role="menu"] button')
            .filter({ hasText: /Omni\s*1\.2/i })
            .first();
          if (await omniItem.isVisible().catch(() => false)) {
            await omniItem.click({ force: true }).catch(() => {});
            await page.waitForTimeout(450);
          } else {
            await page.keyboard.press('Escape').catch(() => {});
          }
        }
      }

      if (filesToAttach.length > 0) {
        await ensurePopoverOpen();
        const bahanRadio = page
          .locator('button[role="radio"], [role="tab"]')
          .filter({ hasText: /Bahan|Ingredients/i })
          .first()
          .or(page.locator('[role="dialog"] button').filter({ hasText: /Bahan|Ingredients/i }).first());
        if (await bahanRadio.first().isVisible().catch(() => false)) {
          await bahanRadio.first().click().catch(() => {});
          await page.waitForTimeout(450);
        }
      }

      await ensurePopoverOpen();
      const ratio916 = page.locator('button[role="radio"], button').filter({ hasText: /9:16/ }).first();
      if (await ratio916.isVisible().catch(() => false)) {
        await ratio916.click().catch(() => { });
        await page.waitForTimeout(350);
      }

      await ensurePopoverOpen();
      let selectedResLabel = '720p';
      for (const resPattern of [/4k|2160p/i, /2k|1440p/i, /1080p/i, /720p/i]) {
        const resRadio = page.locator('button[role="radio"]').filter({ hasText: resPattern }).first();
        if (await resRadio.isVisible().catch(() => false)) {
          await resRadio.click().catch(() => {});
          selectedResLabel = ((await resRadio.textContent().catch(() => '')) || selectedResLabel).trim();
          await page.waitForTimeout(350);
          break;
        }
      }
      if (selectedResLabel !== '720p') {
        emitSub(18, `Resolusi Flow diatur ke tertinggi (${selectedResLabel})...`);
      }

      // Select x1 so we don't spend double credits per video run
      await ensurePopoverOpen();
      const countX1 = page.locator('button[role="radio"], button').filter({ hasText: /^x1$/i }).first();
      if (await countX1.isVisible().catch(() => false)) {
        await countX1.click().catch(() => { });
        await page.waitForTimeout(350);
      }

      // Set Durasi slider cleanly to targetDurationSec (e.g. 10 dtk)
      await ensurePopoverOpen();
      if (await sliderLoc.isVisible().catch(() => false)) {
        const readTriggerDurSec = async (): Promise<number | null> => {
          const trigTxt = ((await settingsTrigger.textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
          const m = trigTxt.match(/(\d+)\s*(?:dtk|sec|s)\b/i);
          if (m) return Number(m[1]);
          const popTxt = await page
            .evaluate(() => {
              const all = Array.from(document.querySelectorAll('div, span'));
              for (const el of all) {
                const t = (el.textContent || '').trim();
                if (/^\d{1,2}\s*(?:dtk|sec|s)$/i.test(t)) return t;
              }
              return '';
            })
            .catch(() => '');
          const m2 = popTxt.match(/(\d+)/);
          return m2 ? Number(m2[1]) : null;
        };

        for (let step = 0; step < 12; step++) {
          const cur = await readTriggerDurSec();
          if (cur === targetDurationSec) break;
          await sliderLoc.focus().catch(() => {});
          if (cur !== null && cur > targetDurationSec) {
            await page.keyboard.press('ArrowLeft').catch(() => {});
          } else {
            await page.keyboard.press('ArrowRight').catch(() => {});
          }
          await page.waitForTimeout(240);
        }
      }

      await page.keyboard.press('Escape').catch(() => { });
      await page.waitForTimeout(500);
    }

    // 5. Upload Foto Model (Cewek) + Foto Produk via "+" -> "Upload media", match new thumbnail cleanly, and verify attachments
    const countComposerAttachments = async (): Promise<number> => {
      return page
        .evaluate(() => {
          const textbox = document.querySelector(
            '[role="textbox"][aria-label*="buat" i], [role="textbox"][aria-label*="create" i], [role="textbox"][aria-label*="tujuan" i], div[role="textbox"], textarea'
          );
          if (!textbox) return 0;
          let box: HTMLElement | null = textbox.parentElement;
          for (let d = 0; d < 6 && box; d++) {
            const hasSubmit = Boolean(
              box.querySelector('button[type="submit"], button[aria-label*="buat" i], button[aria-label*="Start" i]')
            );
            const hasAddBtn = Boolean(
              box.querySelector('button[aria-label*="Tambahkan" i], button[aria-label*="Add" i]')
            );
            if (hasSubmit && hasAddBtn) break;
            box = box.parentElement;
          }
          const scope = box || textbox.parentElement;
          if (!scope) return 0;
          const imgs = Array.from(scope.querySelectorAll('img')).filter((im) => {
            const el = im as HTMLImageElement;
            const r = el.getBoundingClientRect();
            return (
              el.complete &&
              r.width >= 18 &&
              r.height >= 18 &&
              !el.closest('[role="dialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], header, nav')
            );
          });
          const removeChipBtns = Array.from(
            scope.querySelectorAll(
              'button[aria-label="Bahan"], button[aria-label="Ingredient"], button[aria-label*="Hapus bahan" i], button[aria-label*="Remove ingredient" i]'
            )
          ).filter(
            (b) =>
              !b.closest('[role="dialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]') &&
              (b as HTMLElement).getBoundingClientRect().width > 0
          );
          const ingredientImgs = imgs.filter((im) => {
            const alt = ((im as HTMLImageElement).alt || '').toLowerCase();
            return alt.includes('bahan') || alt.includes('ingredient');
          });
          const inlineChips = Array.from(
            textbox.querySelectorAll('[contenteditable="false"], [data-lexical-decorator], span[data-mention], img')
          ).filter((n) => (n as HTMLElement).getBoundingClientRect().width >= 16);
          return Math.max(ingredientImgs.length, removeChipBtns.length, inlineChips.length);
        })
        .catch(() => 0);
    };

    if (filesToAttach.length > 0) {
      emitSub(26, `Mengunggah Foto Model & Produk ke Google Flow (${filesToAttach.length} referensi)...`);
      const addIngredientBtn = page
        .locator(
          'button[aria-label*="Tambahkan bahan" i], button[aria-label*="Add ingredient" i], button[aria-label*="Add media" i]'
        )
        .first();

      for (let idx = 0; idx < filesToAttach.length; idx++) {
        const filePath = filesToAttach[idx];
        const roleLabel = idx === 0 && modelPhoto && filePath === modelPhoto ? 'Foto Model' : 'Foto Produk';
        if (!(await addIngredientBtn.isVisible().catch(() => false))) break;
        const baseName = path.basename(filePath);
        const preAttachCount = await countComposerAttachments();

        // Open asset picker popover if closed (Flow closes popover automatically after each attached ingredient)
        const uploadMediaBtn = page
          .locator('button, [role="button"], [role="menuitem"]')
          .filter({ hasText: /Upload media|Unggah media|^upload$/i })
          .first();
        if (!(await uploadMediaBtn.isVisible().catch(() => false))) {
          await safeFlowClick(page, addIngredientBtn).catch(() => {});
          await page.waitForTimeout(800);
        }

        if (await uploadMediaBtn.isVisible().catch(() => false)) {
          const fcPromise = page.waitForEvent('filechooser', { timeout: 6000 }).catch(() => null);
          await uploadMediaBtn.click().catch(() => {});
          const fc = await fcPromise;
          if (fc) {
            await fc.setFiles(filePath);
            // Wait up to ~28s until [role="option"] switches from "Mengupload..." / "Uploading..." to finished media option
            const upDeadline = Date.now() + 28_000;
            while (Date.now() < upDeadline) {
              if ((await countComposerAttachments()) > preAttachCount) break;
              const optStatus = await page
                .evaluate((targetName) => {
                  const opts = Array.from(document.querySelectorAll('[role="option"]'));
                  const hit = opts.find((o) => (o.textContent || '').includes(targetName));
                  if (!hit) return 'missing';
                  const txt = (hit.textContent || '').replace(/\s+/g, ' ').trim();
                  return /^(mengupload|uploading)/i.test(txt) ? 'uploading' : 'ready';
                }, baseName)
                .catch(() => 'missing');
              if (optStatus === 'ready') break;
              await page.waitForTimeout(700);
            }
          }
        }

        // Click ONLY the matching [role="option"] row (never raw <img> thumbnails which trigger Nano Banana editor)
        if ((await countComposerAttachments()) <= preAttachCount) {
          const optRow = page.locator('[role="option"]').filter({ hasText: baseName }).first();
          if (await optRow.isVisible().catch(() => false)) {
            await optRow.click().catch(() => {});
            await page.waitForTimeout(600);
          }

          if ((await countComposerAttachments()) <= preAttachCount) {
            const addToPromptBtn = page
              .locator('button')
              .filter({ hasText: /Tambahkan ke perintah|Add to prompt/i })
              .first();
            if (
              (await addToPromptBtn.isVisible().catch(() => false)) &&
              !(await addToPromptBtn.isDisabled().catch(() => false))
            ) {
              await addToPromptBtn.click().catch(() => {});
              for (let w = 0; w < 8; w++) {
                await page.waitForTimeout(450);
                if ((await countComposerAttachments()) > preAttachCount) break;
              }
            }
          }
        }

        // Guard against accidental navigation into Google Flow image lightbox ("Apa yang ingin Anda ubah?" / "Selesai")
        const doneEditorBtn = page.locator('button').filter({ hasText: /^Selesai$|^Done$/i }).first();
        if (await doneEditorBtn.isVisible().catch(() => false)) {
          await doneEditorBtn.click().catch(() => {});
          await page.waitForTimeout(500);
        }

        emitSub(26 + (idx + 1) * 4, `${roleLabel} siap di kotak perintah Flow...`);
      }

      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(500);

      const finalAttachedCount = await countComposerAttachments();
      if (finalAttachedCount < filesToAttach.length) {
        const missShot = path.join(videosDir, `${job.id}-flow-attach-missing.png`);
        await page.screenshot({ path: missShot }).catch(() => {});
        throw new VideoGenerationError(
          'generation_failed',
          `Google Flow baru melampirkan ${finalAttachedCount}/${filesToAttach.length} foto referensi (Model + Produk wajib terpasang agar produk tidak melenceng di TikTok). Screenshot: ${path.basename(
            missShot
          )}.`
        );
      }
    }

    // Dismiss Google Flow cookie banner ("glue-cookie-notification-bar") if obstructing the composer
    await dismissCookieBanner(page);

    // 6. Locate visible prompt composer ("Apa yang ingin Anda buat?" / "What do you want to create?")
    const composer = page
      .locator(
        '[role="textbox"][aria-label*="buat" i]:visible, [role="textbox"][aria-label*="create" i]:visible, [role="textbox"][aria-label*="tujuan" i]:visible, div[role="textbox"]:visible, textarea:visible'
      )
      .first();

    const composerReady = await composer.waitFor({ state: 'visible', timeout: 15000 }).then(
      () => true,
      () => false
    );

    if (!composerReady) {
      const debugShot = path.join(videosDir, `${job.id}-flow-debug.png`);
      await page.screenshot({ path: debugShot }).catch(() => { });
      throw new VideoGenerationError(
        'needs_human_auth',
        `Kolom prompt Google Flow tidak muncul pada ${page.url()}. Cek Login Browser / UI Flow (${account.label}) (screenshot: ${path.basename(
          debugShot
        )}).`
      );
    }

    await composer.scrollIntoViewIfNeeded().catch(() => {});
    await composer.click({ force: true });
    // Preserve inline @Image / chip elements inside rich-text composer so Ingredients stay bound
    const composerState = await composer
      .evaluate((el) => {
        const hasChips = Boolean(
          el.querySelector('img, [contenteditable="false"], [data-lexical-decorator], span[data-mention]')
        );
        const text = ((el as HTMLElement).innerText || (el as HTMLTextAreaElement).value || '').trim();
        return { hasChips, hasText: text.length > 0 };
      })
      .catch(() => ({ hasChips: false, hasText: false }));

    if (composerState.hasChips) {
      await page.keyboard.press('Control+End').catch(() => {});
      await page.keyboard.type(' ').catch(() => {});
      await page.keyboard.insertText(prompt);
    } else {
      if (composerState.hasText) {
        await page.keyboard.press('Control+A').catch(() => {});
      }
      await composer.fill(prompt).catch(async () => {
        await page.keyboard.insertText(prompt);
      });
    }
    await page.waitForTimeout(700);

    // 7. Submit prompt ("Mulai pembuatan" / arrow_forward / Generate)
    emitSub(38, `Mengirim prompt ${targetDurationSec}s ke Google Flow...`);
    await dismissCookieBanner(page);
    const generateBtn = page
      .locator(
        'button[aria-label="Mulai pembuatan"], button[aria-label*="Start" i][type="submit"], button[type="submit"]:has-text("arrow_forward"), button:has-text("Generate"), button:has-text("Create")'
      )
      .last();

    if (!(await generateBtn.isVisible().catch(() => false))) {
      await page.keyboard.press('Enter');
    } else {
      await safeFlowClick(page, generateBtn).catch(async () => {
        await composer.focus().catch(() => {});
        await page.keyboard.press('Enter');
      });
    }

    // Snapshot existing video srcs and thumbnail card srcs before submitting
    const initialSrcs = new Set(
      await page
        .evaluate(() =>
          Array.from(document.querySelectorAll('video, video source'))
            .map((v) => (v as HTMLVideoElement).currentSrc || v.getAttribute('src') || '')
            .filter(Boolean)
        )
        .catch(() => [] as string[])
    );
    const initialThumbSrcs = new Set(
      await page
        .evaluate(() =>
          Array.from(document.querySelectorAll('img[alt*="Thumbnail video" i], img[alt*="Generated video" i]'))
            .map((img) => (img as HTMLImageElement).src || '')
            .filter(Boolean)
        )
        .catch(() => [] as string[])
    );

    // 8. Wait up to 5 minutes for generated MP4 response, new video grid card, new <video src>, or Download button
    const renderStart = Date.now();
    const deadline = renderStart + 300_000;
    let cardDownloadAttempts = 0;
    let firstPreviewSeenAt: number | null = null;
    let retriedSubmit = false;

    const finalizeFlowMp4 = async (buf: Buffer, includeDimsLabel: boolean): Promise<GeneratedVideoResult> => {
      fs.writeFileSync(targetMp4Path, buf);
      const postCredit = await readGoogleFlowAccountInfoFromPage(page).catch(() => null);
      if (postCredit && onCreditSnapshot && (postCredit.credits !== null || postCredit.email)) {
        onCreditSnapshot(postCredit);
      }
      const measuredSec = readMp4DurationSec(buf) ?? targetDurationSec;
      const dims = parseMp4Dimensions(buf);
      emitSub(100, `Video MP4 ${dims.width}x${dims.height} (${measuredSec}s) selesai diunduh`);
      return {
        filePath: targetMp4Path,
        publicUrl: `/api/videos/${job.id}.mp4`,
        durationSec: measuredSec,
        providerLabel: includeDimsLabel
          ? `Google Flow Browser (${account.label} · ${dims.width}x${dims.height})`
          : `Google Flow Browser (${account.label})`,
        promptUsed: prompt,
      };
    };
    while (Date.now() < deadline) {
      if (isStopped()) {
        throw new VideoGenerationError('generation_failed', 'Proses dihentikan oleh pengguna.');
      }

      const elapsedMs = Date.now() - renderStart;
      const domPct = await page
        .evaluate(() => {
          const nodes = Array.from(document.querySelectorAll('[role="progressbar"], [class*="progress"], span, div'));
          for (const el of nodes) {
            const t = (el.textContent || '').trim();
            if (/^([1-9]\d?)%$/.test(t)) return Number(t.slice(0, -1));
          }
          return null;
        })
        .catch(() => null);
      const renderSub =
        domPct !== null && domPct > 0 && domPct < 100
          ? Math.round(40 + domPct * 0.54)
          : Math.min(92, Math.round(40 + (1 - Math.exp(-elapsedMs / 55_000)) * 52));
      const elapsedSec = Math.round(elapsedMs / 1000);
      const creditHint =
        creditInfo.credits !== null ? ` · Sisa ${creditInfo.credits} kredit` : '';
      emitSub(
        renderSub,
        `Google Flow merender video ${targetDurationSec}s (${domPct !== null ? `Flow ${domPct}%` : `${elapsedSec}d`}${creditHint})...`
      );

      const midGate = await detectAuthOrCaptchaGate(page);
      if (midGate.gated) {
        throw new VideoGenerationError(
          'needs_human_auth',
          midGate.detail || 'Verifikasi dibutuhkan di Chrome Flow.'
        );
      }

      // Check real 0-credit / quota exhausted errors in English & Indonesian ("Poin tidak cukup" modal)
      const bodyText = await page
        .evaluate(() => document.body.innerText.slice(0, 3500).toLowerCase())
        .catch(() => '');
      const hasSoftLowCreditBanner = bodyText.includes('hampir habis') || bodyText.includes('running low');
      if (
        bodyText.includes('insufficient credits') ||
        bodyText.includes('out of credits') ||
        bodyText.includes('not enough credits') ||
        bodyText.includes('not enough points') ||
        bodyText.includes('poin tidak cukup') ||
        bodyText.includes('poin anda tidak cukup') ||
        bodyText.includes('mendapatkan lebih banyak poin') ||
        bodyText.includes('tidak cukup kredit') ||
        bodyText.includes('kredit tidak mencukupi') ||
        (!hasSoftLowCreditBanner && bodyText.includes('kredit habis'))
      ) {
        throw new VideoGenerationError(
          'insufficient_credits',
          `Kredit Google Flow tidak cukup pada ${creditInfo.email || account.label} (sisa ${
            creditInfo.credits ?? 0
          } kredit). Ganti akun Gmail Flow untuk lanjut.`,
          true
        );
      }

      // Fast-fail if submit did not trigger rendering (e.g., remaining 18 credits < 30 cost for 10s video)
      if (elapsedMs >= 11_000 && !capture.buffer && domPct === null) {
        const composerStillHasPrompt = await composer
          .evaluate((el) => ((el as HTMLElement).innerText || (el as HTMLTextAreaElement).value || '').trim().length > 100)
          .catch(() => false);
        const submitDisabled = await generateBtn
          .evaluate((b) => Boolean((b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true'))
          .catch(() => false);

        if (composerStillHasPrompt && !retriedSubmit && !submitDisabled) {
          retriedSubmit = true;
          await safeFlowClick(page, generateBtn).catch(async () => {
            await composer.focus().catch(() => {});
            await page.keyboard.press('Enter');
          });
        } else if (elapsedMs >= 22_000 && composerStillHasPrompt) {
          const freshCredit = await readGoogleFlowAccountInfoFromPage(page);
          if (onCreditSnapshot && (freshCredit.credits !== null || freshCredit.email)) {
            onCreditSnapshot(freshCredit);
          }
          const latestCredits = freshCredit.credits ?? creditInfo.credits;
          const isLowFor10s = latestCredits !== null && latestCredits < 30;
          if (hasSoftLowCreditBanner || isLowFor10s || submitDisabled) {
            throw new VideoGenerationError(
              'insufficient_credits',
              `Kredit Google Flow tidak cukup untuk membuat video ${targetDurationSec} dtk (sisa ${
                latestCredits ?? 'minim'
              } kredit di ${freshCredit.email || creditInfo.email || account.label}${
                freshCredit.resetLabel ? ` · ${freshCredit.resetLabel}` : ''
              }). Silakan Logout & Login akun Gmail Flow lain.`,
              true
            );
          }
          const rejectShot = path.join(videosDir, `${job.id}-flow-submit-blocked.png`);
          await page.screenshot({ path: rejectShot }).catch(() => {});
          throw new VideoGenerationError(
            'generation_failed',
            `Tombol Generate Google Flow tidak memulai render setelah 22 detik (cek kredit / batasan akun di ${
              freshCredit.email || account.label
            }; screenshot: ${path.basename(rejectShot)}).`
          );
        }
      }
      if (bodyText.includes('rate limit') || bodyText.includes('too many requests')) {
        throw new VideoGenerationError(
          'rate_limit_exceeded',
          `Rate limit Google Flow terdeteksi pada ${account.label}.`,
          true
        );
      }

      // 8A. Prioritize finished card Menu -> Download -> highest resolution (4K > 2K > 1080p > Original > 720p)
      // so we never settle for a lower-resolution preview <video> stream when max resolution is offered.
      const newVideoCard = await page
        .evaluate((knownThumbs) => {
          const imgs = Array.from(document.querySelectorAll('img[alt*="Thumbnail video" i], img[alt*="Generated video" i]'));
          for (const img of imgs) {
            const el = img as HTMLImageElement;
            const src = el.src || '';
            if (!src || knownThumbs.includes(src)) continue;
            if (!el.complete || el.naturalWidth <= 0) continue;
            el.scrollIntoView({ block: 'center', inline: 'nearest' });
            const ir = el.getBoundingClientRect();
            if (ir.width < 40 || ir.height < 40) continue;

            let p: HTMLElement | null = el.parentElement;
            let moreRect: { left: number; top: number; width: number; height: number } | null = null;
            let cardText = '';
            for (let d = 0; d < 6 && p; d++) {
              const mb = p.querySelector('button[aria-label*="Opsi lainnya" i], button[aria-label*="More options" i]') as HTMLElement | null;
              if (mb) {
                const mr = mb.getBoundingClientRect();
                moreRect = { left: mr.left, top: mr.top, width: mr.width, height: mr.height };
                cardText = (p.innerText || '').toLowerCase();
                break;
              }
              p = p.parentElement;
            }
            if (!moreRect || /\b\d{1,3}%|membuat|generating|queue|antre/i.test(cardText)) continue;
            return {
              src,
              ir: { left: ir.left, top: ir.top, width: ir.width, height: ir.height },
              moreRect,
            };
          }
          return null;
        }, Array.from(initialThumbSrcs))
        .catch(() => null);

      if (newVideoCard) {
        emitSub(95, `Video ${targetDurationSec}s selesai di Flow, mengunduh MP4 resolusi tertinggi (4K/1080p)...`);
        await page.waitForTimeout(900);

        if (newVideoCard.moreRect && cardDownloadAttempts < 3) {
          cardDownloadAttempts += 1;
          const ir = newVideoCard.ir;
          const mr = newVideoCard.moreRect;
          await page.mouse.move(ir.left + ir.width / 2, ir.top + ir.height / 2);
          await page.waitForTimeout(450);
          await page.mouse.click(mr.left + mr.width / 2, mr.top + mr.height / 2);
          await page.waitForTimeout(700);

          const dlPromise = page.waitForEvent('download', { timeout: 18000 }).catch(() => null);
          const dlMenu = page
            .locator('[role="menuitem"]:has-text("Download"), [role="menuitem"]:has-text("Unduh")')
            .first();
          if (await dlMenu.isVisible().catch(() => false)) {
            await dlMenu.hover().catch(() => {});
            await page.waitForTimeout(600);
            const subItemSel = '[role="menuitem"], [role="menuitemradio"]';
            const anySubmenu = page
              .locator(subItemSel)
              .filter({ hasText: /4k|2160p|2k|1440p|1080p|Ukuran asli|Original size|720p/i })
              .first();
            let hasSubmenu = await anySubmenu
              .waitFor({ state: 'visible', timeout: 2200 })
              .then(() => true, () => false);
            let clickedDirect = false;
            if (!hasSubmenu) {
              // Some Flow UIs open the quality submenu on click instead of hover
              await dlMenu.click({ force: true }).catch(() => {});
              clickedDirect = true;
              hasSubmenu = await anySubmenu
                .waitFor({ state: 'visible', timeout: 1200 })
                .then(() => true, () => false);
            }
            if (hasSubmenu) {
              // Pick the highest ENABLED / UNLOCKED resolution item, skipping greyed-out "4K Upgrade" locks.
              const bestIdx = await page
                .evaluate((sel) => {
                  const items = Array.from(document.querySelectorAll(sel));
                  const priorityOf = (txt: string): number => {
                    if (/270p|gif/i.test(txt)) return -1;
                    if (/4k|2160p/i.test(txt)) return 5;
                    if (/2k|1440p/i.test(txt)) return 4;
                    if (/1080p/i.test(txt)) return 3;
                    if (/720p/i.test(txt)) return 2;
                    if (/ukuran asli|original size/i.test(txt)) return 1;
                    return 0;
                  };
                  let chosenIdx = -1;
                  let chosenScore = -1;
                  for (let i = 0; i < items.length; i += 1) {
                    const el = items[i] as HTMLElement;
                    const rect = el.getBoundingClientRect();
                    if (rect.width <= 0 || rect.height <= 0) continue;
                    const st = window.getComputedStyle(el);
                    if (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none') continue;
                    if (Number(st.opacity) < 0.7) continue;
                    if (
                      el.getAttribute('aria-disabled') === 'true' ||
                      el.hasAttribute('disabled') ||
                      el.hasAttribute('data-disabled')
                    ) {
                      continue;
                    }
                    const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
                    if (/\bupgrade\b|tingkatkan paket|berlangganan/i.test(txt)) continue;
                    const hasUpgradeBadge = Array.from(el.querySelectorAll('button, span, div')).some((c) =>
                      /\bupgrade\b/i.test((c.textContent || '').trim())
                    );
                    if (hasUpgradeBadge) continue;
                    const p = priorityOf(txt);
                    if (p > chosenScore) {
                      chosenScore = p;
                      chosenIdx = i;
                    }
                  }
                  return chosenIdx;
                }, subItemSel)
                .catch(() => -1);

              if (bestIdx >= 0) {
                const candidate = page.locator(subItemSel).nth(bestIdx);
                await candidate.click({ timeout: 5000 }).catch(async () => {
                  await candidate.click({ force: true }).catch(() => {});
                });
                clickedDirect = true;
              }
            }
            if (!clickedDirect) {
              await dlMenu.click({ force: true }).catch(() => {});
            }

            const download = await dlPromise;
            if (download) {
              await download.saveAs(targetMp4Path);
              if (fs.existsSync(targetMp4Path) && fs.statSync(targetMp4Path).size > 30_000) {
                return finalizeFlowMp4(fs.readFileSync(targetMp4Path), true);
              }
            }
          }
          await page.keyboard.press('Escape').catch(() => {});
          await page.waitForTimeout(300);
        }

        // Secondary card extraction: double-click card to mount <video> player with Download button
        const ir = newVideoCard.ir;
        await page.mouse.dblclick(ir.left + ir.width / 2, ir.top + ir.height / 2);
        await page.waitForTimeout(1800);
      }

      const downloadBtn = page
        .locator(
          'a[download], button:has-text("Download"), button:has-text("Unduh"), button[aria-label*="Download" i], button[aria-label*="Unduh" i]'
        )
        .first();
      if (await downloadBtn.isVisible().catch(() => false)) {
        const dlPromise = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
        await downloadBtn.click().catch(() => {});
        const download = await dlPromise;
        if (download) {
          await download.saveAs(targetMp4Path);
          if (fs.existsSync(targetMp4Path) && fs.statSync(targetMp4Path).size > 10_000) {
            return finalizeFlowMp4(fs.readFileSync(targetMp4Path), true);
          }
        }
      }

      // 8B. Fallback to captured network MP4 or <video src> stream if Download menu wasn't ready/available
      const hasPreviewStream = Boolean(capture.buffer && capture.buffer.length > 50_000);
      if (hasPreviewStream && firstPreviewSeenAt === null) {
        firstPreviewSeenAt = Date.now();
      }
      const allowStreamFallback =
        cardDownloadAttempts >= 2 ||
        (!newVideoCard && ((firstPreviewSeenAt !== null && Date.now() - firstPreviewSeenAt >= 6000) || elapsedMs >= 25_000));

      if (hasPreviewStream && capture.buffer && (allowStreamFallback || cardDownloadAttempts >= 2)) {
        return finalizeFlowMp4(capture.buffer, true);
      }

      const newVideoSrc = allowStreamFallback
        ? await page
            .evaluate((known) => {
              const videos = Array.from(document.querySelectorAll('video, video source'));
              for (const el of videos) {
                const src = (el as HTMLVideoElement).currentSrc || el.getAttribute('src') || '';
                if (src && !known.includes(src) && !src.includes('onboarding')) {
                  return src;
                }
              }
              return null;
            }, Array.from(initialSrcs))
            .catch(() => null)
        : null;

      if (newVideoSrc) {
        if (/^https?:\/\//i.test(newVideoSrc)) {
          const dl = await context.request.get(newVideoSrc).catch(() => null);
          if (dl && dl.ok()) {
            const buf = await dl.body();
            if (buf.length > 50_000) {
              return finalizeFlowMp4(buf, true);
            }
          }
        } else if (newVideoSrc.startsWith('blob:')) {
          const blobBytes = await page
            .evaluate(async (u) => {
              const r = await fetch(u);
              const ab = await r.arrayBuffer();
              return Array.from(new Uint8Array(ab));
            }, newVideoSrc)
            .catch(() => null);
          if (blobBytes && blobBytes.length > 50_000) {
            return finalizeFlowMp4(Buffer.from(blobBytes), true);
          }
        }
      }

      await page.waitForTimeout(3000);
    }

    const timeoutShot = path.join(videosDir, `${job.id}-flow-timeout.png`);
    await page.screenshot({ path: timeoutShot }).catch(() => { });
    throw new VideoGenerationError(
      'generation_failed',
      `Timeout 5 menit menunggu video MP4 dari Google Flow (${account.label}). Screenshot disimpan ke ${path.basename(
        timeoutShot
      )}.`
    );
  });
}

export async function generateRealVideo(params: {
  job: VideoJob;
  account: GoogleFlowAccount;
  config: OfficeConfig;
  isStopped: () => boolean;
  onProgress?: VideoProgressCallback;
  onCreditSnapshot?: FlowCreditCallback;
}): Promise<GeneratedVideoResult> {
  const { config } = params;
  if (config.videoEngine === 'google_veo_api') {
    return generateViaVeoApi(params);
  }
  if (config.videoEngine === 'google_flow_browser') {
    return generateViaFlowBrowser(params);
  }
  throw new VideoGenerationError(
    'missing_config',
    `videoEngine "${config.videoEngine}" bukan engine render MP4 nyata.`
  );
}
