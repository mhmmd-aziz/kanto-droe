import React from 'react';
import type { OfficeRuntimeState } from '../../shared/types';
import { formatIdr } from '../../shared/models';
import { apiRequest } from '../lib/api';
import type { StudioTheme, ViewMode } from '../App';
import {
  Menu,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Square,
  Sun,
} from 'lucide-react';

interface TopCommandBarProps {
  state: OfficeRuntimeState;
  wsConnected: boolean;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  theme: StudioTheme;
  onToggleTheme: () => void;
  onOpenMobileNav?: () => void;
}

export const TopCommandBar: React.FC<TopCommandBarProps> = ({
  state,
  wsConnected,
  viewMode,
  onChangeViewMode,
  theme,
  onToggleTheme,
  onOpenMobileNav,
}) => {
  const { metrics, config, isRunningBatch, isPaused } = state;
  const totalFlowRemaining = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status === 'active' ? Math.max(0, a.dailyLimit - a.usedToday) : 0),
    0
  );
  const totalFlowLimit = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status !== 'disabled' ? a.dailyLimit : 0),
    0
  );
  const costIdr = Math.round(metrics.costTotalUsd * config.idrPerUsd);

  const handleSpeedChange = async (speed: 1 | 5 | 20 | 60) => {
    await apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({ simSpeed: speed }),
    });
  };

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e2ddd3] bg-white px-4 sm:px-5 py-2.5 dark:border-[#2d2a26] dark:bg-[#191816]">
      <div className="flex items-center gap-3">
        {viewMode === 'admin' && onOpenMobileNav && (
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Buka menu navigasi admin"
            className="inline-flex md:hidden h-10 w-10 items-center justify-center rounded-md border border-[#e2ddd3] text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:text-[#f4f2ed] dark:hover:bg-[#22201d]"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>
        )}

        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[#141413] text-[#f6f4ef] dark:bg-[#f4f2ed] dark:text-[#111110] font-display text-xs font-bold">
            KA
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
                KANTOR AI
              </h1>
              <span className="inline-flex items-center gap-1.5 text-xs text-[#57544e] dark:text-[#a39e94]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    wsConnected ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-rose-600'
                  }`}
                />
                {wsConnected ? 'Terhubung' : 'Terputus'}
              </span>
            </div>
            <p className="text-xs text-[#57544e] dark:text-[#a39e94] hidden lg:block">
              Lantai 1 TikTok Studio · Lantai 2 Shopee Studio
            </p>
          </div>
        </div>

        {/* Workspace Switcher */}
        <nav
          aria-label="Mode Tampilan Kantor"
          className="flex items-center rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-0.5 dark:border-[#2d2a26] dark:bg-[#111110]"
        >
          {(
            [
              ['3d', '3D'],
              ['split', 'Split'],
              ['admin', 'Admin'],
            ] as Array<[ViewMode, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChangeViewMode(mode)}
              aria-current={viewMode === mode ? 'page' : undefined}
              className={`min-h-[34px] rounded px-2.5 py-1 text-xs font-medium transition ${
                viewMode === mode
                  ? 'bg-white text-[#141413] shadow-xs dark:bg-[#2a2723] dark:text-[#f4f2ed]'
                  : 'text-[#57544e] hover:text-[#141413] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>

      {/* Real-time Operational Telemetry */}
      <div className="hidden xl:flex items-center divide-x divide-[#e2ddd3] dark:divide-[#2d2a26] text-xs">
        <div className="px-4 first:pl-0">
          <div className="text-[#57544e] dark:text-[#a39e94]">Target Hari Ini</div>
          <div className="font-mono font-semibold tabular-nums text-[#141413] dark:text-[#f4f2ed]">
            {metrics.videosCompleted} / {config.targetVideosPerDay} video
          </div>
        </div>
        <div className="px-4">
          <div className="text-[#57544e] dark:text-[#a39e94]">Token LLM</div>
          <div className="font-mono font-semibold tabular-nums text-[#141413] dark:text-[#f4f2ed]">
            {(metrics.tokensTotal / 1000).toFixed(1)}k
          </div>
        </div>
        <div className="px-4">
          <div className="text-[#57544e] dark:text-[#a39e94]">Biaya</div>
          <div className="font-mono font-semibold tabular-nums text-[#141413] dark:text-[#f4f2ed]">
            ${metrics.costTotalUsd.toFixed(3)}{' '}
            <span className="text-[#57544e] dark:text-[#a39e94] font-normal">
              ({formatIdr(costIdr)})
            </span>
          </div>
        </div>
        <div className="px-4 last:pr-0">
          <div className="text-[#57544e] dark:text-[#a39e94]">Flow Pool</div>
          <div className="font-mono font-semibold tabular-nums text-[#141413] dark:text-[#f4f2ed]">
            {totalFlowRemaining} / {totalFlowLimit}
          </div>
        </div>
      </div>

      {/* Action Controls */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Kecepatan simulasi"
          className="flex items-center rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-0.5 dark:border-[#2d2a26] dark:bg-[#111110]"
        >
          {([1, 5, 20, 60] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => void handleSpeedChange(sp)}
              className={`min-h-[32px] rounded px-2 py-1 text-xs font-mono tabular-nums transition ${
                config.simSpeed === sp
                  ? 'bg-white text-[#141413] font-semibold dark:bg-[#2a2723] dark:text-[#f4f2ed]'
                  : 'text-[#57544e] hover:text-[#141413] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
              }`}
            >
              {sp}x
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void apiRequest('/api/batch/single', { method: 'POST' })}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-white px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] transition"
        >
          <Play className="h-3 w-3" aria-hidden="true" />
          1 Tiket Video
        </button>

        {!isRunningBatch ? (
          <button
            type="button"
            onClick={() =>
              void apiRequest('/api/batch/start', {
                method: 'POST',
                body: JSON.stringify({ count: config.targetVideosPerDay }),
              })
            }
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-[#d94e28] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e] transition"
          >
            <Play className="h-3 w-3 fill-current" aria-hidden="true" />
            Jalankan {config.targetVideosPerDay} Video
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() =>
                void apiRequest(isPaused ? '/api/batch/resume' : '/api/batch/pause', {
                  method: 'POST',
                })
              }
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-amber-600/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300"
            >
              {isPaused ? (
                <Play className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Pause className="h-3 w-3" aria-hidden="true" />
              )}
              {isPaused ? 'Lanjutkan' : 'Jeda'}
            </button>
            <button
              type="button"
              onClick={() => void apiRequest('/api/batch/stop', { method: 'POST' })}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-rose-600/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-300"
            >
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              Hentikan
            </button>
          </>
        )}

        <button
          type="button"
          aria-label="Reset kuota harian"
          onClick={() => void apiRequest('/api/batch/reset-day', { method: 'POST' })}
          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#e2ddd3] bg-white text-[#57544e] hover:bg-[#efece5] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#a39e94] dark:hover:text-[#f4f2ed] transition"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Ganti ke tema putih' : 'Ganti ke tema gelap'}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] transition"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span className="hidden sm:inline">Putih</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-[#57544e]" aria-hidden="true" />
              <span className="hidden sm:inline">Gelap</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
};
