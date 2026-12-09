import React, { useEffect, useState } from 'react';
import type {
  McpServerInfo,
  OfficeRuntimeState,
  PlatformMode,
  VeoModelId,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import {
  CheckCircle2,
  Cpu,
  KeyRound,
  LogIn,
  LogOut,
  Plus,
  Power,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';

interface ConnectionsTabProps {
  state: OfficeRuntimeState;
}

export interface SharedProfileStatus {
  exists: boolean;
  flowLoggedIn: boolean;
  tiktokLoggedIn: boolean;
  isOpen: boolean;
  isLocked: boolean;
  checkedAt: string | null;
}

export interface ReadinessResponse {
  browserName: string;
  browserExecutableFound: boolean;
  sharedBrowserProfile: boolean;
  sharedStatus: SharedProfileStatus;
  hasGeminiKey: boolean;
  hasAnthropicKey: boolean;
  hasTiktokToken: boolean;
  flowProfiles: Array<{
    id: string;
    label: string;
    hasSession: boolean;
    flowLoggedIn: boolean;
    isOpen: boolean;
    isLocked: boolean;
    hasApiKey: boolean;
  }>;
  tiktokProfiles: Array<{
    id: string;
    handle: string;
    hasSession: boolean;
    tiktokLoggedIn: boolean;
    isOpen: boolean;
    isLocked: boolean;
    hasToken: boolean;
  }>;
  telegramProfiles?: Array<{
    id: string;
    label: string;
    authMode: 'telegram_web' | 'bot_token';
    hasSession: boolean;
    telegramLoggedIn: boolean;
    isOpen: boolean;
    isLocked: boolean;
    hasBotToken: boolean;
  }>;
}

export const ConnectionsTab: React.FC<ConnectionsTabProps> = ({ state }) => {
  const [readiness, setReadiness] = useState<ReadinessResponse | null>(null);
  const [geminiKey, setGeminiKey] = useState(state.config.geminiApiKey);
  const [tiktokToken, setTiktokToken] = useState(state.config.tiktokAccessToken);
  const [savedKeys, setSavedKeys] = useState(false);

  const flowMcp = state.mcpServers.find((s) => s.id === 'google-flow-mcp');
  const tiktokMcp = state.mcpServers.find((s) => s.id === 'affiliate-upload-mcp');

  const [flowCmd, setFlowCmd] = useState(flowMcp?.command || '');
  const [tiktokCmd, setTiktokCmd] = useState(tiktokMcp?.command || '');
  const [flowEnvJson, setFlowEnvJson] = useState('');
  const [tiktokEnvJson, setTiktokEnvJson] = useState('');

  const [newLabel, setNewLabel] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newLimit, setNewLimit] = useState(100);
  const [newApiKey, setNewApiKey] = useState('');
  const [newTiktokHandle, setNewTiktokHandle] = useState('');
  const [newTgLabel, setNewTgLabel] = useState('');
  const [newTgMode, setNewTgMode] = useState<'telegram_web' | 'bot_token'>('telegram_web');
  const [newTgToken, setNewTgToken] = useState('');

  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const loadReadiness = () => {
    void apiRequest<ReadinessResponse>('/api/readiness').then(setReadiness).catch(() => {});
  };

  useEffect(() => {
    loadReadiness();
  }, [
    state.flowAccounts.length,
    state.uploadAccounts.length,
    state.mcpServers,
    state.config,
    state.events.length,
  ]);

  useEffect(() => {
    if (!readiness?.sharedStatus?.isOpen && !readiness?.sharedStatus?.isLocked) return;
    const t = setInterval(loadReadiness, 2500);
    return () => clearInterval(t);
  }, [readiness?.sharedStatus?.isOpen, readiness?.sharedStatus?.isLocked]);

  useEffect(() => {
    if (flowMcp?.command) setFlowCmd(flowMcp.command);
  }, [flowMcp?.command]);

  useEffect(() => {
    if (tiktokMcp?.command) setTiktokCmd(tiktokMcp.command);
  }, [tiktokMcp?.command]);

  const patchConfig = async (patch: Record<string, unknown>) => {
    setErrorNotice(null);
    await apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    loadReadiness();
  };

  const handleSaveCredentials = async () => {
    setErrorNotice(null);
    await patchConfig({
      geminiApiKey: geminiKey,
      tiktokAccessToken: tiktokToken,
    });
    setSavedKeys(true);
    setStatusNotice('API Key & Token tersimpan dan disinkronkan ke server MCP.');
    setTimeout(() => setSavedKeys(false), 1800);
  };

  const handleReconnectMcp = async (srv: McpServerInfo | undefined, customCmd?: string, rawEnvJson?: string) => {
    if (!srv) return;
    setConnectingId(srv.id);
    setErrorNotice(null);
    setStatusNotice(null);

    let parsedEnv: Record<string, string> | undefined;
    if (rawEnvJson && rawEnvJson.trim()) {
      try {
        parsedEnv = JSON.parse(rawEnvJson.trim()) as Record<string, string>;
      } catch {
        setConnectingId(null);
        setErrorNotice(`Format JSON environment variables pada ${srv.name} tidak valid.`);
        return;
      }
    }

    try {
      const res = await apiRequest<{ ok: boolean; server: McpServerInfo }>(
        `/api/mcp-servers/${srv.id}/connect`,
        {
          method: 'POST',
          body: JSON.stringify({
            command: customCmd?.trim() || srv.command,
            env: parsedEnv,
          }),
        }
      );
      setStatusNotice(
        `${res.server.name} terhubung (${res.server.tools.length} tool: ${res.server.tools
          .map((t) => t.name)
          .join(', ')}).`
      );
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : `Gagal menghubungkan ${srv.name}`);
    } finally {
      setConnectingId(null);
    }
  };

  const handleReconnectAllMcp = async () => {
    setConnectingId('all');
    setErrorNotice(null);
    try {
      await apiRequest('/api/mcp-servers/connect-all', { method: 'POST' });
      setStatusNotice('Semua server MCP berhasil disambungkan ulang.');
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal menyambungkan MCP.');
    } finally {
      setConnectingId(null);
    }
  };

  const handleOpenBrowserLogin = async (
    kind: 'both' | 'flow' | 'tiktok' | 'telegram',
    accountId: string,
    label: string
  ) => {
    setErrorNotice(null);
    try {
      const res = await apiRequest<{ browserName: string; nativeMode?: boolean }>('/api/browser/login', {
        method: 'POST',
        body: JSON.stringify({ kind, accountId }),
      });
      setStatusNotice(
        res.nativeMode
          ? `${res.browserName} terbuka (mode aman tanpa banner automation). Login Google Flow & TikTok di sana, lalu TUTUP jendela Chrome tersebut agar status otomatis berubah Sudah Login.`
          : `${res.browserName} terbuka untuk login ${label}. Login di jendela Chrome baru tersebut lalu tutup saat selesai.`
      );
      loadReadiness();
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal membuka jendela login Chrome.');
    }
  };

  const handleVerifySession = async (profileId = 'flow-01') => {
    setErrorNotice(null);
    setConnectingId('verify-browser');
    try {
      const res = await apiRequest<{ status: SharedProfileStatus }>('/api/browser/verify', {
        method: 'POST',
        body: JSON.stringify({ profileId }),
      });
      loadReadiness();
      setStatusNotice(
        `Hasil cek cookie: Google Flow = ${res.status.flowLoggedIn ? 'Sudah Login' : 'Belum Login'}, TikTok = ${
          res.status.tiktokLoggedIn ? 'Sudah Login' : 'Belum Login'
        }.`
      );
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal memeriksa cookie login.');
    } finally {
      setConnectingId(null);
    }
  };

  const handleCheckFlowCredits = async (accountId: string, label: string) => {
    setErrorNotice(null);
    setConnectingId(`credit-${accountId}`);
    try {
      const res = await apiRequest<{
        ok: boolean;
        snapshot: { credits: number | null; email?: string | null; resetLabel?: string | null };
      }>(`/api/flow-accounts/${accountId}/check-credits`, { method: 'POST', body: '{}' });
      const cr = res.snapshot?.credits;
      setStatusNotice(
        typeof cr === 'number'
          ? `${label} (${res.snapshot?.email || ''}): tersisa ${cr} kredit Google Flow${
              res.snapshot?.resetLabel ? ` · ${res.snapshot.resetLabel}` : ''
            }.`
          : `${label} terhubung.`
      );
      loadReadiness();
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : `Gagal mengecek kredit ${label}`);
    } finally {
      setConnectingId(null);
    }
  };

  const handleCloseBrowser = async (profileId = 'flow-01') => {
    setErrorNotice(null);
    setConnectingId('close-browser');
    try {
      await apiRequest('/api/browser/close', {
        method: 'POST',
        body: JSON.stringify({ profileId }),
      });
      loadReadiness();
      setStatusNotice('Chrome Studio ditutup dan sesi tersimpan. Siap menjalankan 1 Video.');
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal menutup Chrome Studio.');
    } finally {
      setConnectingId(null);
    }
  };

  const handleLogoutBrowser = async (
    kind: 'flow' | 'tiktok' | 'telegram' | 'both',
    accountId: string,
    label: string
  ) => {
    setErrorNotice(null);
    setStatusNotice(null);
    const busyKey = `logout-${kind}-${accountId}`;
    setConnectingId(busyKey);
    try {
      const res = await apiRequest<{ reopened?: boolean; launched?: { browserName?: string } }>('/api/browser/logout', {
        method: 'POST',
        body: JSON.stringify({ kind, accountId, reopenLogin: true }),
      });
      loadReadiness();
      const browserLabel = res.launched?.browserName || 'Chrome Studio';
      if (kind === 'flow') {
        setStatusNotice(
          `Akun Google Flow lama pada ${label} sudah keluar, dan ${browserLabel} langsung terbuka ke halaman Google Flow untuk login akun baru (TikTok tetap tersimpan).`
        );
      } else if (kind === 'tiktok') {
        setStatusNotice(
          `Akun TikTok lama pada ${label} sudah keluar, dan ${browserLabel} langsung terbuka ke halaman Login TikTok.`
        );
      } else if (kind === 'telegram') {
        setStatusNotice(
          `Sesi Telegram pada ${label} sudah keluar, dan ${browserLabel} terbuka ke Telegram Web untuk scan QR baru.`
        );
      } else {
        setStatusNotice(`Seluruh sesi sudah keluar, dan ${browserLabel} langsung dibuka untuk login ulang.`);
      }
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : `Gagal logout ${label}.`);
    } finally {
      setConnectingId(null);
    }
  };

  const handleAddFlowAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    setErrorNotice(null);
    const labelTrimmed = newLabel.trim();
    await apiRequest('/api/flow-accounts', {
      method: 'POST',
      body: JSON.stringify({
        label: labelTrimmed,
        email: newEmail.trim() || undefined,
        dailyLimit: newLimit,
        apiKey: newApiKey.trim() || undefined,
      }),
    });
    setNewLabel('');
    setNewEmail('');
    setNewApiKey('');
    setStatusNotice(
      `Akun Flow "${labelTrimmed}" ditambahkan dengan profil Chrome terpisah. Klik tombol "Login Flow" di baris akun tersebut untuk login Gmail baru.`
    );
    loadReadiness();
  };

  const handleAddTiktokAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTiktokHandle.trim()) return;
    setErrorNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; account: { handle: string } }>('/api/upload-accounts', {
        method: 'POST',
        body: JSON.stringify({
          platform: 'tiktok',
          handle: newTiktokHandle.trim(),
        }),
      });
      setNewTiktokHandle('');
      setStatusNotice(`Akun TikTok ${res.account.handle} ditambahkan.`);
      loadReadiness();
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal menambah akun TikTok.');
    }
  };

  const handleAddTelegramAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTgLabel.trim()) return;
    setErrorNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; account: { label: string } }>('/api/telegram-accounts', {
        method: 'POST',
        body: JSON.stringify({
          label: newTgLabel.trim(),
          authMode: newTgMode,
          botToken: newTgMode === 'bot_token' ? newTgToken.trim() || undefined : undefined,
        }),
      });
      setNewTgLabel('');
      setNewTgToken('');
      setStatusNotice(`Akun Telegram "${res.account.label}" ditambahkan.`);
      loadReadiness();
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal menambah akun Telegram.');
    }
  };

  const handleDeleteTelegramAccount = async (id: string, label: string) => {
    setErrorNotice(null);
    try {
      await apiRequest(`/api/telegram-accounts/${id}`, { method: 'DELETE' });
      setStatusNotice(`Akun Telegram "${label}" dihapus.`);
      loadReadiness();
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal menghapus akun Telegram.');
    }
  };

  const handleCheckTiktokUsername = async (accountId: string) => {
    setErrorNotice(null);
    setConnectingId(`check-tiktok-${accountId}`);
    try {
      const res = await apiRequest<{
        ok: boolean;
        account: { handle: string };
        status: { tiktokLoggedIn: boolean; tiktokHandle?: string | null };
      }>(`/api/upload-accounts/${accountId}/check-profile`, {
        method: 'POST',
        body: JSON.stringify({ closeIfOpen: true }),
      });
      loadReadiness();
      setStatusNotice(
        res.status?.tiktokHandle
          ? `Username TikTok terdeteksi: ${res.status.tiktokHandle}`
          : `Status TikTok diperbarui (${res.account.handle}).`
      );
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal membaca username TikTok.');
    } finally {
      setConnectingId(null);
    }
  };

  const handleDeleteFlowAccount = async (id: string, label: string) => {
    setErrorNotice(null);
    try {
      await apiRequest(`/api/flow-accounts/${id}`, { method: 'DELETE' });
      setStatusNotice(`Akun ${label} dihapus dari pool.`);
      loadReadiness();
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal menghapus akun Flow.');
    }
  };

  const handleDeleteTiktokAccount = async (id: string, handle: string) => {
    setErrorNotice(null);
    try {
      await apiRequest(`/api/upload-accounts/${id}`, { method: 'DELETE' });
      setStatusNotice(`Akun TikTok ${handle} dihapus.`);
      loadReadiness();
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Gagal menghapus akun TikTok.');
    }
  };

  const isRealMode =
    state.config.videoEngine !== 'simulation' || state.config.tiktokUploadEngine !== 'simulation';
  const tiktokAccounts = state.uploadAccounts.filter((a) => a.platform === 'tiktok');
  const shopeeAccounts = state.uploadAccounts.filter((a) => a.platform === 'shopee');

  return (
    <div className="space-y-5">
      {statusNotice && (
        <div className="rounded-lg border border-emerald-600/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
          {statusNotice}
        </div>
      )}
      {errorNotice && (
        <div className="rounded-lg border border-rose-600/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-300">
          {errorNotice}
        </div>
      )}

      {/* 0. PANDUAN & TOMBOL LOGIN CHROME STUDIO (PALING MUDAH) */}
      <section className="rounded-lg border-2 border-[#d94e28] bg-white p-4 space-y-3 dark:bg-[#191816]">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Login Akun Google Flow & TikTok (1 Jendela Chrome Aman)
            </h2>
            <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94]">
              Membuka Chrome normal (aman untuk login Google). Setelah login di kedua tab, tutup jendela Chrome-nya agar cookie langsung diverifikasi.
            </p>
          </div>
          {readiness?.sharedStatus?.isLocked && (
            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-mono text-amber-800 dark:text-amber-300">
              {readiness.sharedStatus.isOpen ? 'Chrome Login Sedang Terbuka' : 'Profil Terkunci Sesi Lama'}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-2 dark:border-[#2d2a26] dark:bg-[#111110]">
            <div>
              <div className="font-medium text-[#141413] dark:text-[#f4f2ed]">Google Flow (labs.google)</div>
              <span
                className={`mt-1 inline-block rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  readiness?.sharedStatus?.flowLoggedIn
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                }`}
              >
                {readiness?.sharedStatus?.flowLoggedIn ? 'Sudah Login' : 'Belum Login'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleOpenBrowserLogin('flow', 'flow-01', 'Google Flow Utama')}
                className="inline-flex min-h-[30px] items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
              >
                <LogIn className="h-3 w-3" aria-hidden="true" />
                {readiness?.sharedStatus?.flowLoggedIn ? 'Ganti Akun' : 'Login Flow'}
              </button>
              {readiness?.sharedStatus?.flowLoggedIn && (
                <button
                  type="button"
                  disabled={connectingId === 'logout-flow-flow-01'}
                  onClick={() => void handleLogoutBrowser('flow', 'flow-01', 'Flow Utama')}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <LogOut className="h-3 w-3" aria-hidden="true" />
                  {connectingId === 'logout-flow-flow-01' ? 'Keluar...' : 'Logout Flow'}
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-2 dark:border-[#2d2a26] dark:bg-[#111110]">
            <div>
              <div className="font-medium text-[#141413] dark:text-[#f4f2ed]">TikTok (tiktok.com)</div>
              <span
                className={`mt-1 inline-block rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  readiness?.sharedStatus?.tiktokLoggedIn
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                }`}
              >
                {readiness?.sharedStatus?.tiktokLoggedIn ? 'Sudah Login' : 'Belum Login'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleOpenBrowserLogin('tiktok', 'tt-acc-1', 'TikTok')}
                className="inline-flex min-h-[30px] items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
              >
                <LogIn className="h-3 w-3" aria-hidden="true" />
                Login TikTok
              </button>
              {readiness?.sharedStatus?.tiktokLoggedIn && (
                <button
                  type="button"
                  disabled={connectingId === 'logout-tiktok-flow-01'}
                  onClick={() => void handleLogoutBrowser('tiktok', 'flow-01', 'TikTok Utama')}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                >
                  <LogOut className="h-3 w-3" aria-hidden="true" />
                  {connectingId === 'logout-tiktok-flow-01' ? 'Keluar...' : 'Logout'}
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenBrowserLogin('both', 'flow-01', 'Google Flow + TikTok')}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-[#d94e28] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e] transition"
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            Buka Chrome Login (Flow + TikTok)
          </button>

          <button
            type="button"
            disabled={connectingId === 'verify-browser'}
            onClick={() => void handleVerifySession('flow-01')}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${connectingId === 'verify-browser' ? 'animate-spin' : ''}`} aria-hidden="true" />
            Cek Status Login
          </button>

          <button
            type="button"
            disabled={connectingId === 'close-browser'}
            onClick={() => void handleCloseBrowser('flow-01')}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-white px-3 py-1.5 text-xs font-medium text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]"
          >
            Tutup Chrome Studio
          </button>
        </div>

        <label
          htmlFor="toggle-shared-profile"
          className="flex items-center justify-between text-xs pt-1 text-[#57544e] dark:text-[#a39e94]"
        >
          <span>Gunakan 1 profil Chrome bersama (rekomendasi, cukup login 1 jendela untuk Flow & TikTok)</span>
          <input
            id="toggle-shared-profile"
            type="checkbox"
            checked={state.config.sharedBrowserProfile !== false}
            onChange={(e) => void patchConfig({ sharedBrowserProfile: e.target.checked })}
            className="h-4 w-4 accent-[#d94e28]"
          />
        </label>
      </section>

      {/* 1. MODE KERJA & PLATFORM */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              1. Mode Kerja & Tujuan Upload
            </h2>
            <p className="text-xs text-[#57544e] dark:text-[#a39e94]">
              Pilih Simulasi untuk uji coba gratis, atau Kerja Nyata untuk membuat video .mp4 dan upload ke TikTok
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleReconnectAllMcp()}
            disabled={connectingId === 'all'}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
          >
            <RefreshCw className={`h-3 w-3 ${connectingId === 'all' ? 'animate-spin' : ''}`} aria-hidden="true" />
            Hubungkan Semua MCP
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() =>
              void patchConfig({
                executionMode: 'simulation',
                videoEngine: 'simulation',
                tiktokUploadEngine: 'simulation',
              })
            }
            className={`rounded-lg border p-3 text-left transition ${
              !isRealMode
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-[#f6f4ef] hover:border-[#b8b1a4] dark:border-[#2d2a26] dark:bg-[#111110]'
            }`}
          >
            <div className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Mode Simulasi Demo
            </div>
            <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94]">
              Menjalankan alur 3D & preview storyboard tanpa memakan kuota atau upload ke TikTok
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              void patchConfig({
                executionMode: 'live_api',
                platformMode: 'tiktok_only',
                videoEngine:
                  state.config.videoEngine === 'simulation'
                    ? readiness?.hasGeminiKey
                      ? 'google_veo_api'
                      : 'google_flow_browser'
                    : state.config.videoEngine,
                tiktokUploadEngine:
                  state.config.tiktokUploadEngine === 'simulation'
                    ? readiness?.hasTiktokToken
                      ? 'tiktok_open_api'
                      : 'tiktok_studio_browser'
                    : state.config.tiktokUploadEngine,
              })
            }
            className={`rounded-lg border p-3 text-left transition ${
              isRealMode
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-[#f6f4ef] hover:border-[#b8b1a4] dark:border-[#2d2a26] dark:bg-[#111110]'
            }`}
          >
            <div className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Mode Kerja Nyata (Google Flow / Veo ke TikTok)
            </div>
            <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94]">
              Render video .mp4 asli lalu kirim ke MCP TikTok Anda (tanpa hasil simulasi palsu)
            </p>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
          <label htmlFor="conn-platform-select" className="font-medium text-[#141413] dark:text-[#f4f2ed]">
            Tujuan Platform:
          </label>
          <select
            id="conn-platform-select"
            value={state.config.platformMode}
            onChange={(e) => void patchConfig({ platformMode: e.target.value as PlatformMode })}
            className="min-h-[34px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
          >
            <option value="tiktok_only">TikTok Dulu (Shopee Ditunda)</option>
            <option value="both">TikTok + Shopee (Keduanya)</option>
            <option value="shopee_only">Shopee Saja</option>
          </select>
        </div>
      </section>

      {/* 2. MCP GOOGLE FLOW (VIDEO MAKER) */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3.5 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#d94e28]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
                2. MCP Google Flow (Edit & Render Video MP4)
              </h2>
              <p className="text-xs text-[#57544e] dark:text-[#a39e94]">
                {flowMcp?.tools.length || 0} tool MCP aktif · Mode video saat ini: {state.config.videoEngine}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-mono ${
                flowMcp?.connected
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
              }`}
            >
              {flowMcp?.connected ? (
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              ) : (
                <XCircle className="h-3 w-3" aria-hidden="true" />
              )}
              {flowMcp?.connected ? 'MCP Terhubung' : 'Terputus'}
            </span>
            <button
              type="button"
              onClick={() => void handleReconnectMcp(flowMcp)}
              disabled={connectingId === 'google-flow-mcp'}
              className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
            >
              {connectingId === 'google-flow-mcp' ? 'Menyambung...' : 'Reconnect'}
            </button>
          </div>
        </div>

        {flowMcp?.lastError && (
          <div className="rounded bg-rose-500/10 px-3 py-2 text-xs font-mono text-rose-700 dark:text-rose-300">
            Error MCP: {flowMcp.lastError}
          </div>
        )}

        {/* Choose Google Flow Engine */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() =>
              void patchConfig({ executionMode: 'live_api', videoEngine: 'google_flow_browser' })
            }
            className={`rounded-md border p-3 text-left text-xs transition ${
              state.config.videoEngine === 'google_flow_browser'
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-[#f6f4ef] dark:border-[#2d2a26] dark:bg-[#111110]'
            }`}
          >
            <div className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Cara A: Chrome Google Flow Web (labs.google)
            </div>
            <p className="mt-0.5 text-[#57544e] dark:text-[#a39e94]">
              Pakai akun Google Flow Anda di Chrome. Klik Login Flow di bawah sekali saja.
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              void patchConfig({ executionMode: 'live_api', videoEngine: 'google_veo_api' })
            }
            className={`rounded-md border p-3 text-left text-xs transition ${
              state.config.videoEngine === 'google_veo_api'
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-[#f6f4ef] dark:border-[#2d2a26] dark:bg-[#111110]'
            }`}
          >
            <div className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Cara B: Google Veo API (Paling Stabil)
            </div>
            <p className="mt-0.5 text-[#57544e] dark:text-[#a39e94]">
              Render langsung via Gemini/Veo API Key tanpa membuka browser (9:16 720p MP4).
            </p>
          </button>
        </div>

        {/* Veo Key + Model */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 dark:border-[#2d2a26] dark:bg-[#111110]">
          <div className="sm:col-span-5">
            <label htmlFor="conn-gemini-key" className="block text-[11px] font-medium text-[#57544e] dark:text-[#a39e94] mb-1">
              Gemini / Veo API Key (Utama + Otak AI)
            </label>
            <input
              id="conn-gemini-key"
              type="password"
              placeholder="AIza..."
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              className="w-full min-h-[36px] rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
            />
          </div>
          <div className="sm:col-span-4">
            <label htmlFor="conn-veo-model" className="block text-[11px] font-medium text-[#57544e] dark:text-[#a39e94] mb-1">
              Model Google Veo
            </label>
            <select
              id="conn-veo-model"
              value={state.config.veoModel}
              onChange={(e) => void patchConfig({ veoModel: e.target.value as VeoModelId })}
              className="w-full min-h-[36px] rounded border border-[#e2ddd3] bg-white px-2 py-1 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
            >
              <option value="veo-3.1-fast-generate-001">veo-3.1-fast (Cepat)</option>
              <option value="veo-3.1-generate-001">veo-3.1 (Standar)</option>
              <option value="veo-2.0-generate-001">veo-2.0</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <button
              type="button"
              onClick={() => void handleSaveCredentials()}
              className="w-full min-h-[36px] rounded bg-[#141413] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2a2723] dark:bg-[#f4f2ed] dark:text-[#111110]"
            >
              {savedKeys ? 'Tersimpan' : 'Simpan Key'}
            </button>
          </div>
        </div>

        {/* Pool Akun Google Flow + Login Chrome */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Akun Google Flow Pool ({state.flowAccounts.length} Akun Rotasi)
            </span>
            <button
              type="button"
              onClick={() => void apiRequest('/api/flow-accounts/recharge', { method: 'POST' })}
              className="text-xs font-medium text-[#d94e28] hover:underline"
            >
              Reset Kredit Harian
            </button>
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-md border border-[#e2ddd3] dark:border-[#2d2a26]">
            {state.flowAccounts.map((acc) => {
              const prof = readiness?.flowProfiles.find((p) => p.id === acc.id);
              return (
                <div key={acc.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">{acc.label}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                          prof?.hasSession
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {prof?.hasSession ? 'Sudah Login' : 'Belum Login'}
                      </span>
                      <span className="font-mono text-[11px] text-[#57544e] dark:text-[#a39e94]">
                        {acc.usedToday}/{acc.dailyLimit}
                      </span>
                      {typeof acc.realCreditsRemaining === 'number' && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold ${
                            acc.realCreditsRemaining < 20
                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              : acc.realCreditsRemaining < 30
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {acc.realCreditsRemaining} kredit asli
                        </span>
                      )}
                      {acc.status === 'insufficient_credits' && (
                        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                          Kredit Habis · Ganti Akun
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#57544e] dark:text-[#a39e94] break-words">
                      {acc.email} · profil: <span className="font-mono">{prof?.id === 'flow-01' ? 'flow-01' : acc.profileDir || acc.id}</span>
                      {acc.creditResetLabel ? ` · ${acc.creditResetLabel}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {prof?.hasSession && (
                      <button
                        type="button"
                        disabled={connectingId === `credit-${acc.id}`}
                        onClick={() => void handleCheckFlowCredits(acc.id, acc.label)}
                        className="inline-flex min-h-[30px] items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2 py-1 text-[11px] font-medium text-[#57544e] hover:border-[#d94e28] hover:text-[#d94e28] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]"
                      >
                        {connectingId === `credit-${acc.id}` ? 'Cek...' : 'Cek Kredit'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleOpenBrowserLogin('flow', acc.id, acc.label)}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 py-1 text-[11px] font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
                    >
                      <LogIn className="h-3 w-3" aria-hidden="true" />
                      Login Flow
                    </button>
                    {prof?.hasSession && (
                      <button
                        type="button"
                        disabled={connectingId === `logout-flow-${acc.id}`}
                        onClick={() => void handleLogoutBrowser('flow', acc.id, acc.label)}
                        className="inline-flex min-h-[30px] items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                      >
                        <LogOut className="h-3 w-3" aria-hidden="true" />
                        {connectingId === `logout-flow-${acc.id}` ? '...' : 'Logout'}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Set API Key khusus ${acc.label}`}
                      onClick={() => {
                        const key = window.prompt(
                          `Gemini/Veo API Key khusus untuk ${acc.label} (kosongkan untuk pakai Key utama):`
                        );
                        if (key !== null) {
                          void apiRequest(`/api/flow-accounts/${acc.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ apiKey: key.trim() }),
                          }).then(loadReadiness);
                        }
                      }}
                      className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#e2ddd3] text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:text-[#a39e94]"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={acc.status === 'disabled' ? `Aktifkan ${acc.label}` : `Nonaktifkan ${acc.label}`}
                      onClick={() =>
                        void apiRequest(`/api/flow-accounts/${acc.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({
                            status: acc.status === 'disabled' ? 'active' : 'disabled',
                          }),
                        })
                      }
                      className="inline-flex h-8 w-8 items-center justify-center rounded text-[#57544e] hover:bg-[#efece5] dark:text-[#a39e94]"
                    >
                      <Power className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Hapus ${acc.label}`}
                      onClick={() => void handleDeleteFlowAccount(acc.id, acc.label)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded text-[#57544e] hover:text-rose-600 dark:text-[#a39e94]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <form onSubmit={(e) => void handleAddFlowAccount(e)} className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <input
              type="text"
              aria-label="Nama akun Flow baru"
              placeholder={`Flow Pool #0${state.flowAccounts.length + 1}`}
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              className="min-h-[34px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
            />
            <input
              type="email"
              aria-label="Email akun Flow"
              placeholder="email@gmail.com (opsional)"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              className="min-h-[34px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
            />
            <input
              type="password"
              aria-label="API Key opsional"
              placeholder="Key (opsional)"
              value={newApiKey}
              onChange={(e) => setNewApiKey(e.target.value)}
              className="min-h-[34px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs font-mono dark:border-[#2d2a26] dark:bg-[#111110]"
            />
            <input
              type="number"
              aria-label="Limit harian"
              min={1}
              max={500}
              value={newLimit}
              onChange={(e) => setNewLimit(Number(e.target.value))}
              className="min-h-[34px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs font-mono dark:border-[#2d2a26] dark:bg-[#111110]"
            />
            <button
              type="submit"
              className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded bg-[#d94e28] px-2.5 text-xs font-semibold text-white hover:bg-[#bf401e]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Tambah Akun
            </button>
          </form>
        </div>

        {/* Custom External Flow MCP Override */}
        <details className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 text-xs dark:border-[#2d2a26] dark:bg-[#111110]">
          <summary className="font-medium text-[#141413] dark:text-[#f4f2ed]">
            Pakai Command MCP Google Flow Eksternal Sendiri (Opsional / Lanjutan)
          </summary>
          <div className="mt-2.5 space-y-2">
            <label htmlFor="custom-flow-cmd" className="block text-[11px] text-[#57544e] dark:text-[#a39e94]">
              Command stdio MCP (misalnya: npx -y @paket/google-flow-mcp)
            </label>
            <input
              id="custom-flow-cmd"
              type="text"
              value={flowCmd}
              onChange={(e) => setFlowCmd(e.target.value)}
              className="w-full min-h-[34px] rounded border border-[#e2ddd3] bg-white px-2.5 py-1 font-mono text-xs dark:border-[#2d2a26] dark:bg-[#191816]"
            />
            <label htmlFor="custom-flow-env" className="block text-[11px] text-[#57544e] dark:text-[#a39e94]">
              Env JSON (opsional, misal {`{"FLOW_COOKIE":"..."}`})
            </label>
            <input
              id="custom-flow-env"
              type="text"
              placeholder='{"GOOGLE_API_KEY": "..."}'
              value={flowEnvJson}
              onChange={(e) => setFlowEnvJson(e.target.value)}
              className="w-full min-h-[34px] rounded border border-[#e2ddd3] bg-white px-2.5 py-1 font-mono text-xs dark:border-[#2d2a26] dark:bg-[#191816]"
            />
            <button
              type="button"
              onClick={() => void handleReconnectMcp(flowMcp, flowCmd, flowEnvJson)}
              className="min-h-[34px] rounded bg-[#d94e28] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e]"
            >
              Simpan & Sambungkan MCP Flow
            </button>
          </div>
        </details>
      </section>

      {/* 3. MCP TIKTOK (UPLOADER) */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3.5 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#d94e28]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
                3. Tujuan Pengiriman: Telegram (Utama) / MCP TikTok
              </h2>
              <p className="text-xs text-[#57544e] dark:text-[#a39e94]">
                Mode utama: {state.config.deliveryMode !== 'tiktok_auto' ? 'Kirim MP4 + Paket Caption & ID Keranjang ke Telegram' : `Legacy Upload TikTok (${state.config.tiktokUploadEngine})`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-mono ${
                tiktokMcp?.connected
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
              }`}
            >
              {tiktokMcp?.connected ? (
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              ) : (
                <XCircle className="h-3 w-3" aria-hidden="true" />
              )}
              {tiktokMcp?.connected ? 'MCP Terhubung' : 'Terputus'}
            </span>
            <button
              type="button"
              onClick={() => void handleReconnectMcp(tiktokMcp)}
              disabled={connectingId === 'affiliate-upload-mcp'}
              className="min-h-[30px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
            >
              {connectingId === 'affiliate-upload-mcp' ? 'Menyambung...' : 'Reconnect'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => void patchConfig({ deliveryMode: 'telegram' })}
            className={`rounded-md border p-3 text-left text-xs transition ${
              state.config.deliveryMode !== 'tiktok_auto'
                ? 'border-sky-600 bg-sky-500/10'
                : 'border-[#e2ddd3] bg-[#f6f4ef] dark:border-[#2d2a26] dark:bg-[#111110]'
            }`}
          >
            <div className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Mode Utama: Kirim Video Resolusi Maksimal ke Grup Telegram
            </div>
            <p className="mt-0.5 text-[#57544e] dark:text-[#a39e94]">
              Tidak auto-upload ke TikTok. MP4 + Caption + ID Keranjang Kuning dikirim ke grup Telegram tiap akun TikTok.
            </p>
          </button>

          <button
            type="button"
            onClick={() => void patchConfig({ deliveryMode: 'tiktok_auto' })}
            className={`rounded-md border p-3 text-left text-xs transition ${
              state.config.deliveryMode === 'tiktok_auto'
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-[#f6f4ef] dark:border-[#2d2a26] dark:bg-[#111110]'
            }`}
          >
            <div className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Mode Legacy: Upload Langsung ke TikTok Studio / Open API
            </div>
            <p className="mt-0.5 text-[#57544e] dark:text-[#a39e94]">
              Opsi lama: langsung upload MP4 ke Draft/Publish TikTok memakai metode di bawah.
            </p>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() =>
              void patchConfig({ executionMode: 'live_api', tiktokUploadEngine: 'tiktok_studio_browser' })
            }
            className={`rounded-md border p-3 text-left text-xs transition ${
              state.config.tiktokUploadEngine === 'tiktok_studio_browser'
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-[#f6f4ef] dark:border-[#2d2a26] dark:bg-[#111110]'
            }`}
          >
            <div className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Cara A: TikTok Studio Chrome (Tanpa Daftar Developer App)
            </div>
            <p className="mt-0.5 text-[#57544e] dark:text-[#a39e94]">
              Login TikTok Anda di Chrome sekali saja, lalu MCP mengupload MP4 ke Draft atau Post.
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              void patchConfig({ executionMode: 'live_api', tiktokUploadEngine: 'tiktok_open_api' })
            }
            className={`rounded-md border p-3 text-left text-xs transition ${
              state.config.tiktokUploadEngine === 'tiktok_open_api'
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-[#f6f4ef] dark:border-[#2d2a26] dark:bg-[#111110]'
            }`}
          >
            <div className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Cara B: TikTok Open API v2 (Pakai Access Token)
            </div>
            <p className="mt-0.5 text-[#57544e] dark:text-[#a39e94]">
              Upload resmi via API TikTok tanpa jendela browser (butuh OAuth Access Token).
            </p>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 dark:border-[#2d2a26] dark:bg-[#111110]">
          <div className="sm:col-span-5">
            <label htmlFor="conn-tiktok-token" className="block text-[11px] font-medium text-[#57544e] dark:text-[#a39e94] mb-1">
              TikTok Access Token (Khusus Cara B)
            </label>
            <input
              id="conn-tiktok-token"
              type="password"
              placeholder="act...."
              value={tiktokToken}
              onChange={(e) => setTiktokToken(e.target.value)}
              className="w-full min-h-[36px] rounded border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-mono dark:border-[#2d2a26] dark:bg-[#191816]"
            />
          </div>
          <div className="sm:col-span-4">
            <label htmlFor="conn-publish-mode" className="block text-[11px] font-medium text-[#57544e] dark:text-[#a39e94] mb-1">
              Setelah Upload di TikTok:
            </label>
            <select
              id="conn-publish-mode"
              value={state.config.tiktokPublishMode}
              onChange={(e) =>
                void patchConfig({ tiktokPublishMode: e.target.value as 'draft' | 'publish' })
              }
              className="w-full min-h-[36px] rounded border border-[#e2ddd3] bg-white px-2 py-1 text-xs dark:border-[#2d2a26] dark:bg-[#191816]"
            >
              <option value="draft">Simpan Draft (Aman + Tautkan Keranjang)</option>
              <option value="publish">Post Langsung (Publik)</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <button
              type="button"
              onClick={() => void handleSaveCredentials()}
              className="w-full min-h-[36px] rounded bg-[#141413] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2a2723] dark:bg-[#f4f2ed] dark:text-[#111110]"
            >
              Simpan Token
            </button>
          </div>
        </div>

        {/* TikTok Accounts */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {tiktokAccounts.map((acc) => {
            const prof = readiness?.tiktokProfiles.find((p) => p.id === acc.id);
            return (
              <div
                key={acc.id}
                className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 space-y-2 dark:border-[#2d2a26] dark:bg-[#111110]"
              >
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">{acc.handle}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                        prof?.hasSession
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-white text-[#57544e] dark:bg-[#191816] dark:text-[#a39e94]'
                      }`}
                    >
                      {prof?.hasSession ? 'Chrome Siap' : 'Belum Login'}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                        acc.telegramGroupLabel || acc.telegramChatId
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {acc.telegramGroupLabel ||
                        (acc.telegramChatId ? `TG ${acc.telegramChatId}` : 'Grup TG belum diset')}
                    </span>
                  </div>
                  <input
                    aria-label={`Aktifkan ${acc.handle}`}
                    type="checkbox"
                    checked={acc.enabled}
                    onChange={(e) =>
                      void apiRequest(`/api/upload-accounts/${acc.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ enabled: e.target.checked }),
                      })
                    }
                    className="h-4 w-4 accent-[#d94e28]"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleOpenBrowserLogin('tiktok', acc.id, acc.handle)}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded bg-[#d94e28] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#bf401e]"
                    >
                      <LogIn className="h-3 w-3" aria-hidden="true" />
                      Login Chrome TikTok
                    </button>
                    {prof?.hasSession && (
                      <button
                        type="button"
                        disabled={connectingId === `check-tiktok-${acc.id}`}
                        onClick={() => void handleCheckTiktokUsername(acc.id)}
                        className="inline-flex min-h-[30px] items-center gap-1 rounded border border-[#e2ddd3] bg-white px-2 py-1 text-[11px] font-medium text-[#141413] hover:border-[#d94e28] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${connectingId === `check-tiktok-${acc.id}` ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        Cek Username
                      </button>
                    )}
                    {prof?.hasSession && (
                      <button
                        type="button"
                        disabled={connectingId === `logout-tiktok-${acc.id}`}
                        onClick={() => void handleLogoutBrowser('tiktok', acc.id, acc.handle)}
                        className="inline-flex min-h-[30px] items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                      >
                        <LogOut className="h-3 w-3" aria-hidden="true" />
                        Logout
                      </button>
                    )}
                    {tiktokAccounts.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Hapus ${acc.handle}`}
                        onClick={() => void handleDeleteTiktokAccount(acc.id, acc.handle)}
                        className="inline-flex h-[30px] w-[30px] items-center justify-center rounded text-[#57544e] hover:text-rose-600 dark:text-[#a39e94]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-[#57544e] dark:text-[#a39e94]">
                    Delay {acc.minDelaySec}-{acc.maxDelaySec}s · {acc.uploadedToday} post
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <form onSubmit={(e) => void handleAddTiktokAccount(e)} className="flex flex-wrap gap-2">
          <input
            type="text"
            aria-label="Handle akun TikTok baru"
            placeholder="Tambah akun TikTok baru (mis. @toko.kedua)"
            value={newTiktokHandle}
            onChange={(e) => setNewTiktokHandle(e.target.value)}
            className="min-h-[34px] flex-1 min-w-[200px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
          />
          <button
            type="submit"
            className="inline-flex min-h-[34px] items-center gap-1 rounded border border-[#e2ddd3] bg-[#f6f4ef] px-3 text-xs font-semibold text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Tambah Akun TikTok
          </button>
        </form>

        {/* Pool Akun Telegram Multi-User */}
        <div className="pt-2 border-t border-[#e2ddd3] dark:border-[#2d2a26] space-y-2.5">
          <div className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
            Akun Telegram Multi-User (Chrome QR Web / Bot Token @BotFather)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(state.telegramAccounts ?? []).map((tg) => {
              const tgProf = readiness?.telegramProfiles?.find((p) => p.id === tg.id);
              const isBot = tg.authMode === 'bot_token';
              const ready = isBot ? Boolean(tg.botToken || tgProf?.hasBotToken) : Boolean(tgProf?.telegramLoggedIn);
              return (
                <div
                  key={tg.id}
                  className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 space-y-2 dark:border-[#2d2a26] dark:bg-[#111110]"
                >
                  <div className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">{tg.label}</span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-mono text-[#57544e] dark:bg-[#191816] dark:text-[#a39e94]">
                        {isBot ? 'Bot Token' : 'Chrome QR'}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                          ready
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {ready ? 'Siap' : isBot ? 'Isi Token' : 'Belum Scan QR'}
                      </span>
                    </div>
                    <input
                      aria-label={`Aktifkan ${tg.label}`}
                      type="checkbox"
                      checked={tg.enabled}
                      onChange={(e) =>
                        void apiRequest(`/api/telegram-accounts/${tg.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ enabled: e.target.checked }),
                        })
                      }
                      className="h-4 w-4 accent-[#d94e28]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      {!isBot && (
                        <button
                          type="button"
                          onClick={() => void handleOpenBrowserLogin('telegram', tg.id, tg.label)}
                          className="inline-flex min-h-[30px] items-center gap-1 rounded bg-[#d94e28] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#bf401e]"
                        >
                          <LogIn className="h-3 w-3" aria-hidden="true" />
                          Login Chrome Tele
                        </button>
                      )}
                      {!isBot && tgProf?.telegramLoggedIn && (
                        <button
                          type="button"
                          disabled={connectingId === `logout-telegram-${tg.id}`}
                          onClick={() => void handleLogoutBrowser('telegram', tg.id, tg.label)}
                          className="inline-flex min-h-[30px] items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                        >
                          <LogOut className="h-3 w-3" aria-hidden="true" />
                          Logout
                        </button>
                      )}
                      {(state.telegramAccounts ?? []).length > 1 && (
                        <button
                          type="button"
                          aria-label={`Hapus ${tg.label}`}
                          onClick={() => void handleDeleteTelegramAccount(tg.id, tg.label)}
                          className="inline-flex h-[30px] w-[30px] items-center justify-center rounded text-[#57544e] hover:text-rose-600 dark:text-[#a39e94]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-[#57544e] dark:text-[#a39e94]">
                      {tg.sentToday} terkirim
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <form onSubmit={(e) => void handleAddTelegramAccount(e)} className="flex flex-wrap gap-2">
            <input
              type="text"
              aria-label="Nama akun Telegram baru"
              placeholder="Tambah akun Telegram (mis. Tele Budi)"
              value={newTgLabel}
              onChange={(e) => setNewTgLabel(e.target.value)}
              className="min-h-[34px] flex-1 min-w-[160px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
            />
            <select
              aria-label="Mode akun Telegram baru"
              value={newTgMode}
              onChange={(e) => setNewTgMode(e.target.value as 'telegram_web' | 'bot_token')}
              className="min-h-[34px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
            >
              <option value="telegram_web">Chrome QR (Web)</option>
              <option value="bot_token">Bot Token (@BotFather)</option>
            </select>
            {newTgMode === 'bot_token' && (
              <input
                type="password"
                placeholder="Token Bot @BotFather"
                value={newTgToken}
                onChange={(e) => setNewTgToken(e.target.value)}
                className="min-h-[34px] flex-1 min-w-[180px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 text-xs font-mono dark:border-[#2d2a26] dark:bg-[#111110]"
              />
            )}
            <button
              type="submit"
              className="inline-flex min-h-[34px] items-center gap-1 rounded border border-[#e2ddd3] bg-[#f6f4ef] px-3 text-xs font-semibold text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Tambah Akun Tele
            </button>
          </form>
        </div>

        {/* Deferred Shopee Notice */}
        {shopeeAccounts.length > 0 && state.config.platformMode === 'tiktok_only' && (
          <div className="rounded-md border border-dashed border-[#d5cfc4] px-3 py-2 text-xs text-[#57544e] dark:border-[#2d2a26] dark:text-[#a39e94]">
            Lantai 2 Shopee ({shopeeAccounts.length} akun) sedang ditunda sesuai permintaan agar fokus upload ke TikTok dulu.
          </div>
        )}

        {/* Custom External TikTok MCP Override */}
        <details className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 text-xs dark:border-[#2d2a26] dark:bg-[#111110]">
          <summary className="font-medium text-[#141413] dark:text-[#f4f2ed]">
            Pakai Command MCP TikTok Eksternal Sendiri (Opsional / Lanjutan)
          </summary>
          <div className="mt-2.5 space-y-2">
            <label htmlFor="custom-tiktok-cmd" className="block text-[11px] text-[#57544e] dark:text-[#a39e94]">
              Command stdio MCP (misalnya: npx -y @paket/tiktok-mcp)
            </label>
            <input
              id="custom-tiktok-cmd"
              type="text"
              value={tiktokCmd}
              onChange={(e) => setTiktokCmd(e.target.value)}
              className="w-full min-h-[34px] rounded border border-[#e2ddd3] bg-white px-2.5 py-1 font-mono text-xs dark:border-[#2d2a26] dark:bg-[#191816]"
            />
            <label htmlFor="custom-tiktok-env" className="block text-[11px] text-[#57544e] dark:text-[#a39e94]">
              Env JSON (opsional, misal {`{"TIKTOK_ACCESS_TOKEN":"..."}`})
            </label>
            <input
              id="custom-tiktok-env"
              type="text"
              placeholder='{"TIKTOK_SESSION_ID": "..."}'
              value={tiktokEnvJson}
              onChange={(e) => setTiktokEnvJson(e.target.value)}
              className="w-full min-h-[34px] rounded border border-[#e2ddd3] bg-white px-2.5 py-1 font-mono text-xs dark:border-[#2d2a26] dark:bg-[#191816]"
            />
            <button
              type="button"
              onClick={() => void handleReconnectMcp(tiktokMcp, tiktokCmd, tiktokEnvJson)}
              className="min-h-[34px] rounded bg-[#d94e28] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e]"
            >
              Simpan & Sambungkan MCP TikTok
            </button>
          </div>
        </details>
      </section>
    </div>
  );
};
