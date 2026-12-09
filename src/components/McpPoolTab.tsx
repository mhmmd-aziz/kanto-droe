import React, { useEffect, useState } from 'react';
import type { OfficeRuntimeState } from '../../shared/types';
import { apiRequest } from '../lib/api';
import { BatteryCharging, KeyRound, LogIn, Plus, Power, RefreshCw, Trash2 } from 'lucide-react';

interface McpPoolTabProps {
  state: OfficeRuntimeState;
}

interface ReadinessProfiles {
  flowProfiles: Array<{ id: string; hasSession: boolean; hasApiKey: boolean }>;
  tiktokProfiles: Array<{ id: string; hasSession: boolean; hasToken: boolean }>;
}

export const McpPoolTab: React.FC<McpPoolTabProps> = ({ state }) => {
  const [newLabel, setNewLabel] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newLimit, setNewLimit] = useState(100);
  const [newApiKey, setNewApiKey] = useState('');
  const [profiles, setProfiles] = useState<ReadinessProfiles | null>(null);
  const [browserMsg, setBrowserMsg] = useState<string | null>(null);

  const loadProfiles = () => {
    void apiRequest<ReadinessProfiles>('/api/readiness').then(setProfiles).catch(() => {});
  };

  useEffect(() => {
    loadProfiles();
  }, [state.flowAccounts.length, state.uploadAccounts.length]);

  const handleOpenBrowserLogin = async (kind: 'flow' | 'tiktok', accountId: string, label: string) => {
    setBrowserMsg(null);
    try {
      const res = await apiRequest<{ browserName: string; url: string }>('/api/browser/login', {
        method: 'POST',
        body: JSON.stringify({ kind, accountId }),
      });
      setBrowserMsg(
        `Jendela ${res.browserName} terbuka untuk login ${label} (${res.url}). Silakan login manual lalu tutup jendela Chrome setelah selesai.`
      );
      setTimeout(loadProfiles, 4000);
    } catch (err) {
      setBrowserMsg(err instanceof Error ? err.message : 'Gagal membuka Chrome');
    }
  };

  const handleAddFlowAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    await apiRequest('/api/flow-accounts', {
      method: 'POST',
      body: JSON.stringify({
        label: newLabel.trim(),
        email: newEmail.trim() || undefined,
        dailyLimit: newLimit,
        apiKey: newApiKey.trim() || undefined,
      }),
    });
    setNewLabel('');
    setNewEmail('');
    setNewApiKey('');
    loadProfiles();
  };

  const totalRemaining = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status === 'active' ? Math.max(0, a.dailyLimit - a.usedToday) : 0),
    0
  );
  const totalLimit = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status !== 'disabled' ? a.dailyLimit : 0),
    0
  );

  return (
    <div className="space-y-6">
      {/* Google Flow Pool */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Google Flow Pool ({state.flowAccounts.length} Akun · Sisa {totalRemaining}/{totalLimit})
            </h2>
            <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94]">
              Auto-rotasi akun saat MCP mendeteksi insufficient_credits atau rate_limit_exceeded
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void apiRequest('/api/flow-accounts/rotate', {
                  method: 'POST',
                  body: JSON.stringify({ reason: 'Simulasi rate_limit_exceeded via Admin' }),
                })
              }
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] transition"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Test Rotasi
            </button>
            <button
              type="button"
              onClick={() => void apiRequest('/api/flow-accounts/recharge', { method: 'POST' })}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#d94e28] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#bf401e] transition"
            >
              <BatteryCharging className="h-3.5 w-3.5" aria-hidden="true" />
              Isi Ulang Kredit
            </button>
          </div>
        </div>

        {browserMsg && (
          <div className="rounded-md border border-[#d94e28] bg-white px-3.5 py-2.5 text-xs text-[#141413] dark:bg-[#191816] dark:text-[#f4f2ed]">
            {browserMsg}
          </div>
        )}

        <div className="divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816] max-h-80 overflow-y-auto">
          {state.flowAccounts.map((acc) => {
            const pct = Math.min(100, Math.round((acc.usedToday / Math.max(1, acc.dailyLimit)) * 100));
            const dotClass =
              acc.status === 'active'
                ? 'bg-emerald-600 dark:bg-emerald-500'
                : acc.status === 'rate_limited' || acc.status === 'cooldown'
                ? 'bg-amber-500'
                : 'bg-rose-600';
            const prof = profiles?.flowProfiles.find((p) => p.id === acc.id);

            return (
              <div key={acc.id} className="p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                      <span className="font-semibold text-[#141413] dark:text-[#f4f2ed] truncate">
                        {acc.label}
                      </span>
                      <span className="font-mono text-[#57544e] dark:text-[#a39e94]">
                        {acc.status}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                          prof?.hasSession
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-[#efece5] text-[#57544e] dark:bg-[#22201d] dark:text-[#a39e94]'
                        }`}
                      >
                        {prof?.hasSession ? 'Chrome Flow Siap' : 'Belum Login Chrome'}
                      </span>
                      {(prof?.hasApiKey || Boolean(acc.apiKey)) && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-mono text-emerald-700 dark:text-emerald-300">
                          Key Khusus Ada
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-[#57544e] dark:text-[#a39e94] truncate">
                      {acc.email} · {acc.rotationsToday}x rotasi
                      {acc.lastError ? ` · ${acc.lastError}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleOpenBrowserLogin('flow', acc.id, acc.label)}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 py-1 text-[11px] font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
                    >
                      <LogIn className="h-3 w-3" aria-hidden="true" />
                      Login Flow
                    </button>
                    <button
                      type="button"
                      title="Set Gemini/Veo API Key khusus untuk pool ini"
                      onClick={() => {
                        const key = window.prompt(
                          `Masukkan Gemini / Veo API Key khusus untuk ${acc.label} (kosongkan untuk pakai Key utama):`
                        );
                        if (key !== null) {
                          void apiRequest(`/api/flow-accounts/${acc.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ apiKey: key.trim() }),
                          }).then(loadProfiles);
                        }
                      }}
                      className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#e2ddd3] text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]"
                      aria-label={`Atur API Key ${acc.label}`}
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <span className="text-xs font-mono tabular-nums text-[#141413] dark:text-[#f4f2ed] mx-1">
                      {acc.usedToday}/{acc.dailyLimit}
                    </span>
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
                      className="inline-flex h-8 w-8 items-center justify-center rounded text-[#57544e] hover:bg-[#efece5] hover:text-[#141413] dark:text-[#a39e94] dark:hover:bg-[#22201d] dark:hover:text-[#f4f2ed]"
                    >
                      <Power className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Hapus ${acc.label}`}
                      onClick={() =>
                        void apiRequest(`/api/flow-accounts/${acc.id}`, { method: 'DELETE' })
                      }
                      className="inline-flex h-8 w-8 items-center justify-center rounded text-[#57544e] hover:bg-rose-500/10 hover:text-rose-600 dark:text-[#a39e94] dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#efece5] dark:bg-[#2d2a26]">
                  <div
                    className={`h-full transition-all ${
                      acc.status === 'active' ? 'bg-[#d94e28]' : 'bg-rose-500'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>

        <form
          onSubmit={(e) => void handleAddFlowAccount(e)}
          className="grid grid-cols-1 sm:grid-cols-5 gap-2"
        >
          <div>
            <label htmlFor="new-flow-label" className="sr-only">
              Nama akun pool baru
            </label>
            <input
              id="new-flow-label"
              type="text"
              placeholder="Nama pool (mis. Pool #08)"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1.5 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
            />
          </div>
          <div>
            <label htmlFor="new-flow-email" className="sr-only">
              Email akun Google Flow
            </label>
            <input
              id="new-flow-email"
              type="email"
              placeholder="email@domain.com"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1.5 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
            />
          </div>
          <div>
            <label htmlFor="new-flow-apikey" className="sr-only">
              API Key Gemini khusus opsional
            </label>
            <input
              id="new-flow-apikey"
              type="password"
              placeholder="AIza... (opsional)"
              value={newApiKey}
              onChange={(e) => setNewApiKey(e.target.value)}
              className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1.5 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
            />
          </div>
          <div>
            <label htmlFor="new-flow-limit" className="sr-only">
              Batas kredit harian
            </label>
            <input
              id="new-flow-limit"
              type="number"
              min={1}
              max={50}
              value={newLimit}
              onChange={(e) => setNewLimit(Number(e.target.value))}
              className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1.5 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
            />
          </div>
          <button
            type="submit"
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-1.5 text-xs font-semibold text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] transition"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Tambah Pool
          </button>
        </form>
      </section>

      {/* Anti-Shadowban Upload Pool */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Anti-Shadowban Upload Pool (Lantai 1 TikTok & Lantai 2 Shopee)
            </h2>
            <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94]">
              Random delay jitter mencegah 30 video di-upload bersamaan
            </p>
          </div>
          <label htmlFor="toggle-jitter" className="flex items-center gap-2 text-xs font-medium">
            <input
              id="toggle-jitter"
              type="checkbox"
              checked={state.config.antiShadowbanEnabled}
              onChange={(e) =>
                void apiRequest('/api/config', {
                  method: 'PATCH',
                  body: JSON.stringify({ antiShadowbanEnabled: e.target.checked }),
                })
              }
              className="h-4 w-4 accent-[#d94e28]"
            />
            Jitter Aktif
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {state.uploadAccounts.map((acc) => {
            const ttProf = profiles?.tiktokProfiles.find((p) => p.id === acc.id);
            const isShopeeDeferred =
              acc.platform === 'shopee' && state.config.platformMode === 'tiktok_only';

            return (
              <div
                key={acc.id}
                className={`rounded-lg border border-[#e2ddd3] bg-white p-3.5 space-y-2.5 dark:border-[#2d2a26] dark:bg-[#191816] ${
                  isShopeeDeferred ? 'opacity-65' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="text-xs flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono uppercase text-[#57544e] dark:text-[#a39e94]">
                      {acc.platform}
                    </span>
                    <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                      {acc.handle}
                    </span>
                    {isShopeeDeferred && (
                      <span className="rounded bg-[#efece5] px-1.5 py-0.5 text-[10px] font-mono text-[#57544e] dark:bg-[#22201d] dark:text-[#a39e94]">
                        Ditunda (TikTok Dulu)
                      </span>
                    )}
                    {acc.platform === 'tiktok' && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                          ttProf?.hasSession
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-[#efece5] text-[#57544e] dark:bg-[#22201d] dark:text-[#a39e94]'
                        }`}
                      >
                        {ttProf?.hasSession ? 'Chrome Siap' : 'Belum Login'}
                      </span>
                    )}
                    {acc.platform === 'tiktok' && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                          acc.telegramGroupLabel || acc.telegramChatId
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {acc.telegramGroupLabel ||
                          (acc.telegramChatId ? `TG ${acc.telegramChatId}` : 'TG Belum Set')}
                      </span>
                    )}
                  </div>
                  <label htmlFor={`enable-up-${acc.id}`} className="sr-only">
                    Aktifkan akun {acc.handle}
                  </label>
                  <input
                    id={`enable-up-${acc.id}`}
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

                {acc.platform === 'tiktok' && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => void handleOpenBrowserLogin('tiktok', acc.id, acc.handle)}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded border border-[#e2ddd3] bg-[#f6f4ef] px-2 py-0.5 font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
                    >
                      <LogIn className="h-3 w-3" aria-hidden="true" />
                      Login Chrome TikTok
                    </button>
                    <label htmlFor={`mode-up-${acc.id}`} className="sr-only">
                      Mode posting {acc.handle}
                    </label>
                    <select
                      id={`mode-up-${acc.id}`}
                      value={acc.publishMode || state.config.tiktokPublishMode}
                      onChange={(e) =>
                        void apiRequest(`/api/upload-accounts/${acc.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ publishMode: e.target.value }),
                        })
                      }
                      className="min-h-[28px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-1.5 py-0.5 text-[11px] text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
                    >
                      <option value="draft">Draft</option>
                      <option value="publish">Post Langsung</option>
                    </select>
                    {(state.telegramGroups ?? []).length > 0 && (
                      <select
                        aria-label={`Grup Telegram untuk ${acc.handle}`}
                        value={acc.telegramGroupId || ''}
                        onChange={(e) => {
                          const g = (state.telegramGroups ?? []).find((x) => x.id === e.target.value);
                          void apiRequest(`/api/upload-accounts/${acc.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify(
                              g
                                ? {
                                    telegramGroupId: g.id,
                                    telegramChatId: g.chatId,
                                    telegramTopicId: g.topicId,
                                    telegramGroupLabel: g.label,
                                  }
                                : {
                                    telegramGroupId: '',
                                    telegramChatId: '',
                                    telegramTopicId: '',
                                    telegramGroupLabel: '',
                                  }
                            ),
                          });
                        }}
                        className="min-h-[28px] max-w-[160px] rounded border border-[#e2ddd3] bg-[#f6f4ef] px-1.5 py-0.5 text-[11px] text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
                      >
                        <option value="">-- Grup Telegram --</option>
                        {(state.telegramGroups ?? []).map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-xs font-mono text-[#57544e] dark:text-[#a39e94]">
                  <label htmlFor={`min-up-${acc.id}`} className="flex items-center gap-1">
                    Min
                    <input
                      id={`min-up-${acc.id}`}
                      type="number"
                      min={5}
                      max={1200}
                      value={acc.minDelaySec}
                      onChange={(e) =>
                        void apiRequest(`/api/upload-accounts/${acc.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ minDelaySec: Number(e.target.value) }),
                        })
                      }
                      className="w-14 rounded border border-[#e2ddd3] bg-[#f6f4ef] px-1.5 py-1 text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
                    />
                    s
                  </label>
                  <label htmlFor={`max-up-${acc.id}`} className="flex items-center gap-1">
                    Max
                    <input
                      id={`max-up-${acc.id}`}
                      type="number"
                      min={10}
                      max={3600}
                      value={acc.maxDelaySec}
                      onChange={(e) =>
                        void apiRequest(`/api/upload-accounts/${acc.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ maxDelaySec: Number(e.target.value) }),
                        })
                      }
                      className="w-14 rounded border border-[#e2ddd3] bg-[#f6f4ef] px-1.5 py-1 text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
                    />
                    s
                  </label>
                  <span className="tabular-nums text-[#141413] dark:text-[#f4f2ed]">
                    {acc.uploadedToday} post
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* MCP Servers */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
          Server MCP Terhubung ({state.mcpServers.length})
        </h2>
        <div className="divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816]">
          {state.mcpServers.map((srv) => (
            <div key={srv.id} className="p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
                  {srv.name}
                </span>
                <span className="text-xs font-mono tabular-nums text-[#57544e] dark:text-[#a39e94]">
                  {srv.callsToday} panggilan · {srv.avgLatencyMs}ms
                </span>
              </div>
              <div className="text-xs font-mono text-[#57544e] dark:text-[#a39e94] truncate">
                {srv.command}
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {srv.tools.map((t) => (
                  <code
                    key={t.name}
                    className="rounded bg-[#f6f4ef] border border-[#e2ddd3] px-1.5 py-0.5 text-[11px] text-[#141413] dark:bg-[#111110] dark:border-[#2d2a26] dark:text-[#f4f2ed]"
                    title={t.description}
                  >
                    {t.name}
                  </code>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
