import React from 'react';
import type { AgentId, OfficeRuntimeState, VideoJob, WorkerNodeId } from '../../shared/types';
import { MODEL_SPECS, formatIdr } from '../../shared/models';
import type { CameraFocusTarget } from './Office3DCanvas';
import { MessageSquare, Play } from 'lucide-react';

interface OverviewTabProps {
  state: OfficeRuntimeState;
  onFocusNode: (target: CameraFocusTarget) => void;
  onInspectJob: (job: VideoJob) => void;
  onPlayVideo: (job: VideoJob) => void;
  onChatWithWorker: (workerId: WorkerNodeId) => void;
}

const AGENT_FLOOR_LABEL: Record<AgentId, string> = {
  analisis: 'Lt. 1 TikTok',
  manajer: 'Lt. 1 TikTok',
  editor: 'Lt. 2 Shopee',
  upload: 'Lt. 2 Shopee',
};

export const OverviewTab: React.FC<OverviewTabProps> = ({
  state,
  onFocusNode,
  onInspectJob,
  onPlayVideo,
  onChatWithWorker,
}) => {
  const activeJob =
    state.jobs.find((j) => j.id === state.activeJobId) ?? state.jobs[0] ?? null;
  const completedJobs = state.jobs.filter((j) => j.status === 'completed' && j.storyboard.length > 0);
  const latestReminder = state.reminders.find((r) => !r.dismissed) ?? null;

  const avgTokensPerVideo =
    state.metrics.videosCompleted > 0
      ? Math.round(state.metrics.tokensTotal / state.metrics.videosCompleted)
      : 0;

  const currentContextSum = (Object.keys(state.agents) as AgentId[]).reduce(
    (sum, id) => sum + state.agents[id].currentContextTokens,
    0
  );

  // Determine current handoff step index (0..4) for active ticket track
  const stageIndex = !activeJob
    ? -1
    : activeJob.status === 'analyzing'
    ? 0
    : activeJob.status === 'scripting' ||
      activeJob.status === 'generating_video' ||
      activeJob.status === 'retrying_flow'
    ? 1
    : activeJob.status === 'uploading' || activeJob.status === 'waiting_delay'
    ? 2
    : activeJob.status === 'qa_reset'
    ? 3
    : 4;

  const stages = ['Analisis (Lt.1)', 'Editor & Flow (Lt.2)', 'Upload & Jitter', 'Manajer & Reset'];

  return (
    <div className="space-y-6">
      {/* Live Walking Reminder Callout */}
      {latestReminder && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#d94e28] bg-white px-4 py-3 dark:bg-[#191816]">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-[#d94e28]">
              {latestReminder.speakerName}: {latestReminder.title}
            </div>
            <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94] line-clamp-2">
              {latestReminder.message}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChatWithWorker(latestReminder.speakerId)}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-md bg-[#d94e28] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e] transition"
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            Ngobrol
          </button>
        </div>
      )}

      {/* 1. FOCAL ZONE: Active Ticket Pipeline & Floor Routing */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white p-4 sm:p-5 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-[#d94e28]">
              {activeJob
                ? `Tiket Aktif #${activeJob.cycleNumber} · Tujuan ${
                    activeJob.targetPlatform === 'tiktok' ? 'Lantai 1 TikTok' : 'Lantai 2 Shopee'
                  }`
                : 'Belum Ada Tiket Berjalan'}
            </div>
            <h2 className="mt-1 text-base font-semibold text-[#141413] dark:text-[#f4f2ed]">
              {activeJob ? activeJob.productName : 'Siap Memproduksi Video Affiliate 10 Detik'}
            </h2>
            {activeJob && (
              <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94]">
                {activeJob.category} · {formatIdr(activeJob.priceIdr)} · Komisi {activeJob.commissionPercent}%
              </p>
            )}
          </div>

          {activeJob && (
            <div className="flex items-center gap-2">
              {activeJob.storyboard.length > 0 && (
                <button
                  type="button"
                  onClick={() => onPlayVideo(activeJob)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-[#d94e28] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e] transition"
                >
                  <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                  Putar Hasil Video
                </button>
              )}
              <button
                type="button"
                onClick={() => onInspectJob(activeJob)}
                className="min-h-[36px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26]"
              >
                Inspeksi 12 Panel
              </button>
            </div>
          )}
        </div>

        {/* Handoff Stage Track */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
          {stages.map((label, idx) => {
            const done = stageIndex > idx || activeJob?.status === 'completed';
            const current = stageIndex === idx && activeJob?.status !== 'completed';
            return (
              <div
                key={label}
                className={`rounded-md border px-3 py-2 text-xs transition ${
                  current
                    ? 'border-[#d94e28] bg-[#d94e28]/10 text-[#141413] font-semibold dark:text-[#f4f2ed]'
                    : done
                    ? 'border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                    : 'border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94]'
                }`}
              >
                <div className="font-mono text-[11px] opacity-80">Tahap {idx + 1}</div>
                <div className="mt-0.5 truncate">{label}</div>
              </div>
            );
          })}
        </div>

        {!activeJob && (
          <p className="mt-3 text-xs text-[#57544e] dark:text-[#a39e94]">
            Klik <strong className="text-[#141413] dark:text-[#f4f2ed]">1 Tiket Video</strong> atau{' '}
            <strong className="text-[#141413] dark:text-[#f4f2ed]">Jalankan {state.config.targetVideosPerDay} Video</strong>{' '}
            di header atas untuk melihat pelemparan tiket antar lantai di kantor 3D.
          </p>
        )}
      </section>

      {/* 2. ASYMMETRIC SPLIT: Video Reel Queue + Specialist & Guard Ledger */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left (7 cols): Ready Video Results */}
        <section className="xl:col-span-7 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Hasil Video Siap Tonton ({completedJobs.length})
            </h3>
            <span className="text-xs text-[#57544e] dark:text-[#a39e94]">
              Format 9:16 · Unduh .webm
            </span>
          </div>

          {completedJobs.length > 0 ? (
            <div className="divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816]">
              {completedJobs.slice(0, 5).map((job) => (
                <div
                  key={job.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono tabular-nums text-[#57544e] dark:text-[#a39e94]">
                        #{job.cycleNumber}
                      </span>
                      <span className="font-semibold text-[#141413] dark:text-[#f4f2ed] truncate">
                        {job.productName}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#57544e] dark:text-[#a39e94] font-mono tabular-nums">
                      <span>{job.targetPlatform === 'tiktok' ? 'Lt.1 TikTok' : 'Lt.2 Shopee'}</span>
                      <span>·</span>
                      <span>{formatIdr(job.priceIdr)}</span>
                      <span>·</span>
                      <span>{job.tokens.total.toLocaleString()} tok</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onPlayVideo(job)}
                    className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-1.5 text-xs font-semibold text-[#141413] hover:bg-[#d94e28] hover:border-[#d94e28] hover:text-white dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#d94e28] dark:hover:border-[#d94e28] transition"
                  >
                    <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                    Putar
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-[#d5cfc4] bg-white p-5 text-xs text-[#57544e] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]">
              Belum ada video yang selesai dirender. Jalankan minimal 1 tiket video agar hasil preview 10 detik muncul di sini.
            </div>
          )}
        </section>

        {/* Right (5 cols): Live Staff & Bottleneck Ledger */}
        <section className="xl:col-span-5 space-y-2.5">
          <h3 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
            Spesialis & Penjaga Sistem
          </h3>

          <div className="divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816]">
            {(['analisis', 'editor', 'upload', 'manajer'] as AgentId[]).map((id) => {
              const ag = state.agents[id];
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onFocusNode(id)}
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-[#f6f4ef] dark:hover:bg-[#22201d] transition"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: ag.accentColor }}
                      />
                      <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                        {ag.name}
                      </span>
                      <span className="text-[11px] text-[#57544e] dark:text-[#a39e94]">
                        {AGENT_FLOOR_LABEL[id]}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-[#57544e] dark:text-[#a39e94]">
                      {ag.currentTask}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-[#57544e] dark:text-[#a39e94]">
                    {MODEL_SPECS[ag.modelId]?.name.replace('Gemini ', 'G').replace('Claude ', 'C')}
                  </span>
                </button>
              );
            })}

            <div className="px-3.5 py-2.5 text-xs space-y-1 bg-[#f6f4ef]/60 dark:bg-[#111110]/60">
              <div className="flex justify-between">
                <span className="text-[#57544e] dark:text-[#a39e94]">Context Window Aktif</span>
                <span className="font-mono tabular-nums font-medium">
                  {(currentContextSum / 1000).toFixed(1)}k ({state.metrics.memoryResetsCount}x reset)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#57544e] dark:text-[#a39e94]">Rata-rata Token / Video</span>
                <span className="font-mono tabular-nums font-medium">
                  {avgTokensPerVideo > 0 ? `${avgTokensPerVideo.toLocaleString()} tok` : '11k - 18k tok'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#57544e] dark:text-[#a39e94]">Rotasi Google Flow</span>
                <span className="font-mono tabular-nums font-medium">
                  {state.metrics.flowAccountRotations}x ({state.metrics.flowRetriesTotal} retry)
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* 3. CHRONOLOGICAL EVENT LOG */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
            Riwayat Handoff & MCP
          </h3>
          <span className="text-xs font-mono tabular-nums text-[#57544e] dark:text-[#a39e94]">
            {state.events.length} catatan
          </span>
        </div>
        <div className="max-h-52 overflow-y-auto divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816]">
          {state.events.slice(0, 25).map((evt) => (
            <div key={evt.id} className="flex items-start justify-between gap-3 px-3.5 py-2 text-xs">
              <div className="min-w-0">
                <div className="font-medium text-[#141413] dark:text-[#f4f2ed] truncate">
                  {evt.label}
                </div>
                {evt.detail && (
                  <div className="text-[#57544e] dark:text-[#a39e94] truncate">{evt.detail}</div>
                )}
              </div>
              <span className="shrink-0 font-mono tabular-nums text-[#57544e] dark:text-[#a39e94]">
                {new Date(evt.timestamp).toLocaleTimeString('id-ID')}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
