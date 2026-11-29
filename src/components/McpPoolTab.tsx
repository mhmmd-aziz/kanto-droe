import React, { useState } from 'react';
import type { OfficeRuntimeState } from '../../shared/types';
import { apiRequest } from '../lib/api';
import { BatteryCharging, Plus, Power, RefreshCw, Trash2 } from 'lucide-react';

interface McpPoolTabProps {
  state: OfficeRuntimeState;
}

export const McpPoolTab: React.FC<McpPoolTabProps> = ({ state }) => {
  const [newLabel, setNewLabel] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newLimit, setNewLimit] = useState(8);

  const handleAddFlowAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    await apiRequest('/api/flow-accounts', {
      method: 'POST',
      body: JSON.stringify({
        label: newLabel.trim(),
        email: newEmail.trim() || undefined,
        dailyLimit: newLimit,
      }),
    });
    setNewLabel('');
    setNewEmail('');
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

        <div className="divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816] max-h-72 overflow-y-auto">
          {state.flowAccounts.map((acc) => {
            const pct = Math.min(100, Math.round((acc.usedToday / Math.max(1, acc.dailyLimit)) * 100));
            const dotClass =
              acc.status === 'active'
                ? 'bg-emerald-600 dark:bg-emerald-500'
                : acc.status === 'rate_limited' || acc.status === 'cooldown'
                ? 'bg-amber-500'
                : 'bg-rose-600';

            return (
              <div key={acc.id} className="p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                      <span className="font-semibold text-[#141413] dark:text-[#f4f2ed] truncate">
                        {acc.label}
                      </span>
                      <span className="font-mono text-[#57544e] dark:text-[#a39e94]">
                        {acc.status}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs font-mono text-[#57544e] dark:text-[#a39e94] truncate">
                      {acc.email} · {acc.rotationsToday}x rotasi
                      {acc.lastError ? ` · ${acc.lastError}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs font-mono tabular-nums text-[#141413] dark:text-[#f4f2ed] mr-1">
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
          className="grid grid-cols-1 sm:grid-cols-4 gap-2"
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
          {state.uploadAccounts.map((acc) => (
            <div
              key={acc.id}
              className="rounded-lg border border-[#e2ddd3] bg-white p-3.5 space-y-2.5 dark:border-[#2d2a26] dark:bg-[#191816]"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs">
                  <span className="font-mono uppercase text-[#57544e] dark:text-[#a39e94] mr-2">
                    {acc.platform}
                  </span>
                  <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                    {acc.handle}
                  </span>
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

              <div className="flex items-center justify-between gap-2 text-xs font-mono text-[#57544e] dark:text-[#a39e94]">
                <label htmlFor={`min-up-${acc.id}`} className="flex items-center gap-1">
                  Min
                  <input
                    id={`min-up-${acc.id}`}
                    type="number"
                    min={10}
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
                    min={30}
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
          ))}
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
