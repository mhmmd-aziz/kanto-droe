import React from 'react';
import type { AgentId, OfficeRuntimeState, VideoJob } from '../../shared/types';
import { formatIdr } from '../../shared/models';
import { CheckCircle2, Clock, Eye, Play, XCircle } from 'lucide-react';

interface QueueAnalyticsTabProps {
  state: OfficeRuntimeState;
  onInspectJob: (job: VideoJob) => void;
  onPlayVideo: (job: VideoJob) => void;
}

export const QueueAnalyticsTab: React.FC<QueueAnalyticsTabProps> = ({
  state,
  onInspectJob,
  onPlayVideo,
}) => {
  const { metrics, config } = state;
  const maxAgentTokens = Math.max(
    1,
    metrics.tokensByAgent.analisis,
    metrics.tokensByAgent.editor,
    metrics.tokensByAgent.upload,
    metrics.tokensByAgent.manajer
  );

  const avgCycleTokens =
    metrics.videosCompleted > 0
      ? Math.round(metrics.tokensTotal / metrics.videosCompleted)
      : 15000;
  const bloatedEstimate = Math.max(avgCycleTokens, metrics.peakContextWindowWithoutResetEstimate);

  return (
    <div className="space-y-6">
      {/* Decision-First Job History & Costs Table */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
            Antrean & Hasil Produksi ({state.jobs.length})
          </h2>
          <span className="text-xs font-mono tabular-nums text-[#57544e] dark:text-[#a39e94]">
            Total Biaya: ${metrics.costTotalUsd.toFixed(4)} ({formatIdr(Math.round(metrics.costTotalUsd * config.idrPerUsd))})
          </span>
        </div>

        {state.jobs.length > 0 ? (
          <div className="overflow-x-auto max-h-96 overflow-y-auto rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-[#f6f4ef] text-[#57544e] border-b border-[#e2ddd3] dark:bg-[#111110] dark:text-[#a39e94] dark:border-[#2d2a26]">
                <tr>
                  <th className="px-3.5 py-2.5 font-medium">Siklus</th>
                  <th className="px-3.5 py-2.5 font-medium">Produk & Lantai</th>
                  <th className="px-3.5 py-2.5 font-medium">Status</th>
                  <th className="px-3.5 py-2.5 font-medium">Token</th>
                  <th className="px-3.5 py-2.5 font-medium text-right">Hasil</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2ddd3] dark:divide-[#2d2a26]">
                {state.jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-[#f6f4ef]/60 dark:hover:bg-[#22201d]/60">
                    <td className="px-3.5 py-2.5 font-mono tabular-nums text-[#57544e] dark:text-[#a39e94]">
                      #{job.cycleNumber}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div className="font-medium text-[#141413] dark:text-[#f4f2ed] truncate max-w-[190px]">
                        {job.productName}
                      </div>
                      <div className="text-[11px] font-mono text-[#57544e] dark:text-[#a39e94]">
                        {job.targetPlatform === 'tiktok' ? 'Lt.1 TikTok' : 'Lt.2 Shopee'} · {job.durationSec || 10}s · {job.generationAttempts}x gen · {job.uploadDelaySec}s jitter
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div className="flex items-center gap-1.5 font-mono">
                        {job.status === 'completed' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        ) : job.status === 'failed' ? (
                          <XCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                        ) : (
                          <Clock className="h-3.5 w-3.5 text-[#d94e28]" aria-hidden="true" />
                        )}
                        <span>{job.status}</span>
                        <span className="text-[11px] font-bold tabular-nums text-[#d94e28]">
                          {job.progressPercent ?? (job.status === 'completed' ? 100 : 0)}%
                        </span>
                      </div>
                      {job.progressStageLabel && job.status !== 'completed' && (
                        <div className="mt-0.5 text-[11px] text-[#57544e] dark:text-[#a39e94] max-w-[200px] truncate">
                          {job.progressStageLabel}
                        </div>
                      )}
                      {job.errorMessage && (
                        <div className="mt-0.5 text-[11px] text-rose-600 dark:text-rose-400 max-w-[200px] truncate" title={job.errorMessage}>
                          {job.errorMessage}
                        </div>
                      )}
                      {job.uploadRemoteStatus && (
                        <div className="mt-0.5 text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                          {job.uploadRemoteStatus}
                        </div>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono tabular-nums">
                      {job.tokens.total.toLocaleString()}
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {job.storyboard.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onPlayVideo(job)}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded bg-[#d94e28] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#bf401e]"
                          >
                            <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" /> Video
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onInspectJob(job)}
                          className="inline-flex min-h-[30px] items-center gap-1 rounded border border-[#e2ddd3] px-2 py-1 text-[11px] text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:text-[#f4f2ed] dark:hover:bg-[#22201d]"
                        >
                          <Eye className="h-3 w-3" aria-hidden="true" /> Panel
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-[#d5cfc4] bg-white p-6 text-xs text-[#57544e] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]">
            Antrean produksi hari ini masih kosong. Jalankan <strong>1 Tiket Video</strong> atau batch harian di header untuk melihat log produksi dan rincian token.
          </div>
        )}
      </section>

      {/* Token Distribution & Memory Savings (Charts with Explicit Questions in Titles per antislop-ui) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3 dark:border-[#2d2a26] dark:bg-[#191816]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Agen mana yang mengonsumsi token terbanyak hari ini?
            </h3>
            <span className="font-mono text-xs tabular-nums text-[#57544e] dark:text-[#a39e94]">
              {metrics.tokensTotal.toLocaleString()} tok
            </span>
          </div>

          <div className="space-y-2.5">
            {(['analisis', 'editor', 'upload', 'manajer'] as AgentId[]).map((id) => {
              const ag = state.agents[id];
              const val = metrics.tokensByAgent[id];
              const pct = Math.round((val / maxAgentTokens) * 100);
              return (
                <div key={id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{ag.name}</span>
                    <span className="font-mono tabular-nums text-[#57544e] dark:text-[#a39e94]">
                      {val.toLocaleString()} tok ({ag.cyclesCompletedToday} siklus)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#efece5] dark:bg-[#2d2a26]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(val > 0 ? 3 : 0, pct)}%`,
                        backgroundColor: ag.accentColor,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3 dark:border-[#2d2a26] dark:bg-[#191816]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Seberapa besar bloat context dicegah oleh Memory Reset?
            </h3>
            <span className="font-mono text-xs tabular-nums text-[#d94e28]">
              {metrics.memoryResetsCount}x reset
            </span>
          </div>

          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <div className="flex justify-between">
                <span>Dengan Reset tiap 1 video</span>
                <span className="font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                  ~{avgCycleTokens.toLocaleString()} tok/request
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#efece5] dark:bg-[#2d2a26] overflow-hidden">
                <div
                  className="h-full bg-emerald-600 dark:bg-emerald-500 rounded-full"
                  style={{
                    width: `${Math.min(100, Math.round((avgCycleTokens / bloatedEstimate) * 100))}%`,
                  }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[#57544e] dark:text-[#a39e94]">
                <span>Tanpa Reset (akumulasi antar video)</span>
                <span className="font-mono tabular-nums">
                  ~{bloatedEstimate.toLocaleString()} tok
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#efece5] dark:bg-[#2d2a26] overflow-hidden">
                <div className="h-full bg-[#a39e94] dark:bg-[#57544e] rounded-full w-full" />
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
