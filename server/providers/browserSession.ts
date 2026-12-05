import fs from 'fs';
import path from 'path';
import { execFileSync, spawn } from 'child_process';
import { chromium, type BrowserContext, type Page } from 'playwright-core';

const PROFILES_ROOT = path.resolve(process.cwd(), 'data', 'browser-profiles');
const activeLocks = new Map<string, Promise<unknown>>();
const openContexts = new Map<string, BrowserContext>();
const nativeLoginWatchers = new Map<string, NodeJS.Timeout>();

export interface HumanGateCheck {
  gated: boolean;
  reason?: 'needs_login' | 'captcha_detected';
  detail?: string;
}

export interface ProfileSessionStatus {
  exists: boolean;
  flowLoggedIn: boolean;
  tiktokLoggedIn: boolean;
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

function getStatusFilePath(profileId: string): string {
  return path.join(getProfilePath(profileId), 'session-status.json');
}

function isProfileDirLocked(profileId: string): boolean {
  const safeId = profileId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const lockFile = path.join(PROFILES_ROOT, safeId, 'lockfile');
  return fs.existsSync(lockFile);
}

export function getBrowserProfileStatus(profileId: string): ProfileSessionStatus {
  const safeId = profileId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(PROFILES_ROOT, safeId);
  const exists = fs.existsSync(dir);
  const statusFile = path.join(dir, 'session-status.json');
  let flowLoggedIn = false;
  let tiktokLoggedIn = false;
  let checkedAt: string | null = null;

  if (fs.existsSync(statusFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(statusFile, 'utf-8')) as Partial<ProfileSessionStatus>;
      flowLoggedIn = Boolean(parsed.flowLoggedIn);
      tiktokLoggedIn = Boolean(parsed.tiktokLoggedIn);
      checkedAt = parsed.checkedAt ?? null;
    } catch {
      // ignore corrupted status file
    }
  }

  return {
    exists,
    flowLoggedIn,
    tiktokLoggedIn,
    isOpen: openContexts.has(profileId) || nativeLoginWatchers.has(profileId),
    isLocked: isProfileDirLocked(profileId),
    checkedAt,
  };
}

export function hasSavedBrowserProfile(profileId: string): boolean {
  const st = getBrowserProfileStatus(profileId);
  return st.flowLoggedIn || st.tiktokLoggedIn;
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
  if (config?.sharedBrowserProfile !== false) {
    return 'flow-01';
  }
  const ownId = account.profileDir || account.id;
  if (getBrowserProfileStatus(ownId).tiktokLoggedIn) {
    return ownId;
  }
  if (getBrowserProfileStatus('flow-01').tiktokLoggedIn) {
    return 'flow-01';
  }
  return ownId;
}

/**
 * Logout Google Flow and/or TikTok inside a persistent Chrome profile by clearing
 * only that platform's auth cookies and origin storage (keeping the other platform intact).
 */
export async function logoutBrowserProfile(params: {
  kind: 'flow' | 'tiktok' | 'both';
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
    }

    if (cdp) {
      const originsToClear: string[] = [];
      if (kind === 'flow' || kind === 'both') {
        originsToClear.push('https://flow.google.com', 'https://labs.google', 'https://accounts.google.com');
      }
      if (kind === 'tiktok' || kind === 'both') {
        originsToClear.push('https://www.tiktok.com', 'https://tiktok.com');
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

    return await inspectContextAuthCookies(profileId, context);
  } finally {
    await context.close().catch(() => {});
  }
}

export async function inspectContextAuthCookies(
  profileId: string,
  context: BrowserContext
): Promise<ProfileSessionStatus> {
  const cookies = await context
    .cookies([
      'https://flow.google.com',
      'https://labs.google',
      'https://accounts.google.com',
      'https://google.com',
      'https://www.tiktok.com',
      'https://tiktok.com',
    ])
    .catch(() => []);

  const flowLoggedIn = cookies.some(
    (c) =>
      (c.domain.includes('google.com') || c.domain.includes('labs.google')) &&
      [
        'SID',
        '__Secure-1PSID',
        '__Secure-3PSID',
        'SAPISID',
        'APISID',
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

  const nextStatus: ProfileSessionStatus = {
    exists: true,
    flowLoggedIn,
    tiktokLoggedIn,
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

/**
 * Safely close our managed Chrome browser context (or any orphaned Chrome instance
 * whose --user-data-dir matches this app's isolated profile directory, never user's main Chrome).
 */
export async function closeProfileBrowser(profileId: string): Promise<void> {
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
      const psScript = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${escaped}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
      execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], { timeout: 6000 });
    } catch {
      // ignore
    }
    try {
      const lockFile = path.join(profileDir, 'lockfile');
      if (fs.existsSync(lockFile)) {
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
export async function verifyProfileSession(profileId: string): Promise<ProfileSessionStatus> {
  const existing = openContexts.get(profileId);
  if (existing) {
    return inspectContextAuthCookies(profileId, existing);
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
    return await inspectContextAuthCookies(profileId, context);
  } finally {
    await context.close().catch(() => {});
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
  kind: 'both' | 'flow' | 'tiktok';
  profileId: string;
  onStatusChange?: (status: ProfileSessionStatus) => void;
}): Promise<{ opened: boolean; urls: string[]; profileDir: string; browserName: string; nativeMode: boolean }> {
  const { kind, profileId, onStatusChange } = params;

  const urls =
    kind === 'both'
      ? ['https://flow.google.com/', 'https://www.tiktok.com/tiktokstudio/upload?from=webapp']
      : kind === 'flow'
      ? ['https://flow.google.com/']
      : ['https://www.tiktok.com/login'];

  const existing = openContexts.get(profileId);
  if (existing) {
    await existing.close().catch(() => {});
    openContexts.delete(profileId);
  }

  if (isProfileDirLocked(profileId)) {
    await closeProfileBrowser(profileId);
    for (let i = 0; i < 10 && isProfileDirLocked(profileId); i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  const profileDir = getProfilePath(profileId);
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
    child.unref();

    // Bring ONLY our newly opened Chrome profile window to the foreground on Windows
    if (process.platform === 'win32') {
      const escapedDir = profileDir.replace(/'/g, "''");
      setTimeout(() => {
        try {
          const focusPs = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class WinFocus { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); }'; $pids = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${escapedDir}*' } | Select-Object -ExpandProperty ProcessId); if ($pids.Count -gt 0) { $p = Get-Process -Id $pids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($p) { [WinFocus]::ShowWindow($p.MainWindowHandle, 9) | Out-Null; [WinFocus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null } }`;
          const fChild = spawn('powershell.exe', ['-NoProfile', '-Command', focusPs], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          });
          fChild.unref();
        } catch {
          // Non-fatal focus attempt
        }
      }, 1400);
    }

    // Poll until the user closes the login Chrome window, then auto-read saved cookies
    let sawLocked = false;
    let attempts = 0;
    const watcher = setInterval(() => {
      attempts += 1;
      const locked = isProfileDirLocked(profileId);
      if (locked) sawLocked = true;
      if ((sawLocked && !locked) || attempts > 300) {
        clearInterval(watcher);
        nativeLoginWatchers.delete(profileId);
        if (!locked) {
          void verifyProfileSession(profileId)
            .then((st) => {
              if (onStatusChange) onStatusChange(st);
            })
            .catch(() => {
              if (onStatusChange) onStatusChange(getBrowserProfileStatus(profileId));
            });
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
  const pollTimer = setInterval(() => {
    void inspectContextAuthCookies(profileId, context).then((st) => {
      if (st.flowLoggedIn !== lastFlow || st.tiktokLoggedIn !== lastTiktok) {
        lastFlow = st.flowLoggedIn;
        lastTiktok = st.tiktokLoggedIn;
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
