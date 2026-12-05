import fs from 'fs';
import path from 'path';
import type { Locator, Page } from 'playwright-core';
import type { OfficeConfig, UploadAccount, VideoJob } from '../../shared/types';
import { detectAuthOrCaptchaGate, resolveTiktokProfileId, withPersistentBrowser } from './browserSession';

export type UploadErrorCode =
  | 'missing_video_file'
  | 'missing_config'
  | 'needs_human_auth'
  | 'rate_limit_exceeded'
  | 'upload_failed';

export class TiktokUploadError extends Error {
  public readonly code: UploadErrorCode;

  constructor(code: UploadErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export type UploadProgressCallback = (percent: number, label: string) => void;

export interface TiktokUploadResult {
  publishId: string;
  remoteStatus: string;
  detail: string;
  yellowBasketStatus?: 'attached' | 'draft_pending' | 'skipped' | 'not_found';
  yellowBasketDetail?: string;
}

function buildCaptionText(job: VideoJob): string {
  const tags = job.hashtags.slice(0, 5).join(' ');
  const parts = [job.videoTitle?.trim(), job.caption?.trim(), tags].filter(Boolean);
  return parts.join('\n\n').trim().slice(0, 2200);
}

/**
 * Upload real MP4 directly via TikTok Content Posting API v2 (OAuth2 Bearer token).
 * Supports Drafts/Inbox (`video.upload`) and Direct Post (`video.publish`).
 */
export async function uploadViaTikTokOpenApi(params: {
  job: VideoJob;
  account: UploadAccount;
  config: OfficeConfig;
  onProgress?: UploadProgressCallback;
}): Promise<TiktokUploadResult> {
  const { job, account, config, onProgress } = params;
  onProgress?.(78, `Menginisiasi TikTok Open API (${account.handle})...`);
  const mp4Path = job.videoFilePath;
  if (!mp4Path || !fs.existsSync(mp4Path)) {
    throw new TiktokUploadError('missing_video_file', 'File MP4 video belum tersedia di disk.');
  }

  const token =
    (account.tiktokAccessToken && !account.tiktokAccessToken.startsWith('••••')
      ? account.tiktokAccessToken
      : '') ||
    (config.tiktokAccessToken && !config.tiktokAccessToken.startsWith('••••')
      ? config.tiktokAccessToken
      : '');

  if (!token) {
    throw new TiktokUploadError(
      'missing_config',
      'TikTok Open API Access Token belum diisi. Isi di Orkestrator atau per akun TikTok.'
    );
  }

  const stat = fs.statSync(mp4Path);
  const videoSize = stat.size;
  if (videoSize < 10_000) {
    throw new TiktokUploadError('missing_video_file', `Ukuran MP4 tidak valid (${videoSize} bytes).`);
  }

  // Per TikTok API v2 chunk rules: videos <= 64MB (including < 5MB) upload as 1 chunk cleanly.
  const chunkSize = videoSize <= 64 * 1024 * 1024 ? videoSize : 10 * 1024 * 1024;
  const totalChunks = videoSize <= 64 * 1024 * 1024 ? 1 : Math.floor(videoSize / chunkSize);

  const publishMode = account.publishMode || config.tiktokPublishMode || 'draft';
  const caption = buildCaptionText(job);

  let initEndpoint = 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/';
  let initPayload: Record<string, unknown> = {
    source_info: {
      source: 'FILE_UPLOAD',
      video_size: videoSize,
      chunk_size: chunkSize,
      total_chunk_count: totalChunks,
    },
  };

  if (publishMode === 'publish') {
    const infoResp = await fetch('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: '{}',
    });

    if (!infoResp.ok) {
      const txt = await infoResp.text();
      throw new TiktokUploadError(
        infoResp.status === 401 ? 'needs_human_auth' : 'upload_failed',
        `TikTok creator_info gagal (${infoResp.status}): ${txt.slice(0, 180)}`
      );
    }

    const infoJson = (await infoResp.json()) as {
      data?: { privacy_level_options?: string[] };
      error?: { code?: string; message?: string };
    };
    const allowedLevels = infoJson.data?.privacy_level_options ?? ['SELF_ONLY'];
    const desired = config.tiktokPrivacyLevel || 'SELF_ONLY';
    const privacyLevel = allowedLevels.includes(desired) ? desired : allowedLevels[0] || 'SELF_ONLY';

    initEndpoint = 'https://open.tiktokapis.com/v2/post/publish/video/init/';
    initPayload = {
      post_info: {
        title: caption,
        privacy_level: privacyLevel,
        disable_duet: false,
        disable_comment: false,
        disable_stitch: false,
      },
      source_info: {
        source: 'FILE_UPLOAD',
        video_size: videoSize,
        chunk_size: chunkSize,
        total_chunk_count: totalChunks,
      },
    };
  }

  const initResp = await fetch(initEndpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify(initPayload),
  });

  const initJson = (await initResp.json().catch(() => ({}))) as {
    data?: { publish_id?: string; upload_url?: string };
    error?: { code?: string; message?: string };
  };

  if (!initResp.ok || !initJson.data?.upload_url || !initJson.data?.publish_id) {
    const code = initJson.error?.code || String(initResp.status);
    const msg = initJson.error?.message || `HTTP ${initResp.status}`;
    if (code === 'rate_limit_exceeded' || initResp.status === 429) {
      throw new TiktokUploadError('rate_limit_exceeded', `TikTok API rate limit: ${msg}`);
    }
    throw new TiktokUploadError('upload_failed', `TikTok init upload gagal (${code}): ${msg}`);
  }

  const { publish_id: publishId, upload_url: uploadUrl } = initJson.data;
  const fileBuffer = fs.readFileSync(mp4Path);

  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    const end = i === totalChunks - 1 ? videoSize - 1 : (i + 1) * chunkSize - 1;
    const chunk = fileBuffer.subarray(start, end + 1);

    const putResp = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Range': `bytes ${start}-${end}/${videoSize}`,
        'Content-Length': String(chunk.length),
        'Content-Type': 'video/mp4',
      },
      body: chunk,
    });

    if (!putResp.ok) {
      const errTxt = await putResp.text().catch(() => '');
      throw new TiktokUploadError(
        'upload_failed',
        `Upload chunk ${i + 1}/${totalChunks} gagal (${putResp.status}): ${errTxt.slice(0, 160)}`
      );
    }
  }

  // Poll TikTok publish status up to 60s
  let remoteStatus = publishMode === 'draft' ? 'SEND_TO_USER_INBOX' : 'PROCESSING_UPLOAD';
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    const statusResp = await fetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({ publish_id: publishId }),
    });
    if (!statusResp.ok) continue;
    const statusJson = (await statusResp.json().catch(() => ({}))) as {
      data?: { status?: string; fail_reason?: string };
    };
    if (statusJson.data?.status) {
      remoteStatus = statusJson.data.status;
      if (remoteStatus === 'PUBLISH_COMPLETE' || remoteStatus === 'SEND_TO_USER_INBOX') {
        break;
      }
      if (remoteStatus === 'FAILED') {
        throw new TiktokUploadError(
          'upload_failed',
          `TikTok status FAILED: ${statusJson.data.fail_reason || 'unknown'}`
        );
      }
    }
  }

  return {
    publishId,
    remoteStatus,
    detail: `TikTok Open API v2 (${publishMode === 'draft' ? 'Inbox Draft' : 'Direct Post'}) · status ${remoteStatus}`,
  };
}

/**
 * Dismiss TikTok Studio onboarding tooltips (#react-joyride-portal) and floating promo/info modals
 * (.TUXModal-overlay / [data-floating-ui-portal]) before interacting with caption, Add link, or Draft/Post.
 */
async function dismissTikTokStudioOverlays(page: Page): Promise<void> {
  const safeDismissPattern = /^(got it|mengerti|saya mengerti|oke|ok|skip|lewati|close|tutup|not now|lain kali|later|nanti|cancel|batal|no thanks|no, thanks|tidak|done|selesai|understand|dismiss)$/i;
  const dangerousPattern = /discard|delete|hapus|leave|exit|keluar|buang|remove/i;

  for (let pass = 0; pass < 4; pass++) {
    let clickedAny = false;

    // 1. React Joyride guided tour overlay (#react-joyride-portal)
    const joyridePortal = page.locator('#react-joyride-portal');
    const joyrideOverlay = joyridePortal.locator('.react-joyride__overlay, [data-test-id="overlay"]').first();
    if (await joyrideOverlay.isVisible().catch(() => false)) {
      const joyrideBtn = joyridePortal
        .locator(
          '[data-test-id="button-skip"], [data-action="skip"], [data-test-id="button-close"], [data-action="close"], button[aria-label*="skip" i], button[aria-label*="close" i], .react-joyride__tooltip button'
        )
        .first();
      if (await joyrideBtn.isVisible().catch(() => false)) {
        const txt = ((await joyrideBtn.textContent().catch(() => '')) || '').trim();
        if (!dangerousPattern.test(txt)) {
          await joyrideBtn.click({ force: true, timeout: 2500 }).catch(() => {});
          clickedAny = true;
          await page.waitForTimeout(350);
          continue;
        }
      }
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(300);
    }

    // 2. Floating UI / TUXModal promo or feature tip overlays (never clicking inside Add Product dialog when not open)
    const overlayModal = page
      .locator('[data-floating-ui-portal] [role="dialog"], [data-floating-ui-portal] .TUXModal, .TUXModal-overlay')
      .first();
    const isModalOverlayVisible = await overlayModal.isVisible().catch(() => false);
    if (!isModalOverlayVisible) break;

    const modalButtons = page.locator(
      '[data-floating-ui-portal] button:visible, .TUXModal button:visible, [data-floating-ui-portal] [aria-label="Close" i]:visible, [data-floating-ui-portal] [aria-label="Tutup" i]:visible'
    );
    const btnCount = await modalButtons.count().catch(() => 0);
    for (let i = 0; i < Math.min(btnCount, 10); i++) {
      const btn = modalButtons.nth(i);
      const txt = ((await btn.textContent().catch(() => '')) || '').trim();
      const aria = ((await btn.getAttribute('aria-label').catch(() => '')) || '').trim();
      if (dangerousPattern.test(txt) || dangerousPattern.test(aria)) continue;
      if (
        safeDismissPattern.test(txt) ||
        /^(close|tutup|skip|got it|mengerti)$/i.test(aria) ||
        (txt === '' && aria !== '')
      ) {
        await btn.click({ force: true, timeout: 2500 }).catch(() => {});
        clickedAny = true;
        await page.waitForTimeout(350);
        break;
      }
    }

    if (!clickedAny) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(300);
      break;
    }
  }
}

async function safeTikTokClick(page: Page, locator: Locator): Promise<void> {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  try {
    await locator.click({ timeout: 7000 });
  } catch (err) {
    await dismissTikTokStudioOverlays(page);
    await locator.click({ force: true, timeout: 7000 }).catch(() => {
      throw err;
    });
  }
}

/**
 * Upload real MP4 into TikTok Studio Web (https://www.tiktok.com/tiktokstudio/upload)
 * using the user's persistent authenticated Chrome profile.
 */
export async function uploadViaTikTokStudioBrowser(params: {
  job: VideoJob;
  account: UploadAccount;
  config: OfficeConfig;
  onProgress?: UploadProgressCallback;
}): Promise<TiktokUploadResult> {
  const { job, account, config, onProgress } = params;
  const mp4Path = job.videoFilePath;
  if (!mp4Path || !fs.existsSync(mp4Path)) {
    throw new TiktokUploadError('missing_video_file', 'File MP4 video belum tersedia di disk.');
  }

  const profileId = resolveTiktokProfileId(account, config);
  const publishMode = account.publishMode || config.tiktokPublishMode || 'draft';
  const caption = buildCaptionText(job);
  onProgress?.(76, `Membuka TikTok Studio (${account.handle})...`);

  return withPersistentBrowser(profileId, async (_context, page) => {
    await page.goto('https://www.tiktok.com/tiktokstudio/upload?from=webapp', {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });
    await page.waitForTimeout(3000);

    const gate = await detectAuthOrCaptchaGate(page);
    if (gate.gated) {
      throw new TiktokUploadError(
        'needs_human_auth',
        gate.detail || `Akun ${account.handle} belum login atau butuh verifikasi manusia di TikTok.`
      );
    }

    const fileInput = page.locator('input[type="file"]').first();
    const hasInput = await fileInput.waitFor({ state: 'attached', timeout: 15000 }).then(
      () => true,
      () => false
    );
    if (!hasInput) {
      const shot = path.join(path.dirname(mp4Path), `${job.id}-tiktok-no-input.png`);
      await page.screenshot({ path: shot }).catch(() => {});
      throw new TiktokUploadError(
        'needs_human_auth',
        `Halaman upload TikTok Studio tidak siap (${account.handle}). Cek login Chrome akun tersebut (screenshot: ${path.basename(
          shot
        )}).`
      );
    }

    onProgress?.(80, `Mengunggah MP4 ke TikTok Studio (${account.handle})...`);
    await fileInput.setInputFiles(mp4Path);

    // Wait for upload processing and caption editor to become visible
    const captionEditor = page.locator('div[contenteditable="true"]').first();
    const editorVisible = await captionEditor.waitFor({ state: 'visible', timeout: 90000 }).then(
      () => true,
      () => false
    );

    const midGate = await detectAuthOrCaptchaGate(page);
    if (midGate.gated) {
      throw new TiktokUploadError('needs_human_auth', midGate.detail || 'CAPTCHA TikTok muncul saat upload.');
    }

    if (!editorVisible) {
      const shot = path.join(path.dirname(mp4Path), `${job.id}-tiktok-editor-timeout.png`);
      await page.screenshot({ path: shot }).catch(() => {});
      throw new TiktokUploadError(
        'upload_failed',
        `Editor caption TikTok Studio belum muncul setelah 90 detik (screenshot: ${path.basename(shot)}).`
      );
    }

    // Dismiss TikTok Studio overlay tips (TUXModal / react-joyride) BEFORE interacting with caption editor
    onProgress?.(84, 'Mengisi judul, caption & 5 hashtag TikTok...');
    await dismissTikTokStudioOverlays(page);

    await safeTikTokClick(page, captionEditor);
    await page.keyboard.press('Control+A').catch(() => {});
    await page.keyboard.press('Backspace').catch(() => {});
    await page.keyboard.insertText(caption);
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(500);
    await dismissTikTokStudioOverlays(page);

    // Attach Yellow Basket / Keranjang Kuning via TikTok Studio's verified 3-step modal:
    // Step 1: Add link -> Products -> Next
    // Step 2: Showcase products -> Search by exact tiktokProductId (never swaps!) -> select row radio -> Next
    // Step 3: Add product links (30-char display title) -> Add
    let yellowBasketStatus: TiktokUploadResult['yellowBasketStatus'] = 'draft_pending';
    let yellowBasketDetail =
      'Video & judul/caption/5 hashtag siap. Tautkan produk keranjang kuning jika belum terpilih otomatis.';
    const lockedId = (job.tiktokProductId || '').trim();
    const rawQuery = (job.tiktokShowcaseTitle || job.tiktokProductQuery || job.productName || '').trim();

    if (lockedId || rawQuery) {
      const words = rawQuery
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .trim()
        .split(/\s+/)
        .filter((w) => w.length >= 2);
      const textQueryCandidates = Array.from(
        new Set(
          [
            job.tiktokShowcaseTitle?.slice(0, 50) || '',
            rawQuery.slice(0, 50),
            words.slice(0, 4).join(' '),
            words.slice(0, 2).join(' '),
            words[0] || '',
          ].filter((q) => q.length >= 2)
        )
      );

      const addLinkBtn = page
        .locator(
          '.anchor-entry-container button, div:has(> .title-v2:has-text("Add link")) button, div:has(> .title-v2:has-text("Tambah tautan")) button, [data-e2e*="add-link"] button'
        )
        .first();

      if (await addLinkBtn.isVisible().catch(() => false)) {
        await addLinkBtn.scrollIntoViewIfNeeded().catch(() => {});
        const isEnabled = await addLinkBtn.isEnabled().catch(() => false);
        if (isEnabled) {
          try {
            await safeTikTokClick(page, addLinkBtn);
            await page.waitForTimeout(1200);

            // Step 1: Dialog "Add link | Link type | Products | Cancel | Next" -> click Next
            onProgress?.(88, `Mencari produk di Keranjang Kuning (${job.productName})...`);
            const step1NextBtn = page
              .locator(
                '[role="dialog"]:has-text("Link type") button:has-text("Next"), .TUXModal:has-text("Link type") button:has-text("Next"), [role="dialog"]:has-text("Products") button:has-text("Next"), .TUXModal:has-text("Products") button:has-text("Next")'
              )
              .last();
            if (await step1NextBtn.isVisible().catch(() => false)) {
              await step1NextBtn.click({ force: true });
              await page.waitForTimeout(2000);
            }

            // Step 2: Showcase products table + search box
            const searchInput = page
              .locator(
                '[role="dialog"] input[placeholder*="Search products" i], .TUXModal input[placeholder*="Search products" i], [role="dialog"] input[placeholder*="Cari" i]'
              )
              .first();
            await searchInput.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});

            let selectedLabel: string | null = null;

            const trySelectShowcaseRow = async (
              expectedId?: string,
              matchTokens: string[] = []
            ): Promise<string | null> => {
              const rows = page.locator('[role="dialog"] tr.product-tb-row, .TUXModal tr.product-tb-row');
              const rowCount = await rows.count().catch(() => 0);

              if (rowCount > 0) {
                for (let i = 0; i < Math.min(rowCount, 12); i++) {
                  const row = rows.nth(i);
                  const rowText = ((await row.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
                  const rowLower = rowText.toLowerCase();

                  const idMatched = expectedId ? rowText.includes(expectedId) : false;
                  const tokenHits = matchTokens.filter((t) => rowLower.includes(t.toLowerCase())).length;
                  const minNeeded = matchTokens.length >= 2 ? 2 : 1;
                  const titleMatched = !expectedId && matchTokens.length > 0 && tokenHits >= minNeeded;

                  if (!idMatched && !titleMatched) continue;

                  const radio = row.locator('input.TUXRadioStandalone-input[type="radio"], input[type="radio"]').first();
                  if (await radio.isVisible().catch(() => false)) {
                    await radio.click({ force: true }).catch(() => {});
                    await page.waitForTimeout(450);
                    const checked = await radio.isChecked().catch(() => false);
                    if (checked) {
                      return expectedId ? `ID ${expectedId}` : rowText.slice(0, 48);
                    }
                  }
                }
              } else {
                // Fallback if row class differs slightly: only when searched by exact lockedId and exact ID text is visible
                const modal = page.locator('[role="dialog"], .TUXModal').last();
                const modalText = ((await modal.innerText().catch(() => '')) || '').trim();
                const radio = modal.locator('input.TUXRadioStandalone-input[type="radio"], input[type="radio"]').first();
                if (
                  expectedId &&
                  modalText.includes(expectedId) &&
                  (await radio.isVisible().catch(() => false))
                ) {
                  await radio.click({ force: true }).catch(() => {});
                  await page.waitForTimeout(450);
                  if (await radio.isChecked().catch(() => false)) {
                    return `ID ${expectedId}`;
                  }
                }
              }
              return null;
            };

            // Search Priority 1: EXACT locked tiktokProductId (guarantees zero product mismatch)
            if (lockedId && (await searchInput.isVisible().catch(() => false))) {
              await searchInput.click({ force: true }).catch(() => {});
              await searchInput.fill(lockedId).catch(() => {});
              await page.keyboard.press('Enter').catch(() => {});
              await page.waitForTimeout(2000);
              selectedLabel = await trySelectShowcaseRow(lockedId);
            }

            // Search Priority 2: Showcase/Product title token matching (only if ID wasn't locked or ID search yielded 0 rows)
            if (!selectedLabel) {
              for (const q of textQueryCandidates) {
                if (await searchInput.isVisible().catch(() => false)) {
                  await searchInput.click({ force: true }).catch(() => {});
                  await searchInput.fill(q).catch(() => {});
                  await page.keyboard.press('Enter').catch(() => {});
                  await page.waitForTimeout(1800);
                }
                const tokens = q
                  .replace(/[^\p{L}\p{N}\s]/gu, ' ')
                  .trim()
                  .split(/\s+/)
                  .filter((w) => w.length >= 3)
                  .slice(0, 4);
                selectedLabel = await trySelectShowcaseRow(lockedId || undefined, lockedId ? [] : tokens);
                if (selectedLabel) break;
              }
            }

            if (selectedLabel) {
              // Advance from Step 2 -> Step 3 ("Product name will appear on your video 30/30")
              const step2NextBtn = page
                .locator('[role="dialog"] button:has-text("Next"), .TUXModal button:has-text("Next")')
                .last();
              await step2NextBtn.click({ force: true });
              await page.waitForTimeout(1500);

              // Step 3: Wait cleanly for "Product name will appear on your video" modal & click final "Add"
              const finalAddBtn = page
                .locator(
                  '[role="dialog"]:has-text("appear on your video") button:has-text("Add"), .TUXModal:has-text("appear on your video") button:has-text("Add"), [role="dialog"]:has(button:has-text("Add")) button:has-text("Add"), .TUXModal:has(button:has-text("Add")) button:has-text("Add")'
                )
                .last();
              await finalAddBtn.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});

              const step3Dialog = page
                .locator('[role="dialog"]:has(button:has-text("Add")), .TUXModal:has(button:has-text("Add"))')
                .last();
              const titleInput = step3Dialog.locator('input[type="text"]').first();
              if (await titleInput.isVisible().catch(() => false)) {
                const curVal = ((await titleInput.inputValue().catch(() => '')) || '').trim();
                if (!curVal) {
                  await titleInput.fill((job.videoTitle || job.productName).slice(0, 30)).catch(() => {});
                  await page.waitForTimeout(300);
                }
              }

              if (await finalAddBtn.isVisible().catch(() => false)) {
                await finalAddBtn.click({ force: true });
                await page.waitForTimeout(1600);
                const stillOpen = await finalAddBtn.isVisible().catch(() => false);
                if (!stillOpen) {
                  yellowBasketStatus = 'attached';
                  yellowBasketDetail = `Keranjang kuning tertaut (${selectedLabel}).`;
                  onProgress?.(92, `Keranjang kuning tertaut (${selectedLabel})`);
                }
              }
            }

            if (yellowBasketStatus !== 'attached') {
              yellowBasketStatus = 'not_found';
              yellowBasketDetail = lockedId
                ? `Produk Etalase ID ${lockedId} ("${job.productName}") tidak ditemukan di daftar keranjang akun ini.`
                : `Produk "${rawQuery}" belum muncul di Etalase TikTok akun ini.`;
              await page.locator('[role="dialog"] button:has-text("Cancel"), .TUXModal button:has-text("Cancel")').last().click({ force: true }).catch(() => {});
              await page.keyboard.press('Escape').catch(() => {});
              await page.waitForTimeout(400);
              await page.locator('[role="dialog"] button:has-text("Cancel"), .TUXModal button:has-text("Cancel")').last().click({ force: true }).catch(() => {});
            }
          } catch {
            yellowBasketStatus = 'draft_pending';
            await page.keyboard.press('Escape').catch(() => {});
          }
        }
      }
    }

    // Strict safety guard: never upload/post a plain video without Keranjang Kuning when required, locked to Showcase, or in publish mode
    const mustHaveYellowBasket =
      publishMode === 'publish' ||
      Boolean(lockedId) ||
      Boolean(job.requireYellowBasket) ||
      config.requireYellowBasket !== false;
    if (yellowBasketStatus !== 'attached' && mustHaveYellowBasket) {
      const shot = path.join(path.dirname(mp4Path), `${job.id}-tiktok-no-basket.png`);
      await page.screenshot({ path: shot }).catch(() => {});
      throw new TiktokUploadError(
        'upload_failed',
        `${yellowBasketDetail} Upload dihentikan otomatis sebelum posting agar video tidak terbit tanpa keranjang kuning (screenshot: ${path.basename(shot)}).`
      );
    }

    onProgress?.(94, publishMode === 'draft' ? 'Menyimpan ke Draft TikTok...' : 'Memposting video + keranjang ke TikTok...');

    // Wait until upload finishes (Post or Save draft button enabled)
    if (publishMode === 'draft') {
      const draftBtn = page
        .locator(
          'button:has-text("Save draft"), button:has-text("Save as draft"), button:has-text("Simpan draf"), button:has-text("Draft")'
        )
        .first();
      const draftReady = await draftBtn.waitFor({ state: 'visible', timeout: 60000 }).then(
        () => true,
        () => false
      );
      if (!draftReady) {
        const shot = path.join(path.dirname(mp4Path), `${job.id}-tiktok-no-draft.png`);
        await page.screenshot({ path: shot }).catch(() => {});
        throw new TiktokUploadError(
          'upload_failed',
          `Tombol Save Draft tidak ditemukan di TikTok Studio (screenshot: ${path.basename(shot)}).`
        );
      }
      await dismissTikTokStudioOverlays(page);
      await safeTikTokClick(page, draftBtn);
      await page.waitForTimeout(3500);
      return {
        publishId: `tt-studio-draft-${Date.now().toString(36)}`,
        remoteStatus: yellowBasketStatus === 'attached' ? 'DRAFT_WITH_YELLOW_BASKET' : 'SAVED_TO_DRAFT',
        yellowBasketStatus,
        yellowBasketDetail,
        detail: `Video MP4 + judul/caption/5 hashtag diunggah ke Draft TikTok Studio (${account.handle}) · ${yellowBasketDetail}`,
      };
    }

    const postBtn = page
      .locator('button:has-text("Post"):not([disabled]), button:has-text("Posting"):not([disabled])')
      .last();
    const postReady = await postBtn.waitFor({ state: 'visible', timeout: 90000 }).then(
      () => true,
      () => false
    );

    if (!postReady) {
      const shot = path.join(path.dirname(mp4Path), `${job.id}-tiktok-post-timeout.png`);
      await page.screenshot({ path: shot }).catch(() => {});
      throw new TiktokUploadError(
        'upload_failed',
        `Tombol Post belum aktif setelah upload (screenshot: ${path.basename(shot)}).`
      );
    }

    await dismissTikTokStudioOverlays(page);
    await safeTikTokClick(page, postBtn);
    await page.waitForTimeout(1500);

    // Handle optional "Post now" / "Continue to post" confirmation modal
    const confirmBtn = page
      .locator('button:has-text("Post now"), button:has-text("Continue to post")')
      .first();
    if (await confirmBtn.isVisible().catch(() => false)) {
      await confirmBtn.click().catch(() => {});
    }

    await page.waitForTimeout(5000);
    const finalGate = await detectAuthOrCaptchaGate(page);
    if (finalGate.gated) {
      throw new TiktokUploadError('needs_human_auth', finalGate.detail || 'CAPTCHA muncul saat klik Post.');
    }

    return {
      publishId: `tt-studio-pub-${Date.now().toString(36)}`,
      remoteStatus: 'PUBLISHED_TIKTOK_STUDIO',
      yellowBasketStatus,
      yellowBasketDetail,
      detail: `Video MP4 + judul/caption/5 hashtag diposting via TikTok Studio Chrome (${account.handle}) · ${yellowBasketDetail}`,
    };
  });
}

export async function uploadRealToTikTok(params: {
  job: VideoJob;
  account: UploadAccount;
  config: OfficeConfig;
  onProgress?: UploadProgressCallback;
}): Promise<TiktokUploadResult> {
  if (params.config.tiktokUploadEngine === 'tiktok_open_api') {
    return uploadViaTikTokOpenApi(params);
  }
  if (params.config.tiktokUploadEngine === 'tiktok_studio_browser') {
    return uploadViaTikTokStudioBrowser(params);
  }
  throw new TiktokUploadError(
    'missing_config',
    `tiktokUploadEngine "${params.config.tiktokUploadEngine}" bukan engine upload TikTok nyata.`
  );
}
