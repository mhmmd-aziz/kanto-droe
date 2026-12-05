import React from 'react';
import type { OfficeRuntimeState } from '../../shared/types';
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
  const activeJob =
    state.jobs.find((j) => j.id === state.activeJobId) ?? state.jobs[0] ?? null;
  const liveBatchPct =
    state.batchProgressPercent ??
    activeJob?.progressPercent ??
    0;
  const batchTotal = state.activeBatchTotal ?? 0;
  const batchDone = state.activeBatchProcessed ?? 0;
  const connectedMcpCount = state.mcpServers.filter((s) => s.connected).length;
  const isRealMode =
    config.videoEngine !== 'simulation' || config.tiktokUploadEngine !== 'simulation';
  const isSimpleMode = (config.uiExperienceMode ?? 'simple') !== 'pro';

  const handleToggleExperience = () => {
    void apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({ uiExperienceMode: isSimpleMode ? 'pro' : 'simple' }),
    });
  };

  return (
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#e2ddd3] bg-white px-4 sm:px-5 py-2.5 dark:border-[#2d2a26] dark:bg-[#191816]">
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
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold ${
                  isRunningBatch
                    ? 'bg-[#d94e28]/15 text-[#d94e28]'
                    : isRealMode
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-[#efece5] text-[#57544e] dark:bg-[#22201d] dark:text-[#a39e94]'
                }`}
              >
                {isRunningBatch
                  ? `OTOMATIS JALAN · ${liveBatchPct}%${batchTotal > 1 ? ` (${Math.min(batchDone + 1, batchTotal)}/${batchTotal})` : ''}`
                  : isRealMode
                  ? 'MODE ASLI'
                  : 'SIMULASI'}
              </span>
            </div>
            <p className="text-[11px] text-[#57544e] dark:text-[#a39e94] hidden md:block">
              {isSimpleMode
                ? wsConnected
                  ? 'Riset Produk TikTok → Video AI → Keranjang Kuning'
                  : 'Menghubungkan ke studio...'
                : `${wsConnected ? 'Server Aktif' : 'Terputus'} · MCP ${connectedMcpCount}/${state.mcpServers.length} · ${
                    config.platformMode === 'tiktok_only' ? 'Fokus TikTok' : 'TikTok + Shopee'
                  }`}
            </p>
          </div>
        </div>

        <nav
          aria-label="Mode Tampilan Kantor"
          className="flex items-center rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-0.5 dark:border-[#2d2a26] dark:bg-[#111110]"
        >
          {(
            [
              ['3d', isSimpleMode ? 'Rumah 3D' : '3D'],
              ['split', isSimpleMode ? 'Dashboard' : 'Split'],
              ['admin', isSimpleMode ? 'Panel Penuh' : 'Admin'],
            ] as Array<[ViewMode, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChangeViewMode(mode)}
              aria-current={viewMode === mode ? 'page' : undefined}
              className={`min-h-[32px] rounded px-2.5 py-1 text-xs font-medium transition ${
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

      {/* Compact Telemetry */}
      <div className="hidden xl:flex items-center divide-x divide-[#e2ddd3] dark:divide-[#2d2a26] text-xs">
        <div className="px-4 first:pl-0">
          <div className="text-[#57544e] dark:text-[#a39e94]">Video Hari Ini</div>
          <div className="font-mono font-semibold tabular-nums text-[#141413] dark:text-[#f4f2ed]">
            {metrics.videosCompleted} / {config.targetVideosPerDay}
            {isRunningBatch && (
              <span className="ml-2 text-[#d94e28]">{liveBatchPct}%</span>
            )}
          </div>
        </div>
        {!isSimpleMode && (
          <div className="px-4 last:pr-0">
            <div className="text-[#57544e] dark:text-[#a39e94]">MCP Flow & TikTok</div>
            <div className="font-mono font-semibold tabular-nums text-[#141413] dark:text-[#f4f2ed]">
              {connectedMcpCount}/{state.mcpServers.length} Terhubung
            </div>
          </div>
        )}
      </div>

      {/* Clear Action Controls */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleToggleExperience}
          title={
            isSimpleMode
              ? 'Beralih ke Mode Pro untuk melihat semua pengaturan teknis'
              : 'Kembali ke tampilan Simpel yang ramah pemula'
          }
          className={`inline-flex min-h-[34px] items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
            isSimpleMode
              ? 'border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
              : 'border-[#d94e28]/50 bg-[#d94e28]/10 text-[#d94e28]'
          }`}
        >
          {isSimpleMode ? 'Mode: Simpel' : 'Mode: Pro'}
        </button>

        {!isSimpleMode && (
          <button
            type="button"
            onClick={() => void apiRequest('/api/batch/single', { method: 'POST' })}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-white px-3 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] transition"
          >
            <Play className="h-3 w-3" aria-hidden="true" />
            1 Video
          </button>
        )}

        {!isRunningBatch ? (
          <button
            type="button"
            onClick={() =>
              void apiRequest(isSimpleMode ? '/api/batch/single' : '/api/batch/start', {
                method: 'POST',
                body: isSimpleMode ? undefined : JSON.stringify({ count: config.targetVideosPerDay }),
              })
            }
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#d94e28] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#bf401e] transition"
          >
            <Play className="h-3 w-3 fill-current" aria-hidden="true" />
            {isSimpleMode ? 'Buat 1 Video Otomatis' : `Jalankan ${config.targetVideosPerDay}`}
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
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-amber-600/40 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-800 dark:text-amber-300"
            >
              {isPaused ? <Play className="h-3 w-3" aria-hidden="true" /> : <Pause className="h-3 w-3" aria-hidden="true" />}
              {isPaused ? 'Lanjut' : 'Jeda'}
            </button>
            <button
              type="button"
              onClick={() => void apiRequest('/api/batch/stop', { method: 'POST' })}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-rose-600/40 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-300"
            >
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              Stop
            </button>
          </>
        )}

        {!isSimpleMode && (
          <button
            type="button"
            aria-label="Reset kuota harian"
            onClick={() => void apiRequest('/api/batch/reset-day', { method: 'POST' })}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#e2ddd3] bg-white text-[#57544e] hover:bg-[#efece5] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#a39e94] dark:hover:text-[#f4f2ed] transition"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Ganti ke tema putih' : 'Ganti ke tema gelap'}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] transition"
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
