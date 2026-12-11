import fs from 'fs';
import path from 'path';
import { execFile, execFileSync, spawn } from 'child_process';
import { chromium, type BrowserContext, type Page } from 'playwright-core';

const PROFILES_ROOT = path.resolve(process.cwd(), 'data', 'browser-profiles');
const activeLocks = new Map<string, Promise<unknown>>();
const loginLaunchLocks = new Map<string, Promise<unknown>>();
const openContexts = new Map<string, BrowserContext>();
const nativeLoginWatchers = new Map<string, NodeJS.Timeout>();
let cachedDesktopContext: { desktopName: string; isIsolatedDesktop: boolean } | null = null;

/**
 * Detect the active Win32 desktop name for this server process (e.g. "Default"
 * for interactive user sessions vs "exebox-..." inside isolated sandboxes).
 */
export function getWindowsDesktopContext(): { desktopName: string; isIsolatedDesktop: boolean } {
  if (cachedDesktopContext) return cachedDesktopContext;
  if (process.platform !== 'win32') {
    cachedDesktopContext = { desktopName: 'Default', isIsolatedDesktop: false };
    return cachedDesktopContext;
  }
  try {
    const ps = `
      $code = 'using System; using System.Runtime.InteropServices; using System.Text; public class KantorDesk { [DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint dwThreadId); [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId(); [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern bool GetUserObjectInformation(IntPtr hObj, int nIndex, StringBuilder pvInfo, uint nLength, out uint lpnLengthNeeded); public static string Name() { uint n; var sb = new StringBuilder(256); GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()), 2, sb, 256, out n); return sb.ToString(); } }';
      Add-Type -TypeDefinition $code -ErrorAction SilentlyContinue | Out-Null;
      [KantorDesk]::Name()
    `.replace(/\s+/g, ' ');
    const out = execFileSync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], {
      encoding: 'utf-8',
      windowsHide: true,
      timeout: 5000,
    }).trim();
    const desktopName = out || 'Default';
    cachedDesktopContext = {
      desktopName,
      isIsolatedDesktop: desktopName.toLowerCase() !== 'default',
    };
  } catch {
    cachedDesktopContext = { desktopName: 'Default', isIsolatedDesktop: false };
  }
  return cachedDesktopContext;
}

function resetCrashRecoveryFlag(profileDir: string): void {
  const prefPath = path.join(profileDir, 'Default', 'Preferences');
  if (!fs.existsSync(prefPath)) return;
  try {
    const raw = fs.readFileSync(prefPath, 'utf-8');
    const parsed = JSON.parse(raw) as { profile?: { exit_type?: string; exited_cleanly?: boolean } };
    if (
      parsed.profile &&
      (parsed.profile.exit_type === 'Crashed' || parsed.profile.exited_cleanly === false)
    ) {
      parsed.profile.exit_type = 'Normal';
      parsed.profile.exited_cleanly = true;
      fs.writeFileSync(prefPath, JSON.stringify(parsed), 'utf-8');
    }
  } catch {
    // Non-fatal preference cleanup
  }
}

export interface HumanGateCheck {
  gated: boolean;
  reason?: 'needs_login' | 'captcha_detected';
  detail?: string;
}

export interface ProfileSessionStatus {
  exists: boolean;
  flowLoggedIn: boolean;
  tiktokLoggedIn: boolean;
  tiktokHandle?: string | null;
  telegramLoggedIn?: boolean;
  telegramName?: string | null;
  isOpen: boolean;
  isLocked: boolean;
  checkedAt: string | null;
}

/**
 * Locate installed Google Chrome or Microsoft Edge binary on Windows/macOS/Linux
 * so Playwright drives the user's real browser cleanly.
 */
export function findBrowserExecutable(): { executablePath?: string; channel?: 'chrome' | 'msedge'; name: string } {
  const candidates: Array<{ path: string; name: string }> = [
    { path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', name: 'Google Chrome' },
    { path: 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', name: 'Google Chrome (x86)' },
    { path: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', name: 'Microsoft Edge' },
    { path: 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', name: 'Microsoft Edge' },
  ];

  for (const c of candidates) {
    if (fs.existsSync(c.path)) {
      return { executablePath: c.path, name: c.name };
    }
  }
  return { channel: 'chrome', name: 'System Chrome Channel' };
}

export function getProfilePath(profileId: string): string {
  const safeId = profileId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(PROFILES_ROOT, safeId);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function hasProfileChromeProcess(profileDir: string): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const escaped = profileDir.replace(/'/g, "''");
    const ps = `@(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${escaped}*' }).Count`;
    const out = execFileSync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], {
      encoding: 'utf-8',
      timeout: 5000,
      windowsHide: true,
    }).trim();
    return Number(out) > 0;
  } catch {
    return false;
  }
}

export function hasProfileCookiesFile(profileId: string): boolean {
  const cookiesPath = path.join(getProfilePath(profileId), 'Default', 'Network', 'Cookies');
  try {
    return fs.existsSync(cookiesPath) && fs.statSync(cookiesPath).size >= 10_000;
  } catch {
    return false;
  }
}

function getStatusFilePath(profileId: string): string {
  return path.join(getProfilePath(profileId), 'session-status.json');
}

function isProfileDirLocked(profileId: string): boolean {
  const safeId = profileId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const lockFile = path.join(PROFILES_ROOT, safeId, 'lockfile');
  if (!fs.existsSync(lockFile)) return false;

  // On Windows, native Chrome holds an exclusive OS file lock while open; if orphaned after clean exit, unlink it.
  if (process.platform === 'win32') {
    try {
      const fd = fs.openSync(lockFile, 'r+');
      fs.closeSync(fd);
      fs.rmSync(lockFile, { force: true });
      return false;
    } catch {
      return true;
    }
  }
  return true;
}

export function getBrowserProfileStatus(profileId: string): ProfileSessionStatus {
  const safeId = profileId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(PROFILES_ROOT, safeId);
  const exists = fs.existsSync(dir);
  const statusFile = path.join(dir, 'session-status.json');
  let flowLoggedIn = false;
  let tiktokLoggedIn = false;
  let tiktokHandle: string | null = null;
  let telegramLoggedIn = false;
  let telegramName: string | null = null;
  let checkedAt: string | null = null;

  if (fs.existsSync(statusFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(statusFile, 'utf-8')) as Partial<ProfileSessionStatus>;
      flowLoggedIn = Boolean(parsed.flowLoggedIn);
      tiktokLoggedIn = Boolean(parsed.tiktokLoggedIn);
      tiktokHandle = typeof parsed.tiktokHandle === 'string' ? parsed.tiktokHandle : null;
      telegramLoggedIn = Boolean(parsed.telegramLoggedIn);
      telegramName = typeof parsed.telegramName === 'string' ? parsed.telegramName : null;
      checkedAt = parsed.checkedAt ?? null;
    } catch {
      // ignore corrupted status file
    }
  }

  return {
    exists,
    flowLoggedIn,
    tiktokLoggedIn,
    tiktokHandle,
    telegramLoggedIn,
    telegramName,
    isOpen: openContexts.has(profileId) || nativeLoginWatchers.has(profileId),
    isLocked: isProfileDirLocked(profileId),
    checkedAt,
  };
}

export function hasSavedBrowserProfile(profileId: string): boolean {
  const st = getBrowserProfileStatus(profileId);
  return st.flowLoggedIn || st.tiktokLoggedIn || Boolean(st.telegramLoggedIn);
}

export function resolveTelegramProfileId(account: { id: string; profileDir?: string }): string {
  return account.profileDir || account.id;
}

export function resolveFlowProfileId(
  account: { id: string; profileDir?: string },
  _config?: { sharedBrowserProfile?: boolean }
): string {
  // Primary flow-01 shares the main studio profile; any added Flow account gets its own isolated Chrome login profile
  if (account.id !== 'flow-01') {
    return account.profileDir || account.id;
  }
  return 'flow-01';
}

export function resolveTiktokProfileId(
  account: { id: string; profileDir?: string },
  config?: { sharedBrowserProfile?: boolean }
): string {
  const ownId = account.profileDir || account.id;
  if (getBrowserProfileStatus(ownId).tiktokLoggedIn || account.id !== 'tt-acc-1') {
    return ownId;
  }
  if (config?.sharedBrowserProfile !== false && getBrowserProfileStatus('flow-01').tiktokLoggedIn) {
    return 'flow-01';
  }
  return ownId;
}

/**
 * Logout Google Flow and/or TikTok inside a persistent Chrome profile by clearing
 * only that platform's auth cookies and origin storage (keeping the other platform intact).
 */
export async function logoutBrowserProfile(params: {
  kind: 'flow' | 'tiktok' | 'telegram' | 'both';
  profileId: string;
}): Promise<ProfileSessionStatus> {
  const { kind, profileId } = params;

  await closeProfileBrowser(profileId);
  for (let i = 0; i < 12 && isProfileDirLocked(profileId); i++) {
    await new Promise((r) => setTimeout(r, 200));
  }

  const profileDir = getProfilePath(profileId);
  const browserInfo = findBrowserExecutable();
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    executablePath: browserInfo.executablePath,
    channel: browserInfo.executablePath ? undefined : browserInfo.channel,
  });

  try {
    const page = context.pages()[0] ?? (await context.newPage());
    const cdp = await context.newCDPSession(page).catch(() => null);

    if (kind === 'both') {
      await context.clearCookies();
    } else if (kind === 'flow') {
      await context.clearCookies({ domain: /google\.com|labs\.google|flow\.google|googleusercontent\.com/i });
    } else if (kind === 'tiktok') {
      await context.clearCookies({ domain: /tiktok\.com|tiktokv\.com|bytedance\.com/i });
    } else if (kind === 'telegram') {
      await context.clearCookies({ domain: /telegram\.org|telegram\.me|t\.me/i });
    }

    if (cdp) {
      const originsToClear: string[] = [];
      if (kind === 'flow' || kind === 'both') {
        originsToClear.push('https://flow.google.com', 'https://labs.google', 'https://accounts.google.com');
      }
      if (kind === 'tiktok' || kind === 'both') {
        originsToClear.push('https://www.tiktok.com', 'https://tiktok.com');
      }
      if (kind === 'telegram' || kind === 'both') {
        originsToClear.push('https://web.telegram.org', 'https://telegram.org');
      }
      for (const origin of originsToClear) {
        await cdp
          .send('Storage.clearDataForOrigin', {
            origin,
            storageTypes: 'local_storage,indexeddb,cache_storage,service_workers,cookies',
          })
          .catch(() => {});
      }
    }

    return await inspectContextAuthCookies(profileId, context, { allowEmptyReset: true });
  } finally {
    await context.close().catch(() => {});
  }
}

export async function inspectContextAuthCookies(
  profileId: string,
  context: BrowserContext,
  opts?: { allowEmptyReset?: boolean }
): Promise<ProfileSessionStatus> {
  const cookies = await context
    .cookies([
      'https://flow.google.com',
      'https://labs.google',
      'https://accounts.google.com',
      'https://www.google.com',
      'https://google.com',
      'https://www.tiktok.com',
      'https://tiktok.com',
      'https://web.telegram.org',
    ])
    .catch(() => []);

  const flowLoggedIn = cookies.some(
    (c) =>
      (c.domain.includes('google.com') ||
        c.domain.includes('flow.google') ||
        c.domain.includes('labs.google')) &&
      [
        'SID',
        '__Secure-1PSID',
        '__Secure-3PSID',
        '__Secure-1PSIDTS',
        '__Secure-3PSIDTS',
        'SAPISID',
        'APISID',
        'OSID',
        '__Secure-next-auth.session-token',
        'next-auth.session-token',
      ].includes(c.name) &&
      Boolean(c.value)
  );

  const tiktokLoggedIn = cookies.some(
    (c) =>
      c.domain.includes('tiktok.com') &&
      ['sessionid', 'sid_tt', 'sessionid_ss', 'uid_tt', 'uid_tt_ss'].includes(c.name) &&
      Boolean(c.value)
  );

  let telegramLoggedIn = cookies.some(
    (c) => c.domain.includes('telegram.org') && ['stel_ssid', 'stel_token'].includes(c.name) && Boolean(c.value)
  );

  if (!telegramLoggedIn) {
    try {
      const storage = await context.storageState().catch(() => null);
      if (storage?.origins) {
        telegramLoggedIn = storage.origins.some(
          (o) =>
            o.origin.includes('web.telegram.org') &&
            o.localStorage.some((kv) => {
              if (!kv.value || kv.value === 'null' || kv.value === '{}') return false;
              if (kv.name === 'user_auth') return true;
              if (kv.name === 'account1') return kv.value.includes('userId');
              return false;
            })
        );
      }
    } catch {
      // ignore storage inspection failure
    }
  }

  if (!telegramLoggedIn) {
    const tgPage = context.pages().find((p) => p.url().includes('web.telegram.org'));
    if (tgPage) {
      telegramLoggedIn = await tgPage
        .evaluate(() => {
          const onAuthScreen = Boolean(
            document.querySelector('canvas.qr-canvas, .auth-image, input[type="tel"], .input-field-phone')
          );
          if (onAuthScreen) return false;
          const ua = window.localStorage.getItem('user_auth');
          if (ua && ua !== 'null' && ua !== '{}') return true;
          return Boolean(document.querySelector('#column-left .chatlist-chat'));
        })
        .catch(() => false);
    }
  }

  const prevDisk = getBrowserProfileStatus(profileId);
  // Guard against transient empty cookie reads while Windows Chrome is finishing SQLite flush
  if (
    !opts?.allowEmptyReset &&
    cookies.length === 0 &&
    !telegramLoggedIn &&
    (prevDisk.flowLoggedIn || prevDisk.tiktokLoggedIn || prevDisk.telegramLoggedIn)
  ) {
    return {
      ...prevDisk,
      isOpen: openContexts.has(profileId),
      isLocked: isProfileDirLocked(profileId),
      checkedAt: new Date().toISOString(),
    };
  }
  let tiktokHandle: string | null = tiktokLoggedIn ? prevDisk.tiktokHandle ?? null : null;
  let telegramName: string | null = telegramLoggedIn ? prevDisk.telegramName ?? null : null;

  if (tiktokLoggedIn && !tiktokHandle) {
    const ttPage = context.pages().find((p) => p.url().includes('tiktok.com'));
    if (ttPage) {
      tiktokHandle = await extractTiktokHandleFromPage(ttPage).catch(() => null);
    }
  }

  if (telegramLoggedIn && !telegramName) {
    const tgPage = context.pages().find((p) => p.url().includes('web.telegram.org'));
    if (tgPage) {
      telegramName = await extractTelegramNameFromPage(tgPage).catch(() => null);
    }
  }

  const nextStatus: ProfileSessionStatus = {
    exists: true,
    flowLoggedIn,
    tiktokLoggedIn,
    tiktokHandle,
    telegramLoggedIn,
    telegramName,
    isOpen: openContexts.has(profileId),
    isLocked: isProfileDirLocked(profileId),
    checkedAt: new Date().toISOString(),
  };

  try {
    fs.writeFileSync(getStatusFilePath(profileId), JSON.stringify(nextStatus, null, 2), 'utf-8');
  } catch {
    // ignore disk write issues
  }
  return nextStatus;
}

async function extractTiktokHandleFromPage(page: Page): Promise<string | null> {
  const raw = await page
    .evaluate(async () => {
      const invalidSet = new Set([
        'login',
        'foryou',
        'explore',
        'following',
        'friends',
        'live',
        'messages',
        'upload',
        'tiktokstudio',
        'settings',
        'business',
        'shop',
        'affiliate',
      ]);

      // 1. Live Passport endpoint using same-origin cookies
      try {
        const resp = await fetch('/passport/web/account/info/?aid=1459', { credentials: 'include' });
        if (resp.ok) {
          const json = (await resp.json()) as {
            data?: { username?: string; unique_id?: string; screen_name?: string };
          };
          const cand = (json?.data?.unique_id || json?.data?.username || '').trim().replace(/^@/, '');
          if (cand && /^[a-zA-Z0-9._]{2,32}$/.test(cand) && !invalidSet.has(cand.toLowerCase())) {
            return `@${cand}`;
          }
        }
      } catch {
        // fallback to DOM/hydration state
      }

      // 2. Hydration JSON embedded by TikTok SSR
      const uniEl = document.querySelector('#__UNIVERSAL_DATA_FOR_REHYDRATION__');
      if (uniEl?.textContent) {
        try {
          const uni = JSON.parse(uniEl.textContent) as {
            __DEFAULT_SCOPE__?: {
              'webapp.app-context'?: { user?: { uniqueId?: string } };
              'webapp.user-detail'?: { userInfo?: { user?: { uniqueId?: string } } };
            };
          };
          const u1 = uni?.__DEFAULT_SCOPE__?.['webapp.app-context']?.user?.uniqueId?.trim();
          const u2 = uni?.__DEFAULT_SCOPE__?.['webapp.user-detail']?.userInfo?.user?.uniqueId?.trim();
          const chosen = (u1 || u2 || '').replace(/^@/, '');
          if (chosen && /^[a-zA-Z0-9._]{2,32}$/.test(chosen) && !invalidSet.has(chosen.toLowerCase())) {
            return `@${chosen}`;
          }
        } catch {
          // ignore
        }
      }

      // 3. Profile nav anchor or @handle in header/sidebar
      const navProfile = document.querySelector(
        'a[data-e2e="nav-profile"], a[href^="/@"][data-e2e*="profile"], nav a[href^="/@"], aside a[href^="/@"]'
      );
      if (navProfile) {
        const href = navProfile.getAttribute('href') || '';
        const m = href.match(/\/@([a-zA-Z0-9._]{2,32})/);
        if (m?.[1] && !invalidSet.has(m[1].toLowerCase())) {
          return `@${m[1]}`;
        }
      }

      const headerEls = Array.from(
        document.querySelectorAll(
          '[data-e2e*="profile"], [data-e2e*="avatar"], [class*="UserAccount"], [class*="AccountInfo"], header, aside'
        )
      ).slice(0, 12);
      for (const el of headerEls) {
        const txt = (el.textContent || '').trim();
        const m = txt.match(/@([a-zA-Z0-9._]{2,32})/);
        if (m?.[1] && !invalidSet.has(m[1].toLowerCase())) {
          return `@${m[1]}`;
        }
      }

      return null;
    })
    .catch(() => null);

  return raw;
}

async function extractTelegramNameFromPage(page: Page): Promise<string | null> {
  return page
    .evaluate(() => {
      try {
        const rawAcc1 = window.localStorage.getItem('account1');
        if (rawAcc1) {
          const parsed = JSON.parse(rawAcc1) as { username?: string; first_name?: string; last_name?: string };
          if (parsed?.username) return `@${parsed.username.replace(/^@/, '')}`;
          const full = [parsed?.first_name, parsed?.last_name].filter(Boolean).join(' ').trim();
          if (full) return full;
        }
        const rawUa = window.localStorage.getItem('user_auth');
        if (rawUa) {
          const ua = JSON.parse(rawUa) as { id?: number | string };
          if (ua?.id) return `TG ID ${ua.id}`;
        }
      } catch {
        // ignore
      }
      return null;
    })
    .catch(() => null);
}

export async function detectLoggedInTiktokHandle(context: BrowserContext): Promise<string | null> {
  let page = context.pages().find((p) => p.url().includes('tiktok.com')) || null;
  let createdTab = false;
  if (!page) {
    page = await context.newPage();
    createdTab = true;
  }
  try {
    if (!page.url().includes('tiktok.com')) {
      await page.goto('https://www.tiktok.com/', { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
      await page.waitForTimeout(1800);
    }
    let handle = await extractTiktokHandleFromPage(page);
    if (!handle) {
      await page.goto('https://www.tiktok.com/tiktokstudio', { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
      await page.waitForTimeout(2200);
      handle = await extractTiktokHandleFromPage(page);
    }
    return handle;
  } finally {
    if (createdTab) {
      await page.close().catch(() => {});
    }
  }
}

export async function detectLoggedInTelegramName(context: BrowserContext): Promise<string | null> {
  let page = context.pages().find((p) => p.url().includes('web.telegram.org')) || null;
  let createdTab = false;
  if (!page) {
    page = await context.newPage();
    createdTab = true;
  }
  try {
    if (!page.url().includes('web.telegram.org')) {
      await page.goto('https://web.telegram.org/k/', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(1800);
    }
    return await extractTelegramNameFromPage(page);
  } finally {
    if (createdTab) {
      await page.close().catch(() => {});
    }
  }
}

/**
 * Safely close our managed Chrome browser context (or any orphaned Chrome instance
 * whose --user-data-dir matches this app's isolated profile directory, never user's main Chrome).
 */
export async function closeProfileBrowser(profileId: string): Promise<void> {
  const watcher = nativeLoginWatchers.get(profileId);
  if (watcher) {
    clearInterval(watcher);
    nativeLoginWatchers.delete(profileId);
  }

  const existing = openContexts.get(profileId);
  if (existing) {
    try {
      await inspectContextAuthCookies(profileId, existing);
    } catch {
      // ignore
    }
    await existing.close().catch(() => {});
    openContexts.delete(profileId);
  }

  const profileDir = getProfilePath(profileId);
  if (process.platform === 'win32') {
    try {
      const escaped = profileDir.replace(/'/g, "''");
      // First ask Chrome nicely to close its main window so SQLite cookies flush cleanly to disk,
      // then force-stop only if still lingering after ~2.5s.
      const psScript = `
        $procs = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${escaped}*' });
        if ($procs.Count -gt 0) {
          foreach ($cp in $procs) {
            $p = Get-Process -Id $cp.ProcessId -ErrorAction SilentlyContinue;
            if ($p -and $p.MainWindowHandle -ne 0) { $p.CloseMainWindow() | Out-Null }
          }
          for ($i = 0; $i -lt 10; $i++) {
            Start-Sleep -Milliseconds 250;
            $rem = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${escaped}*' });
            if ($rem.Count -eq 0) { break }
          }
          $rem = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${escaped}*' });
          foreach ($cp in $rem) {
            Stop-Process -Id $cp.ProcessId -Force -ErrorAction SilentlyContinue;
          }
        }
      `.replace(/\s+/g, ' ');
      execFileSync('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript], {
        timeout: 9000,
        windowsHide: true,
      });
    } catch {
      // ignore
    }
    for (let i = 0; i < 8 && isProfileDirLocked(profileId); i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
    try {
      const lockFile = path.join(profileDir, 'lockfile');
      if (fs.existsSync(lockFile)) {
        const fd = fs.openSync(lockFile, 'r+');
        fs.closeSync(fd);
        fs.rmSync(lockFile, { force: true });
      }
    } catch {
      // ignore if still held briefly
    }
  }
}

/**
 * Verify saved Google Flow / TikTok auth cookies inside a persistent profile.
 */
export async function verifyProfileSession(
  profileId: string,
  opts?: { refreshIdentity?: boolean }
): Promise<ProfileSessionStatus> {
  const existing = openContexts.get(profileId);
  if (existing) {
    const st = await inspectContextAuthCookies(profileId, existing);
    if (st.tiktokLoggedIn && (opts?.refreshIdentity || !st.tiktokHandle)) {
      const detected = await detectLoggedInTiktokHandle(existing).catch(() => null);
      if (detected) {
        st.tiktokHandle = detected;
        fs.writeFileSync(getStatusFilePath(profileId), JSON.stringify(st, null, 2), 'utf-8');
      }
    }
    if (st.telegramLoggedIn && (opts?.refreshIdentity || !st.telegramName)) {
      const tgName = await detectLoggedInTelegramName(existing).catch(() => null);
      if (tgName) {
        st.telegramName = tgName;
        fs.writeFileSync(getStatusFilePath(profileId), JSON.stringify(st, null, 2), 'utf-8');
      }
    }
    return st;
  }

  if (isProfileDirLocked(profileId)) {
    throw new Error(
      `Chrome profil "${profileId}" masih terbuka dari sesi lain. Klik "Tutup Chrome Studio" dulu sebelum cek ulang atau jalankan.`
    );
  }

  const profileDir = getProfilePath(profileId);
  const browserInfo = findBrowserExecutable();
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    executablePath: browserInfo.executablePath,
    channel: browserInfo.executablePath ? undefined : browserInfo.channel,
  });

  try {
    let st = await inspectContextAuthCookies(profileId, context);
    if (profileId.startsWith('tg-') && !st.telegramLoggedIn) {
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto('https://web.telegram.org/k/', { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(2500);
      st = await inspectContextAuthCookies(profileId, context);
    }
    if (st.tiktokLoggedIn && (opts?.refreshIdentity || !st.tiktokHandle)) {
      const detected = await detectLoggedInTiktokHandle(context).catch(() => null);
      if (detected) {
        st.tiktokHandle = detected;
        fs.writeFileSync(getStatusFilePath(profileId), JSON.stringify(st, null, 2), 'utf-8');
      }
    }
    if (st.telegramLoggedIn && (opts?.refreshIdentity || !st.telegramName)) {
      const tgName = await detectLoggedInTelegramName(context).catch(() => null);
      if (tgName) {
        st.telegramName = tgName;
        fs.writeFileSync(getStatusFilePath(profileId), JSON.stringify(st, null, 2), 'utf-8');
      }
    }
    return st;
  } finally {
    await context.close().catch(() => {});
    try {
      const sf = getStatusFilePath(profileId);
      if (fs.existsSync(sf)) {
        const cur = JSON.parse(fs.readFileSync(sf, 'utf-8')) as ProfileSessionStatus;
        if (cur.isLocked) {
          cur.isLocked = false;
          fs.writeFileSync(sf, JSON.stringify(cur, null, 2), 'utf-8');
        }
      }
    } catch {
      // ignore
    }
  }
}

/**
 * Serialize automation per persistent browser profile directory. Reuses an already
 * open interactive browser context in the same process cleanly if present.
 */
export async function withPersistentBrowser<T>(
  profileId: string,
  fn: (context: BrowserContext, page: Page) => Promise<T>
): Promise<T> {
  const prev = activeLocks.get(profileId) ?? Promise.resolve();
  let resolveChain!: () => void;
  const currentLock = new Promise<void>((r) => {
    resolveChain = r;
  });
  activeLocks.set(profileId, currentLock);

  await prev.catch(() => {});

  const alreadyOpen = openContexts.get(profileId);
  if (alreadyOpen) {
    const tab = await alreadyOpen.newPage();
    try {
      const result = await fn(alreadyOpen, tab);
      await inspectContextAuthCookies(profileId, alreadyOpen).catch(() => {});
      return result;
    } finally {
      await tab.close().catch(() => {});
      resolveChain();
      if (activeLocks.get(profileId) === currentLock) {
        activeLocks.delete(profileId);
      }
    }
  }

  if (isProfileDirLocked(profileId)) {
    resolveChain();
    if (activeLocks.get(profileId) === currentLock) {
      activeLocks.delete(profileId);
    }
    throw new Error(
      `Jendela Chrome "${profileId}" sedang terbuka atau terkunci dari sesi sebelumnya. Klik tombol "Tutup Chrome Studio" di tab MCP & Akun lalu coba jalankan lagi.`
    );
  }

  const profileDir = getProfilePath(profileId);
  const browserInfo = findBrowserExecutable();
  let context: BrowserContext | null = null;

  try {
    context = await chromium.launchPersistentContext(profileDir, {
      headless: false,
      executablePath: browserInfo.executablePath,
      channel: browserInfo.executablePath ? undefined : browserInfo.channel,
      viewport: { width: 1280, height: 860 },
      acceptDownloads: true,
    });

    const page = context.pages()[0] ?? (await context.newPage());
    const result = await fn(context, page);
    await inspectContextAuthCookies(profileId, context).catch(() => {});
    return result;
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
    resolveChain();
    if (activeLocks.get(profileId) === currentLock) {
      activeLocks.delete(profileId);
    }
  }
}

/**
 * Launch a visible Chrome window on the user's persistent profile so they can
 * sign into Google Flow and/or TikTok manually while polling auth cookies live.
 */
export async function openInteractiveLoginWindow(params: {
  kind: 'both' | 'flow' | 'tiktok' | 'telegram';
  profileId: string;
  onStatusChange?: (status: ProfileSessionStatus) => void;
}): Promise<{ opened: boolean; urls: string[]; profileDir: string; browserName: string; nativeMode: boolean }> {
  const { profileId } = params;
  const prev = loginLaunchLocks.get(profileId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((r) => {
    release = r;
  });
  loginLaunchLocks.set(profileId, current);

  await prev.catch(() => {});
  try {
    return await openInteractiveLoginWindowImpl(params);
  } finally {
    release();
    if (loginLaunchLocks.get(profileId) === current) {
      loginLaunchLocks.delete(profileId);
    }
  }
}

async function openInteractiveLoginWindowImpl(params: {
  kind: 'both' | 'flow' | 'tiktok' | 'telegram';
  profileId: string;
  onStatusChange?: (status: ProfileSessionStatus) => void;
}): Promise<{ opened: boolean; urls: string[]; profileDir: string; browserName: string; nativeMode: boolean }> {
  const { kind, profileId, onStatusChange } = params;

  const desk = getWindowsDesktopContext();
  if (desk.isIsolatedDesktop) {
    if (isProfileDirLocked(profileId)) {
      await closeProfileBrowser(profileId).catch(() => {});
    }
    throw new Error(
      `Server KANTOR AI sedang berjalan dari desktop terisolasi sandbox (${desk.desktopName}), sehingga jendela Chrome tidak dapat muncul ke layar Windows Anda. Tutup server sandbox lalu jalankan START-KANTOR-AI.bat (atau "npm run dev" dari CMD/PowerShell Windows biasa), lalu klik Login Flow lagi.`
    );
  }

  const profileDir = getProfilePath(profileId);
  resetCrashRecoveryFlag(profileDir);
  const existingTikTokSession =
    kind === 'tiktok' &&
    (getBrowserProfileStatus(profileId).tiktokLoggedIn || hasProfileCookiesFile(profileId));

  const urls =
    kind === 'both'
      ? ['https://flow.google.com/', 'https://www.tiktok.com/tiktokstudio/upload?from=webapp']
      : kind === 'flow'
      ? ['https://flow.google.com/']
      : kind === 'telegram'
      ? ['https://web.telegram.org/k/']
      : existingTikTokSession
      ? ['https://www.tiktok.com/tiktokstudio/upload?from=webapp']
      : ['https://www.tiktok.com/login'];

  const existing = openContexts.get(profileId);
  if (existing) {
    await existing.close().catch(() => {});
    openContexts.delete(profileId);
  }

  if (isProfileDirLocked(profileId)) {
    await closeProfileBrowser(profileId);
    for (let i = 0; i < 20 && isProfileDirLocked(profileId); i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (isProfileDirLocked(profileId)) {
      throw new Error(
        `Profil Chrome "${profileId}" masih terkunci oleh jendela Chrome lama. Tutup semua jendela Chrome profil studio terlebih dahulu lalu coba lagi.`
      );
    }
  }

  const browserInfo = findBrowserExecutable();

  // Launch genuine unmodified Chrome without Playwright flags (--no-sandbox / --enable-automation)
  // so Google Sign-In works cleanly without "This browser or app may not be secure".
  if (browserInfo.executablePath && fs.existsSync(browserInfo.executablePath)) {
    const prevWatcher = nativeLoginWatchers.get(profileId);
    if (prevWatcher) {
      clearInterval(prevWatcher);
      nativeLoginWatchers.delete(profileId);
    }

    const child = spawn(
      browserInfo.executablePath,
      [
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--new-window',
        '--window-position=80,40',
        '--window-size=1220,820',
        ...urls,
      ],
      { detached: true, stdio: 'ignore', windowsHide: false }
    );
    let earlyExited = false;
    let earlyExitCode: number | null = null;
    child.once('exit', (code) => {
      earlyExited = true;
      earlyExitCode = code;
    });
    child.unref();

    // Give Chrome ~1.2s to map its window and ensure it did not exit immediately on launch
    await new Promise((r) => setTimeout(r, 1200));
    if (earlyExited && !isProfileDirLocked(profileId)) {
      throw new Error(
        `Chrome langsung tertutup setelah dibuka (exit code ${earlyExitCode ?? 'unknown'}). Tutup sisa Chrome profil "${profileId}" lalu coba klik Login lagi.`
      );
    }

    // Bring ONLY our newly opened Chrome profile window to the foreground on Windows (hidden PowerShell, zero flash)
    if (process.platform === 'win32') {
      const escapedDir = profileDir.replace(/'/g, "''");
      const focusPs = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class WinFocus { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); }' -ErrorAction SilentlyContinue | Out-Null; for ($i = 0; $i -lt 10; $i++) { $pids = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${escapedDir}*' } | Select-Object -ExpandProperty ProcessId); if ($pids.Count -gt 0) { $p = Get-Process -Id $pids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($p) { [WinFocus]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [WinFocus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null; break } }; Start-Sleep -Milliseconds 300 }`;
      execFile(
        'powershell.exe',
        ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', focusPs],
        { windowsHide: true, timeout: 8000 },
        () => {}
      );
    }

    // Poll until the user closes the login Chrome window & all child Chrome processes finish flushing Cookies
    let sawLocked = false;
    let attempts = 0;
    const watcher = setInterval(() => {
      attempts += 1;
      const locked = isProfileDirLocked(profileId) || hasProfileChromeProcess(profileDir);
      if (locked) sawLocked = true;
      if ((sawLocked && !locked) || attempts > 300) {
        clearInterval(watcher);
        nativeLoginWatchers.delete(profileId);
        if (!locked) {
          setTimeout(() => {
            void verifyProfileSession(profileId, { refreshIdentity: true })
              .then((st) => {
                if (onStatusChange) onStatusChange(st);
              })
              .catch(() => {
                if (onStatusChange) onStatusChange(getBrowserProfileStatus(profileId));
              });
          }, 1400);
        }
      }
    }, 2000);
    nativeLoginWatchers.set(profileId, watcher);

    if (onStatusChange) onStatusChange(getBrowserProfileStatus(profileId));

    return {
      opened: true,
      urls,
      profileDir,
      browserName: browserInfo.name,
      nativeMode: true,
    };
  }

  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    channel: browserInfo.channel,
    viewport: { width: 1280, height: 860 },
    acceptDownloads: true,
  });

  openContexts.set(profileId, context);

  const page1 = context.pages()[0] ?? (await context.newPage());
  void page1.goto(urls[0], { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});

  if (urls[1]) {
    const page2 = await context.newPage();
    void page2.goto(urls[1], { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await page1.bringToFront().catch(() => {});
  }

  let lastFlow = false;
  let lastTiktok = false;
  let lastTelegram = false;
  const pollTimer = setInterval(() => {
    void inspectContextAuthCookies(profileId, context).then((st) => {
      const nextTg = Boolean(st.telegramLoggedIn);
      if (st.flowLoggedIn !== lastFlow || st.tiktokLoggedIn !== lastTiktok || nextTg !== lastTelegram) {
        lastFlow = st.flowLoggedIn;
        lastTiktok = st.tiktokLoggedIn;
        lastTelegram = nextTg;
        if (onStatusChange) onStatusChange(st);
      }
    });
  }, 2000);

  context.on('close', () => {
    clearInterval(pollTimer);
    openContexts.delete(profileId);
    const saved = getBrowserProfileStatus(profileId);
    if (onStatusChange) onStatusChange(saved);
  });

  const initial = await inspectContextAuthCookies(profileId, context);
  lastFlow = initial.flowLoggedIn;
  lastTiktok = initial.tiktokLoggedIn;
  if (onStatusChange) onStatusChange(initial);

  return {
    opened: true,
    urls,
    profileDir,
    browserName: browserInfo.name,
    nativeMode: false,
  };
}

/**
 * Detect whether the page requires human login or displays an anti-bot/CAPTCHA
 * challenge. We never bypass these gates automatically.
 */
export async function detectAuthOrCaptchaGate(page: Page): Promise<HumanGateCheck> {
  const url = page.url().toLowerCase();
  if (
    url.includes('accounts.google.com') ||
    url.includes('/servicelogin') ||
    url.includes('/signin') ||
    url.includes('tiktok.com/login')
  ) {
    return {
      gated: true,
      reason: 'needs_login',
      detail: `Halaman dialihkan ke login (${page.url()}). Klik tombol "Buka Chrome Login" lalu login di Chrome tersebut.`,
    };
  }

  const captchaVisible = await page
    .evaluate(() => {
      // Inline visibility check without inner helper functions so tsx/esbuild never injects __name(...)
      const recaptchaFrames = Array.from(document.querySelectorAll('iframe[src*="recaptcha"]'));
      for (const frame of recaptchaFrames) {
        const src = (frame.getAttribute('src') || '').toLowerCase();
        const isPassiveBadge =
          !src.includes('bframe') &&
          (src.includes('size=invisible') || Boolean(frame.closest('.grecaptcha-badge, .grecaptcha-logo')));
        if (isPassiveBadge) continue;
        const r = frame.getBoundingClientRect();
        const st = window.getComputedStyle(frame);
        if (
          r.width >= 20 &&
          r.height >= 20 &&
          st.display !== 'none' &&
          st.visibility !== 'hidden' &&
          Number(st.opacity) !== 0 &&
          r.right > 0 &&
          r.bottom > 0 &&
          r.left < window.innerWidth &&
          r.top < window.innerHeight
        ) {
          return src.includes('bframe') ? 'iframe[src*="recaptcha/bframe"]' : 'iframe[src*="recaptcha"]';
        }
      }

      const selectors = [
        'iframe[src*="hcaptcha"]',
        'iframe[src*="captcha"]:not([src*="recaptcha"])',
        '#captcha-verify-image',
        '[class*="captcha_verify"]',
        '[id*="tiktok-verify"]',
        '[data-testid*="captcha"]',
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        const st = window.getComputedStyle(el);
        if (
          r.width >= 20 &&
          r.height >= 20 &&
          st.display !== 'none' &&
          st.visibility !== 'hidden' &&
          Number(st.opacity) !== 0 &&
          r.right > 0 &&
          r.bottom > 0 &&
          r.left < window.innerWidth &&
          r.top < window.innerHeight
        ) {
          return sel;
        }
      }
      return null;
    })
    .catch(() => null);

  if (captchaVisible) {
    return {
      gated: true,
      reason: 'captcha_detected',
      detail: `Terdeteksi verifikasi/CAPTCHA (${captchaVisible}). Harus diselesaikan manual oleh operator di jendela browser.`,
    };
  }

  return { gated: false };
}
