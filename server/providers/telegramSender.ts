import fs from 'fs';
import path from 'path';
import type { Page } from 'playwright-core';
import type { TelegramAccount, TelegramGroupTarget, VideoJob } from '../../shared/types';
import { extractProductIdsFromUrl, formatIdr } from '../../shared/models';
import { withPersistentBrowser } from './browserSession';

export class TelegramDeliveryError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export interface TelegramSendResult {
  messageId: string;
  detailMessageId: string | null;
  chatId: string;
  topicId?: string;
  width: number;
  height: number;
  fileSizeBytes: number;
  sentAsDocument: boolean;
  detail: string;
}

/**
 * Parse video display dimensions (16.16 fixed point inside MP4 `tkhd` box)
 * so Telegram Bot API receives exact portrait width/height without cropping/squashing.
 */
export function parseMp4Dimensions(buf: Buffer): { width: number; height: number } {
  try {
    let offset = 0;
    while (offset + 90 < buf.length) {
      const idx = buf.indexOf('tkhd', offset, 'ascii');
      if (idx === -1) break;
      const versionOffset = idx + 4;
      if (versionOffset + 84 < buf.length) {
        const version = buf.readUInt8(versionOffset);
        const widthOffset = version === 1 ? idx + 88 : idx + 76;
        const heightOffset = widthOffset + 4;
        if (heightOffset + 4 <= buf.length) {
          const w = Math.round(buf.readUInt32BE(widthOffset) / 65536);
          const h = Math.round(buf.readUInt32BE(heightOffset) / 65536);
          if (w >= 240 && w <= 4320 && h >= 240 && h <= 4320) {
            return { width: w, height: h };
          }
        }
      }
      offset = idx + 4;
    }
  } catch {
    // fallback portrait 9:16
  }
  return { width: 1080, height: 1920 };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildSeparatedCopyMessages(job: VideoJob): {
  seqTag: string;
  videoMarkerText: string;
  copyCaptionText: string;
  copyProductIdText: string;
} {
  const tags = job.hashtags.slice(0, 5).join(' ');
  const copyCaptionText =
    [job.videoTitle?.trim(), job.caption?.trim(), tags]
      .filter(Boolean)
      .join('\n\n')
      .trim() || job.productName;

  const urlIds = extractProductIdsFromUrl(job.productUrl);
  const copyProductIdText =
    job.tiktokProductId?.trim() ||
    urlIds[0] ||
    job.productUrl?.trim() ||
    job.tiktokProductQuery?.trim() ||
    job.productName;

  const seqNum = job.batchIndex && job.batchIndex > 0 ? job.batchIndex : job.cycleNumber || 1;
  const seqTag =
    job.batchTotal && job.batchTotal > 1 ? `Video #${seqNum}/${job.batchTotal}` : `Video #${seqNum}`;
  const videoMarkerText = `[${seqTag}] ${job.productName}`.slice(0, 240);

  return { seqTag, videoMarkerText, copyCaptionText, copyProductIdText };
}

export function buildTelegramCopyPacketHtml(params: {
  job: VideoJob;
  accountHandle: string;
  width: number;
  height: number;
}): {
  videoCaption: string;
  copyCaptionText: string;
  copyProductIdText: string;
  detailHtml: string;
} {
  const { job } = params;
  const { seqTag, copyCaptionText, copyProductIdText } = buildSeparatedCopyMessages(job);
  return {
    videoCaption: `<b>[${escapeHtml(seqTag)}]</b> ${escapeHtml(job.productName)}`.slice(0, 300),
    copyCaptionText,
    copyProductIdText,
    detailHtml: `<pre>${escapeHtml(copyCaptionText)}</pre>\n\n<code>${escapeHtml(copyProductIdText)}</code>`.slice(0, 4050),
  };
}

export function buildTelegramCopyPacketPlainText(params: {
  job: VideoJob;
  accountHandle: string;
  width: number;
  height: number;
}): {
  mediaCaption: string;
  copyCaptionText: string;
  copyProductIdText: string;
  detailText: string;
} {
  const { videoMarkerText, copyCaptionText, copyProductIdText } = buildSeparatedCopyMessages(params.job);
  return {
    mediaCaption: videoMarkerText,
    copyCaptionText,
    copyProductIdText,
    detailText: `${copyCaptionText}\n\n${copyProductIdText}`.slice(0, 4050),
  };
}

export async function callTelegramApiJson<T>(
  botToken: string,
  method: string,
  payload: Record<string, unknown>
): Promise<T> {
  const resp = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    result?: T;
    description?: string;
    error_code?: number;
  };
  if (!resp.ok || !json.ok || !json.result) {
    throw new TelegramDeliveryError(
      `Telegram ${method} gagal (${json.error_code || resp.status}): ${json.description || 'Unknown error'}`
    );
  }
  return json.result;
}

async function sendBotTextMessageWithFallback(params: {
  token: string;
  chatId: string;
  topicId?: string;
  text: string;
  parseMode?: 'HTML';
  replyToMessageId?: number;
}): Promise<string | null> {
  const basePayload: Record<string, unknown> = {
    chat_id: params.chatId,
    text: params.text,
  };
  if (params.parseMode) {
    basePayload.parse_mode = params.parseMode;
  }
  if (params.topicId && /^\d+$/.test(params.topicId)) {
    basePayload.message_thread_id = Number(params.topicId);
  }
  if (params.replyToMessageId) {
    try {
      const res = await callTelegramApiJson<{ message_id?: number }>(params.token, 'sendMessage', {
        ...basePayload,
        reply_parameters: { message_id: params.replyToMessageId, allow_sending_without_reply: true },
      });
      return res.message_id ? String(res.message_id) : null;
    } catch {
      // Fallback without reply_parameters if topic/group permissions disallow reply syntax
    }
  }
  const res = await callTelegramApiJson<{ message_id?: number }>(params.token, 'sendMessage', basePayload).catch(
    () => null
  );
  return res?.message_id ? String(res.message_id) : null;
}

export async function sendVideoToTelegram(params: {
  botToken: string;
  chatId: string;
  topicId?: string;
  groupLabel?: string;
  accountHandle: string;
  mp4Path: string;
  job: VideoJob;
  asDocument?: boolean;
}): Promise<TelegramSendResult> {
  const token = params.botToken.trim();
  const chatId = params.chatId.trim();
  const topicId = params.topicId?.trim() || undefined;

  if (!token) {
    throw new TelegramDeliveryError('Telegram Bot Token belum diisi. Isi Bot Token dari @BotFather dulu.');
  }
  if (!chatId) {
    throw new TelegramDeliveryError(
      `Chat ID Grup Telegram untuk akun ${params.accountHandle} belum diatur.`
    );
  }
  if (!params.mp4Path || !fs.existsSync(params.mp4Path)) {
    throw new TelegramDeliveryError('File MP4 video hasil Google Flow tidak ditemukan di disk.');
  }

  const fileBuf = fs.readFileSync(params.mp4Path);
  const fileSizeBytes = fileBuf.length;
  if (fileSizeBytes < 10_000) {
    throw new TelegramDeliveryError(`File MP4 terlalu kecil/korup (${fileSizeBytes} bytes).`);
  }

  // Default to uncompressed Document MP4 so Telegram preserves original max resolution/bitrate.
  const useDocument = params.asDocument !== false || fileSizeBytes > 48 * 1024 * 1024;
  const { width, height } = parseMp4Dimensions(fileBuf);
  const { videoCaption, copyCaptionText, copyProductIdText } = buildTelegramCopyPacketHtml({
    job: params.job,
    accountHandle: params.accountHandle,
    width,
    height,
  });

  const safeSlug = params.job.productName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36);
  const seqPrefix = `v${String(params.job.batchIndex || params.job.cycleNumber || 1).padStart(2, '0')}`;
  const fileName = `${seqPrefix}-${safeSlug || 'kantor-ai'}-${width}x${height}-${params.job.id}.mp4`;

  const form = new FormData();
  form.append('chat_id', chatId);
  if (topicId && /^\d+$/.test(topicId)) {
    form.append('message_thread_id', topicId);
  }
  if (videoCaption) {
    form.append('parse_mode', 'HTML');
    form.append('caption', videoCaption);
  }

  const blob = new Blob([fileBuf], { type: 'video/mp4' });
  if (useDocument) {
    form.append('document', blob, fileName);
  } else {
    form.append('video', blob, fileName);
    form.append('width', String(width));
    form.append('height', String(height));
    form.append('duration', String(Math.max(1, Math.round(params.job.durationSec || 10))));
    form.append('supports_streaming', 'true');
  }

  const endpoint = useDocument ? 'sendDocument' : 'sendVideo';
  const uploadResp = await fetch(`https://api.telegram.org/bot${token}/${endpoint}`, {
    method: 'POST',
    body: form,
  });

  const uploadJson = (await uploadResp.json().catch(() => ({}))) as {
    ok?: boolean;
    result?: { message_id?: number; chat?: { id?: number | string; title?: string } };
    description?: string;
    error_code?: number;
  };

  if (!uploadResp.ok || !uploadJson.ok || !uploadJson.result?.message_id) {
    throw new TelegramDeliveryError(
      `Telegram ${endpoint} gagal (${uploadJson.error_code || uploadResp.status}): ${
        uploadJson.description || 'Periksa Bot Token & pastikan Bot sudah menjadi member/admin di grup tujuan.'
      }`
    );
  }

  const videoMessageId = uploadJson.result.message_id;

  // Message 2: Caption siap salin (terpisah)
  const captionMessageId = await sendBotTextMessageWithFallback({
    token,
    chatId,
    topicId,
    text: copyCaptionText.slice(0, 4050),
    replyToMessageId: videoMessageId,
  });

  // Message 3: ID Produk siap salin (terpisah; wrap numeric ID in <code> for instant 1-tap copy)
  const isNumericId = /^\d{6,}$/.test(copyProductIdText);
  const productMessageId = await sendBotTextMessageWithFallback({
    token,
    chatId,
    topicId,
    text: isNumericId ? `<code>${escapeHtml(copyProductIdText)}</code>` : copyProductIdText.slice(0, 4050),
    parseMode: isNumericId ? 'HTML' : undefined,
    replyToMessageId: videoMessageId,
  });

  const targetLabel = params.groupLabel?.trim() || uploadJson.result.chat?.title || chatId;
  const mb = (fileSizeBytes / (1024 * 1024)).toFixed(1);
  return {
    messageId: String(videoMessageId),
    detailMessageId: productMessageId || captionMessageId,
    chatId,
    topicId,
    width,
    height,
    fileSizeBytes,
    sentAsDocument: useDocument,
    detail: `3 pesan terpisah dikirim ke Telegram "${targetLabel}"${topicId ? ` (Topik #${topicId})` : ''} untuk ${
      params.accountHandle
    }: Video ${width}x${height} (${mb} MB${useDocument ? ', Dokumen Max Resolusi' : ''}) + Caption Siap Salin + ID Produk Siap Salin.`,
  };
}

export async function discoverTelegramGroups(botToken: string): Promise<{
  botUsername: string;
  groups: TelegramGroupTarget[];
}> {
  const token = botToken.trim();
  if (!token) {
    throw new TelegramDeliveryError('Isi Telegram Bot Token terlebih dahulu sebelum mendeteksi grup.');
  }

  const me = await callTelegramApiJson<{ username?: string; first_name?: string }>(token, 'getMe', {});
  const updates = await callTelegramApiJson<
    Array<{
      message?: {
        message_thread_id?: number;
        is_topic_message?: boolean;
        chat?: { id: number; title?: string; username?: string; type?: string };
      };
      channel_post?: {
        chat?: { id: number; title?: string; username?: string; type?: string };
      };
      my_chat_member?: {
        chat?: { id: number; title?: string; username?: string; type?: string };
      };
    }>
  >(token, 'getUpdates', { limit: 60, allowed_updates: ['message', 'channel_post', 'my_chat_member'] });

  const map = new Map<string, TelegramGroupTarget>();
  for (const upd of updates) {
    const msg = upd.message;
    const chat = msg?.chat || upd.channel_post?.chat || upd.my_chat_member?.chat;
    if (!chat || !chat.id) continue;
    const chatId = String(chat.id);
    const topicId =
      msg?.is_topic_message && msg.message_thread_id ? String(msg.message_thread_id) : undefined;
    const key = `${chatId}::${topicId || 'main'}`;
    const baseName = chat.title || (chat.username ? `@${chat.username}` : `Chat ${chatId}`);
    const label = topicId ? `${baseName} · Topik #${topicId}` : baseName;
    map.set(key, {
      id: `tg-${chatId.replace(/[^a-zA-Z0-9]/g, '')}${topicId ? `-t${topicId}` : ''}`,
      label,
      chatId,
      topicId,
      chatType: chat.type || 'group',
      createdAt: new Date().toISOString(),
    });
  }

  return {
    botUsername: me.username ? `@${me.username}` : me.first_name || 'TelegramBot',
    groups: Array.from(map.values()),
  };
}

export async function testTelegramDestination(params: {
  botToken: string;
  chatId: string;
  topicId?: string;
}): Promise<{ botUsername: string; messageId: string; chatTitle: string }> {
  const token = params.botToken.trim();
  const chatId = params.chatId.trim();
  const topicId = params.topicId?.trim() || undefined;
  if (!token) throw new TelegramDeliveryError('Telegram Bot Token wajib diisi.');
  if (!chatId) throw new TelegramDeliveryError('Chat ID Grup Telegram wajib diisi.');

  const me = await callTelegramApiJson<{ username?: string }>(token, 'getMe', {});
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text: '<b>KANTOR AI Terhubung!</b>\nVideo MP4 resolusi tinggi + Caption + Info Keranjang Kuning akan otomatis dikirim ke sini.',
    parse_mode: 'HTML',
  };
  if (topicId && /^\d+$/.test(topicId)) {
    payload.message_thread_id = Number(topicId);
  }
  const sent = await callTelegramApiJson<{ message_id?: number; chat?: { title?: string } }>(
    token,
    'sendMessage',
    payload
  );
  return {
    botUsername: me.username ? `@${me.username}` : 'Bot',
    messageId: String(sent.message_id || ''),
    chatTitle: sent.chat?.title || chatId,
  };
}

// =============================================================================
// TELEGRAM WEB CHROME AUTOMATION (PER-USER QR / OTP LOGIN WITHOUT @BOTFATHER)
// =============================================================================

function cleanTelegramLabelText(raw: string): string {
  return raw
    .replace(/[\uE000-\uF8FF]/g, ' ')
    .replace(/\b\d{1,2}:\d{2}\b\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function ensureTelegramWebReady(page: Page): Promise<void> {
  if (!page.url().includes('web.telegram.org')) {
    await page.goto('https://web.telegram.org/k/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  }
  const deadline = Date.now() + 22000;
  while (Date.now() < deadline) {
    const status = await page
      .evaluate(() => {
        const hasAuthScreen = Boolean(
          document.querySelector('canvas.qr-canvas, .qr-image, .auth-image, input[type="tel"], .input-field-phone')
        );
        const hasChatList = Boolean(
          document.querySelector('#column-left .chatlist-chat, .chatlist-top, .input-search-input, .LeftMainHeader')
        );
        return { hasChatList, hasAuthScreen };
      })
      .catch(() => ({ hasChatList: false, hasAuthScreen: false }));

    if (status.hasAuthScreen) {
      throw new TelegramDeliveryError(
        'Akun Telegram Chrome belum login (tampak layar QR/HP). Klik "Login Chrome Tele" lalu scan QR terlebih dahulu.'
      );
    }
    if (status.hasChatList) {
      await page.waitForTimeout(700);
      return;
    }
    await page.waitForTimeout(600);
  }
  throw new TelegramDeliveryError(
    'Telegram Web Chrome belum memuat daftar chat. Pastikan Anda sudah scan QR via tombol "Login Chrome Tele".'
  );
}

async function forceNavigateTelegramWebHash(page: Page, hashTarget: string, composerSel: string): Promise<boolean> {
  const cleanHash = hashTarget.replace(/^#/, '');
  // Fast path: if chat row with matching data-peer-id or href is already rendered in chatlist, click it with real pointer click
  if (/^-?\d{5,20}$/.test(cleanHash)) {
    const peerItem = page
      .locator(`#column-left .chatlist-chat[data-peer-id="${cleanHash}"], #column-left a[href="#${cleanHash}"]`)
      .first();
    if ((await peerItem.count()) > 0 && (await peerItem.isVisible().catch(() => false))) {
      await peerItem.click({ timeout: 6000 });
      const opened = await page
        .locator(composerSel)
        .first()
        .waitFor({ state: 'visible', timeout: 4500 })
        .then(() => true)
        .catch(() => false);
      if (opened) return true;
    }
  }

  // Telegram Web K ignores same-document hash changes via page.goto('/k/#id') when already on /k/;
  // bouncing via about:blank forces a fresh boot that always resolves initial hash peers.
  await page.goto('about:blank');
  await page.goto(`https://web.telegram.org/k/#${cleanHash}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const loaded = await page
    .locator(composerSel)
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  if (loaded) return true;
  await page.waitForTimeout(1200);
  return page.locator(composerSel).first().isVisible().catch(() => false);
}

export async function openTelegramWebChat(page: Page, rawTarget?: string, numericChatId?: string): Promise<string> {
  const cleanNumericId = (numericChatId || '').trim();
  const targetClean = cleanTelegramLabelText(rawTarget || '') || cleanNumericId || 'Saved Messages';
  const needle = targetClean.replace(/^@/, '').toLowerCase();
  const isSavedAlias =
    needle === 'saved' ||
    needle === 'saved messages' ||
    needle === 'pesan tersimpan' ||
    needle === 'saved messages (pesan tersimpan)' ||
    needle === 'me';

  const composerSel =
    '.input-message-input[contenteditable="true"], [contenteditable="true"].input-message-input, #editable-message-text[contenteditable="true"]';

  let composerVisible = false;

  // 1. Saved Messages: click if listed or hard-navigate to own user ID hash (#<myUserId>)
  if (isSavedAlias) {
    const ownId = await page
      .evaluate(() => {
        try {
          const ua = JSON.parse(window.localStorage.getItem('user_auth') || '{}') as { id?: number | string };
          return ua?.id ? String(ua.id) : null;
        } catch {
          return null;
        }
      })
      .catch(() => null);
    if (ownId) {
      composerVisible = await forceNavigateTelegramWebHash(page, ownId, composerSel);
    }
  } else if (/^-?\d{5,20}$/.test(cleanNumericId) || /^-?\d{5,20}$/.test(targetClean)) {
    // 2. Numeric peerId (e.g., -5341962026 or 8100990459): pointer click on peer row or hard-navigate via hash
    const peerHash = /^-?\d{5,20}$/.test(cleanNumericId) ? cleanNumericId : targetClean;
    composerVisible = await forceNavigateTelegramWebHash(page, peerHash, composerSel);
  } else if (targetClean.startsWith('@')) {
    composerVisible = await forceNavigateTelegramWebHash(page, targetClean, composerSel);
  }

  if (!composerVisible) {
    composerVisible = await page
      .evaluate(
        ({ sel, targetNeedle, peerIdNum, saved }) => {
          const comp = document.querySelector(sel) as HTMLElement | null;
          if (!comp || comp.offsetParent === null) return false;
          const activeTitle = (
            document.querySelector('.chat-info .peer-title-inner, .chat-info .peer-title, .top .peer-title')
              ?.textContent || ''
          )
            .replace(/[\uE000-\uF8FF]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
          if (saved) return activeTitle.includes('saved') || activeTitle.includes('pesan tersimpan');
          if (/^-?\d{5,20}$/.test(peerIdNum) && window.location.hash.includes(peerIdNum)) return true;
          return targetNeedle.length >= 2 && activeTitle.includes(targetNeedle);
        },
        { sel: composerSel, targetNeedle: needle, peerIdNum: cleanNumericId, saved: isSavedAlias }
      )
      .catch(() => false);
  }

  if (!composerVisible) {
    // Make sure #column-left chatlist is actually rendered before matching rows or searching
    const hasLeftRows = await page
      .locator('#column-left .chatlist-chat')
      .first()
      .isVisible()
      .catch(() => false);
    if (!hasLeftRows) {
      await page.goto('https://web.telegram.org/k/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      await ensureTelegramWebReady(page);
    }
    // 3. Match left chatlist items by title and click with real Playwright click (mousedown+mouseup+click)
    const matchedIdx = await page
      .evaluate((searchNeedle) => {
        const items = Array.from(document.querySelectorAll('#column-left .chatlist-chat, .chatlist-chat'));
        for (let i = 0; i < items.length; i += 1) {
          const el = items[i];
          const rawTitle = (
            el.querySelector('.peer-title-inner, .peer-title, .dialog-title, .user-title')?.textContent ||
            ''
          )
            .replace(/[\uE000-\uF8FF]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
          if (searchNeedle.length >= 2 && rawTitle.includes(searchNeedle)) {
            return i;
          }
        }
        return -1;
      }, needle)
      .catch(() => -1);

    if (matchedIdx >= 0) {
      await page.locator('#column-left .chatlist-chat, .chatlist-chat').nth(matchedIdx).click({ timeout: 6000 });
      await page.waitForTimeout(1200);
    } else {
      // 4. Fallback to Telegram Web search box + real Playwright click
      const searchEl = page.locator('#column-left input.input-search-input, .input-search input').first();
      if ((await searchEl.count()) > 0) {
        await searchEl.click({ timeout: 5000 });
        await searchEl.fill(targetClean);
        await page.waitForTimeout(1800);
        const searchIdx = await page
          .evaluate((searchNeedle) => {
            const items = Array.from(
              document.querySelectorAll('.search-super .chatlist-chat, #search-container .chatlist-chat, .chatlist-chat')
            );
            for (let i = 0; i < items.length; i += 1) {
              const title = (
                items[i].querySelector('.peer-title-inner, .peer-title, .dialog-title, .user-title')?.textContent || ''
              )
                .replace(/[\uE000-\uF8FF]/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
                .toLowerCase();
              if (searchNeedle.length >= 2 && title.includes(searchNeedle)) {
                return i;
              }
            }
            return -1;
          }, needle)
          .catch(() => -1);

        if (searchIdx >= 0) {
          await page
            .locator('.search-super .chatlist-chat, #search-container .chatlist-chat, .chatlist-chat')
            .nth(searchIdx)
            .click({ timeout: 6000 });
          await page.waitForTimeout(1200);
        } else {
          throw new TelegramDeliveryError(
            `Grup/Chat Telegram "${targetClean}" tidak ditemukan di akun Telegram Chrome ini. Klik "Deteksi Grup" lalu pilih grup yang ada.`
          );
        }
      }
    }
  }

  // Wait for message composer (check whether group is read-only/channel without send permission)
  const composerReady = await page
    .waitForSelector(composerSel, { timeout: 12000 })
    .then(() => true)
    .catch(() => false);

  const chatTitle = await page
    .evaluate(() => {
      const h = document.querySelector('.chat-info .peer-title-inner, .chat-info .peer-title, .top .peer-title');
      return h?.textContent?.replace(/[\uE000-\uF8FF]/g, ' ').replace(/\s+/g, ' ').trim() || '';
    })
    .catch(() => '');

  if (!composerReady) {
    throw new TelegramDeliveryError(
      `Chat/Grup Telegram "${chatTitle || targetClean}" tidak memiliki kolom kirim pesan (kemungkinan channel/grup hanya-baca atau gagal dibuka). Pilih grup lain atau Saved Messages.`
    );
  }

  await page.waitForTimeout(450);
  return chatTitle || targetClean;
}

async function sendWebComposerMultilineText(page: Page, text: string): Promise<void> {
  const composer = page
    .locator('.input-message-input[contenteditable="true"], [contenteditable="true"].input-message-input')
    .last();
  await composer.waitFor({ state: 'visible', timeout: 10000 });
  await composer.click();
  await page.waitForTimeout(200);

  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]) {
      await page.keyboard.insertText(lines[i]);
    }
    if (i < lines.length - 1) {
      await page.keyboard.press('Shift+Enter');
    }
  }
  await page.waitForTimeout(250);

  const sendBtn = page.locator('button.btn-send, .btn-send.tgico-send, button[aria-label*="Send"]').last();
  if ((await sendBtn.count()) > 0 && (await sendBtn.isVisible().catch(() => false))) {
    await sendBtn.click();
  } else {
    await page.keyboard.press('Enter');
  }
  await page.waitForTimeout(900);
}

export async function discoverTelegramWebChats(
  profileId: string,
  telegramAccountId?: string
): Promise<{ accountName: string; groups: TelegramGroupTarget[] }> {
  return withPersistentBrowser(profileId, async (_ctx, page) => {
    await ensureTelegramWebReady(page);
    await page.waitForTimeout(1200);

    const extracted = await page.evaluate(() => {
      const seen = new Set<string>();
      const out: Array<{ peerId: string; title: string; chatType: string }> = [];
      const items = Array.from(document.querySelectorAll('#column-left .chatlist-chat, .chatlist-chat')).slice(0, 30);
      for (const el of items) {
        const peerId = (el.getAttribute('data-peer-id') || '').trim();
        const titleEl = el.querySelector('.peer-title-inner, .peer-title, .user-title');
        let rawTitle = (titleEl?.textContent || '').replace(/[\uE000-\uF8FF]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!rawTitle) {
          const dlg = el.querySelector('.dialog-title');
          rawTitle = (dlg?.textContent || '')
            .replace(/[\uE000-\uF8FF]/g, ' ')
            .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
            .replace(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/gi, ' ')
            .replace(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}(?:,\s*\d{4})?\b/gi, ' ')
            .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        }
        if (!rawTitle || seen.has(peerId || rawTitle)) continue;
        seen.add(peerId || rawTitle);
        const isNegative = peerId.startsWith('-');
        out.push({
          peerId: peerId || rawTitle,
          title: rawTitle,
          chatType: isNegative ? 'group' : 'chat',
        });
      }
      return out;
    });

    const groups: TelegramGroupTarget[] = [
      {
        id: `tgw-${(telegramAccountId || profileId).replace(/[^a-zA-Z0-9]/g, '')}-saved`,
        label: 'Saved Messages (Pesan Tersimpan)',
        chatId: 'Saved Messages',
        targetQuery: 'Saved Messages',
        telegramAccountId,
        chatType: 'saved_messages',
        createdAt: new Date().toISOString(),
      },
      ...extracted.map((item) => ({
        id: `tgw-${(telegramAccountId || profileId).replace(/[^a-zA-Z0-9]/g, '')}-${item.peerId
          .replace(/[^a-zA-Z0-9]/g, '')
          .slice(0, 24)}`,
        label: item.title,
        chatId: item.peerId,
        targetQuery: item.title,
        telegramAccountId,
        chatType: item.chatType,
        createdAt: new Date().toISOString(),
      })),
    ];

    const dedup = new Map<string, TelegramGroupTarget>();
    for (const g of groups) {
      dedup.set(g.label.toLowerCase(), g);
    }

    return {
      accountName: `Chrome (${profileId})`,
      groups: Array.from(dedup.values()),
    };
  });
}

export async function testTelegramWebDestination(params: {
  profileId: string;
  targetQuery?: string;
  chatId?: string;
}): Promise<{ botUsername: string; messageId: string; chatTitle: string }> {
  return withPersistentBrowser(params.profileId, async (_ctx, page) => {
    await ensureTelegramWebReady(page);
    const chatTitle = await openTelegramWebChat(
      page,
      params.targetQuery || params.chatId || 'Saved Messages',
      params.chatId
    );
    await sendWebComposerMultilineText(
      page,
      'KANTOR AI Terhubung!\nVideo MP4 resolusi tertinggi + Caption + Info Keranjang Kuning akan otomatis dikirim ke chat ini lewat akun Telegram Anda.'
    );
    return {
      botUsername: `Chrome (${params.profileId})`,
      messageId: `tg-web-${Date.now().toString(36)}`,
      chatTitle,
    };
  });
}

export async function sendVideoViaTelegramWeb(params: {
  profileId: string;
  chatId?: string;
  targetQuery?: string;
  groupLabel?: string;
  accountHandle: string;
  mp4Path: string;
  job: VideoJob;
  asDocument?: boolean;
}): Promise<TelegramSendResult> {
  if (!params.mp4Path || !fs.existsSync(params.mp4Path)) {
    throw new TelegramDeliveryError('File MP4 video hasil Google Flow tidak ditemukan di disk.');
  }
  const fileBuf = fs.readFileSync(params.mp4Path);
  const fileSizeBytes = fileBuf.length;
  if (fileSizeBytes < 10_000) {
    throw new TelegramDeliveryError(`File MP4 terlalu kecil/korup (${fileSizeBytes} bytes).`);
  }

  // Default to Document MP4 so Telegram Web preserves original max resolution without compression.
  const useDocument = params.asDocument !== false || fileSizeBytes > 48 * 1024 * 1024;
  const { width, height } = parseMp4Dimensions(fileBuf);
  const { mediaCaption, copyCaptionText, copyProductIdText } = buildTelegramCopyPacketPlainText({
    job: params.job,
    accountHandle: params.accountHandle,
    width,
    height,
  });

  return withPersistentBrowser(params.profileId, async (_ctx, page) => {
    await ensureTelegramWebReady(page);
    const openedChatTitle = await openTelegramWebChat(
      page,
      params.targetQuery || params.groupLabel || params.chatId || 'Saved Messages',
      params.chatId
    );

    const attachBtn = page
      .locator('attach-menu-button.attach-file, .attach-file, button.btn-attach, button[aria-label*="Attach"]')
      .first();
    await attachBtn.waitFor({ state: 'visible', timeout: 10000 });
    await attachBtn.click();
    await page.waitForTimeout(550);

    const fileOption = useDocument
      ? page.locator('.btn-menu-item:has-text("Document"), .btn-menu-item:has-text("File"), .btn-menu-item:has-text("Berkas")').first()
      : page
          .locator(
            '.btn-menu-item:has-text("Photo or Video"), .btn-menu-item:has-text("Photos"), .btn-menu-item:has-text("Foto")'
          )
          .first();

    let uploadedViaChooser = false;
    if ((await fileOption.count()) > 0 && (await fileOption.isVisible().catch(() => false))) {
      try {
        const [chooser] = await Promise.all([
          page.waitForEvent('filechooser', { timeout: 6000 }),
          fileOption.click(),
        ]);
        await chooser.setFiles(params.mp4Path);
        uploadedViaChooser = true;
      } catch {
        uploadedViaChooser = false;
      }
    }

    if (!uploadedViaChooser) {
      const fileInputs = page.locator('input[type="file"]');
      const inputCount = await fileInputs.count();
      if (inputCount === 0) {
        throw new TelegramDeliveryError('Tombol lampirkan file di Telegram Web Chrome tidak merespons.');
      }
      await fileInputs.last().setInputFiles(params.mp4Path);
    }

    // Wait for send-media popup modal (supports Web K .popup-send-photo & document modal .popup)
    const popup = page.locator('.popup-send-photo, .popup:has(.btn-primary, .btn-send)').first();
    await popup.waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(550);

    if (mediaCaption.trim()) {
      const captionInput = popup.locator('[contenteditable="true"], .input-field-input, .input-message-input').first();
      if ((await captionInput.count()) > 0 && (await captionInput.isVisible().catch(() => false))) {
        await captionInput.click();
        const capLines = mediaCaption.split('\n');
        for (let i = 0; i < capLines.length; i += 1) {
          if (capLines[i]) await page.keyboard.insertText(capLines[i]);
          if (i < capLines.length - 1) await page.keyboard.press('Shift+Enter');
        }
      }
    }

    const modalSendBtn = popup
      .locator(
        'button.simple-message-input-confirm, button.btn-primary, .btn-send, button:has-text("Send"), button:has-text("SEND"), button:has-text("Kirim")'
      )
      .first();
    await modalSendBtn.click();
    await popup.waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});

    // Wait until Telegram Web finishes transferring large MP4 before sending text packet
    const uploadWaitStart = Date.now();
    while (Date.now() - uploadWaitStart < 60000) {
      const stillUploading = await page
        .evaluate(() => Boolean(document.querySelector('.message.is-sending, .progress-circle, .media-container .preloader-container')))
        .catch(() => false);
      if (!stillUploading) break;
      await page.waitForTimeout(1000);
    }
    await page.waitForTimeout(800);

    // Message 2: Caption siap salin (terpisah, bersih langsung salin)
    await sendWebComposerMultilineText(page, copyCaptionText);
    await page.waitForTimeout(800);

    // Message 3: ID Produk siap salin (terpisah, bersih langsung salin)
    await sendWebComposerMultilineText(page, copyProductIdText);
    await page.waitForTimeout(1000);

    const mb = (fileSizeBytes / (1024 * 1024)).toFixed(1);
    const label = cleanTelegramLabelText(params.groupLabel || '') || openedChatTitle;
    return {
      messageId: `tg-web-${Date.now().toString(36)}`,
      detailMessageId: null,
      chatId: params.chatId || params.targetQuery || openedChatTitle,
      width,
      height,
      fileSizeBytes,
      sentAsDocument: useDocument,
      detail: `3 pesan terpisah dikirim via Chrome Telegram (${params.profileId}) ke "${label}" untuk ${
        params.accountHandle
      }: Video ${width}x${height} (${mb} MB${useDocument ? ', Dokumen Max Resolusi' : ''}) + Caption Siap Salin + ID Produk Siap Salin.`,
    };
  });
}

export async function deliverVideoToTelegramAccount(params: {
  account?: TelegramAccount;
  fallbackBotToken?: string;
  chatId?: string;
  targetQuery?: string;
  topicId?: string;
  groupLabel?: string;
  accountHandle: string;
  mp4Path: string;
  job: VideoJob;
  asDocument?: boolean;
}): Promise<TelegramSendResult> {
  const { account } = params;
  const authMode = account?.authMode || (params.fallbackBotToken?.trim() ? 'bot_token' : 'telegram_web');
  const sendAsDoc = params.asDocument ?? account?.sendAsDocument ?? true;

  if (authMode === 'telegram_web') {
    const profileId = account?.profileDir || account?.id || 'tg-acc-1';
    const target =
      cleanTelegramLabelText(params.targetQuery || '') ||
      cleanTelegramLabelText(params.groupLabel || '') ||
      params.chatId?.trim() ||
      account?.defaultTarget?.trim() ||
      'Saved Messages';
    return sendVideoViaTelegramWeb({
      profileId,
      chatId: params.chatId?.trim(),
      targetQuery: target,
      groupLabel: params.groupLabel || target,
      accountHandle: params.accountHandle,
      mp4Path: params.mp4Path,
      job: params.job,
      asDocument: sendAsDoc,
    });
  }

  const token = (account?.botToken || params.fallbackBotToken || '').trim();
  const chatId = (params.chatId || account?.defaultTarget || '').trim();
  const topicId = (params.topicId || account?.defaultTopicId || '').trim() || undefined;
  return sendVideoToTelegram({
    botToken: token,
    chatId,
    topicId,
    groupLabel: params.groupLabel,
    accountHandle: params.accountHandle,
    mp4Path: params.mp4Path,
    job: params.job,
    asDocument: sendAsDoc,
  });
}
