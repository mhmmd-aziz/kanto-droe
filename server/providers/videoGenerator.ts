import fs from 'fs';
import path from 'path';
import type { Locator, Page } from 'playwright-core';
import type { GoogleFlowAccount, OfficeConfig, VideoJob } from '../../shared/types';
import { detectAuthOrCaptchaGate, resolveFlowProfileId, withPersistentBrowser } from './browserSession';
import { sanitizeAntiGridPrompt } from '../skillDesigner';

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
    return sanitizeAntiGridPrompt(job.promptCanvas1).slice(0, 2900);
  }
  const beats = job.storyboard
    .slice(0, 6)
    .map((p) => `${p.timeRange} [${p.camera}]: ${p.visualPrompt}`)
    .join('. ');

  return sanitizeAntiGridPrompt(
    `Full-screen vertical 9:16 live-action TikTok affiliate studio commercial for "${job.productName}" (${job.category})${job.dimensionsCm ? `, dimensions ${job.dimensionsCm}` : ''
    }. Clean modern Indonesian room lighting, Indonesian female presenter holding and demonstrating the exact product naturally (five fingers visible naturally, no hand or text distortion). ${beats}. Upbeat high-contrast commercial color grade.`
  ).slice(0, 2400);
}

/**
 * Generate a real vertical 9:16 MP4 video via Google Gemini API Veo (:predictLongRunning).
 */
export async function generateViaVeoApi(params: {
  job: VideoJob;
  account: GoogleFlowAccount;
  config: OfficeConfig;
  isStopped: () => boolean;
}): Promise<GeneratedVideoResult> {
  const { job, account, config, isStopped } = params;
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

  return {
    filePath,
    publicUrl: `/api/videos/${job.id}.mp4`,
    durationSec: 8,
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
}): Promise<GeneratedVideoResult> {
  const { job, account, config, isStopped } = params;
  const profileId = resolveFlowProfileId(account, config);
  const videosDir = ensureVideosDir();
  const prompt = buildFlowVisualPrompt(job);
  const targetMp4Path = path.join(videosDir, `${job.id}.mp4`);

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

    // 4. Open "Pemicu setelan" / Settings popover -> Video -> Bahan/Ingredients -> 9:16 -> 720p -> x1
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

      if (filesToAttach.length > 0) {
        await ensurePopoverOpen();
        const bahanRadio = page
          .locator('button[role="radio"], button')
          .filter({ hasText: /Bahan|Ingredients/i })
          .first();
        if (await bahanRadio.isVisible().catch(() => false)) {
          await bahanRadio.click().catch(() => { });
          await page.waitForTimeout(400);
        }
      }

      await ensurePopoverOpen();
      const ratio916 = page.locator('button[role="radio"], button').filter({ hasText: /9:16/ }).first();
      if (await ratio916.isVisible().catch(() => false)) {
        await ratio916.click().catch(() => { });
        await page.waitForTimeout(350);
      }

      await ensurePopoverOpen();
      const res720 = page.locator('button[role="radio"], button').filter({ hasText: /720p/i }).first();
      if (await res720.isVisible().catch(() => false)) {
        await res720.click().catch(() => { });
        await page.waitForTimeout(350);
      }

      // Select x1 so we don't spend double credits per video run
      await ensurePopoverOpen();
      const countX1 = page.locator('button[role="radio"], button').filter({ hasText: /^x1$/i }).first();
      if (await countX1.isVisible().catch(() => false)) {
        await countX1.click().catch(() => { });
        await page.waitForTimeout(350);
      }

      await page.keyboard.press('Escape').catch(() => { });
      await page.waitForTimeout(500);
    }

    // 5. Upload Foto Model (Cewek) + Foto Produk via "+" -> "Upload media", wait 100%, and click "Tambahkan ke perintah"
    if (filesToAttach.length > 0) {
      const addIngredientBtn = page
        .locator(
          'button[aria-label*="Tambahkan bahan" i], button[aria-label*="Add ingredient" i], button[aria-label*="Add media" i]'
        )
        .first();

      for (const filePath of filesToAttach) {
        if (!(await addIngredientBtn.isVisible().catch(() => false))) break;
        const baseName = path.basename(filePath);

        // Open asset picker popover if not open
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
          await uploadMediaBtn.click().catch(() => { });
          const fc = await fcPromise;
          if (fc) {
            await fc.setFiles(filePath);
            // Wait up to 18s for upload progress to reach 100% and appear in picker/media
            const upDeadline = Date.now() + 18_000;
            while (Date.now() < upDeadline) {
              const hasUploadedChip = await page
                .locator(`img[alt*="${baseName}"], button:has-text("${baseName}")`)
                .first()
                .isVisible()
                .catch(() => false);
              const stillUploadingPct = await page
                .evaluate(() => /\b\d{1,2}%/.test(document.body.innerText.slice(0, 1200)))
                .catch(() => false);
              if (hasUploadedChip && !stillUploadingPct) break;
              await page.waitForTimeout(800);
            }
          }
        }

        // Select the uploaded image item in the picker if not already selected, then click "Tambahkan ke perintah"
        const uploadedRow = page
          .locator(`button:has-text("${baseName}"), [role="option"]:has-text("${baseName}"), img[alt*="${baseName}"]`)
          .first();
        if (await uploadedRow.isVisible().catch(() => false)) {
          await uploadedRow.click().catch(() => { });
          await page.waitForTimeout(500);
        }

        const addToPromptBtn = page
          .locator('button')
          .filter({ hasText: /Tambahkan ke perintah|Add to prompt/i })
          .first();
        if (await addToPromptBtn.isVisible().catch(() => false)) {
          await addToPromptBtn.click().catch(() => { });
          await page.waitForTimeout(700);
        }
      }

      await page.keyboard.press('Escape').catch(() => { });
      await page.waitForTimeout(500);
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
    await page.keyboard.press('Control+A').catch(() => { });
    await composer.fill(prompt).catch(async () => {
      await page.keyboard.insertText(prompt);
    });
    await page.waitForTimeout(700);

    // 7. Submit prompt ("Mulai pembuatan" / arrow_forward / Generate)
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

    // Snapshot existing video srcs (empty on new project)
    const initialSrcs = new Set(
      await page
        .evaluate(() =>
          Array.from(document.querySelectorAll('video, video source'))
            .map((v) => (v as HTMLVideoElement).currentSrc || v.getAttribute('src') || '')
            .filter(Boolean)
        )
        .catch(() => [] as string[])
    );

    // 8. Wait up to 4 minutes for generated MP4 response, new <video src>, or Download/Unduh button
    const deadline = Date.now() + 240_000;
    while (Date.now() < deadline) {
      if (isStopped()) {
        throw new VideoGenerationError('generation_failed', 'Proses dihentikan oleh pengguna.');
      }

      const midGate = await detectAuthOrCaptchaGate(page);
      if (midGate.gated) {
        throw new VideoGenerationError(
          'needs_human_auth',
          midGate.detail || 'Verifikasi dibutuhkan di Chrome Flow.'
        );
      }

      // Check real 0-credit / quota exhausted errors in English & Indonesian ("Poin tidak cukup" modal)
      const bodyText = await page
        .evaluate(() => document.body.innerText.slice(0, 3000).toLowerCase())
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
          `Poin/Kredit Google Flow habis pada ${account.label}. Auto-rotasi ke akun berikutnya...`,
          true
        );
      }
      if (bodyText.includes('rate limit') || bodyText.includes('too many requests')) {
        throw new VideoGenerationError(
          'rate_limit_exceeded',
          `Rate limit Google Flow terdeteksi pada ${account.label}.`,
          true
        );
      }

      if (capture.buffer && capture.buffer.length > 50_000) {
        fs.writeFileSync(targetMp4Path, capture.buffer);
        return {
          filePath: targetMp4Path,
          publicUrl: `/api/videos/${job.id}.mp4`,
          durationSec: 10,
          providerLabel: `Google Flow Browser (${account.label})`,
          promptUsed: prompt,
        };
      }

      // Check for newly rendered <video> element in the workspace
      const newVideoSrc = await page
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
        .catch(() => null);

      if (newVideoSrc) {
        if (/^https?:\/\//i.test(newVideoSrc)) {
          const dl = await context.request.get(newVideoSrc).catch(() => null);
          if (dl && dl.ok()) {
            const buf = await dl.body();
            if (buf.length > 50_000) {
              fs.writeFileSync(targetMp4Path, buf);
              return {
                filePath: targetMp4Path,
                publicUrl: `/api/videos/${job.id}.mp4`,
                durationSec: 10,
                providerLabel: `Google Flow Browser (${account.label})`,
                promptUsed: prompt,
              };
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
            fs.writeFileSync(targetMp4Path, Buffer.from(blobBytes));
            return {
              filePath: targetMp4Path,
              publicUrl: `/api/videos/${job.id}.mp4`,
              durationSec: 10,
              providerLabel: `Google Flow Browser (${account.label})`,
              promptUsed: prompt,
            };
          }
        }
      }

      const downloadBtn = page
        .locator(
          'a[download], button:has-text("Download"), button:has-text("Unduh"), button[aria-label*="Download" i], button[aria-label*="Unduh" i]'
        )
        .first();
      if (await downloadBtn.isVisible().catch(() => false)) {
        const dlPromise = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
        await downloadBtn.click().catch(() => { });
        const download = await dlPromise;
        if (download) {
          await download.saveAs(targetMp4Path);
          if (fs.existsSync(targetMp4Path) && fs.statSync(targetMp4Path).size > 10_000) {
            return {
              filePath: targetMp4Path,
              publicUrl: `/api/videos/${job.id}.mp4`,
              durationSec: 10,
              providerLabel: `Google Flow Browser (${account.label})`,
              promptUsed: prompt,
            };
          }
        }
      }

      await page.waitForTimeout(3000);
    }

    const timeoutShot = path.join(videosDir, `${job.id}-flow-timeout.png`);
    await page.screenshot({ path: timeoutShot }).catch(() => { });
    throw new VideoGenerationError(
      'generation_failed',
      `Timeout 4 menit menunggu video MP4 dari Google Flow (${account.label}). Screenshot disimpan ke ${path.basename(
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
