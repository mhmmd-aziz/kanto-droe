import React, { useEffect, useRef, useState } from 'react';
import type { OfficeRuntimeState, WorkerNodeId } from '../../shared/types';
import { apiRequest } from '../lib/api';
import { Check, MessageSquare, Pause, Play, Send, ShoppingBag, Square } from 'lucide-react';

interface WorkerChatTabProps {
  state: OfficeRuntimeState;
  selectedWorkerId: WorkerNodeId;
  onSelectWorker: (id: WorkerNodeId) => void;
}

interface RosterGroup {
  groupTitle: string;
  members: Array<{ id: WorkerNodeId; name: string; role: string }>;
}

const ROSTER_GROUPS: RosterGroup[] = [
  {
    groupTitle: 'Petugas Pengingat Keliling',
    members: [
      { id: 'reminder-floor1', name: 'Kiki (Pengingat Lt.1)', role: 'Patroli Lt.1 & Tangga' },
      { id: 'reminder-floor2', name: 'Bima (Pengingat Lt.2)', role: 'Patroli Lt.2 & Flow' },
    ],
  },
  {
    groupTitle: 'Lantai 1 : Tim TikTok (4 Pekerja)',
    members: [
      { id: 'tiktok-analisis', name: 'Raka', role: 'Analisis' },
      { id: 'tiktok-editor', name: 'Nadia', role: 'Editor + Skill' },
      { id: 'tiktok-upload', name: 'Bagas', role: 'Upload' },
      { id: 'tiktok-manajer', name: 'Sinta', role: 'Manajer' },
    ],
  },
  {
    groupTitle: 'Lantai 2 : Tim Shopee (4 Pekerja)',
    members: [
      { id: 'shopee-analisis', name: 'Damar', role: 'Analisis' },
      { id: 'shopee-editor', name: 'Tara', role: 'Editor + Skill' },
      { id: 'shopee-upload', name: 'Fajar', role: 'Upload' },
      { id: 'shopee-manajer', name: 'Laras', role: 'Manajer' },
    ],
  },
];

function renderChatMessageText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*\n]+\*\*)/g);
  return parts.map((part, idx) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={idx} className="font-semibold">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

function getQuickPromptsForWorker(workerId: WorkerNodeId): string[] {
  if (workerId.endsWith('-analisis')) {
    return [
      'Edit 5 produk teratas dan upload ada keranjangnya',
      'Riset ulang produk Etalase TikTok',
      'Produk mana yang komisinya paling bagus?',
      'Proses sekarang berapa persen?',
    ];
  }
  if (workerId.endsWith('-editor')) {
    return [
      'Edit 5 produk teratas dan upload ada keranjangnya',
      'Edit 3 produk teratas pakai Flow 10 detik',
      'Skill & prompt video terakhir apa?',
      'Proses sekarang berapa persen?',
    ];
  }
  if (workerId.endsWith('-upload')) {
    return [
      'Edit 5 produk teratas dan upload ada keranjangnya',
      'Apakah keranjang kuning terakhir tertaut?',
      'Aktifkan mode cepat',
      'Proses sekarang berapa persen?',
    ];
  }
  if (workerId.endsWith('-manajer')) {
    return [
      'Edit 5 produk teratas dan upload ada keranjangnya',
      'Edit 3 produk teratas + keranjang',
      'Proses sekarang berapa persen?',
      'Ringkas status 4 video terakhir',
    ];
  }
  return [
    'Edit 5 produk teratas dan upload ada keranjangnya',
    'Apa masalah atau pengingat aktif sekarang?',
    'Cek status login Google Flow & TikTok',
    'Proses sekarang berapa persen?',
  ];
}

export const WorkerChatTab: React.FC<WorkerChatTabProps> = ({
  state,
  selectedWorkerId,
  onSelectWorker,
}) => {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);

  const messages = state.chatHistory[selectedWorkerId] ?? [];
  const activeReminders = state.reminders.filter((r) => !r.dismissed);

  const quickPrompts = getQuickPromptsForWorker(selectedWorkerId);
  const selectedMember =
    ROSTER_GROUPS.flatMap((g) => g.members).find((m) => m.id === selectedWorkerId) ??
    ROSTER_GROUPS[0].members[0];

  useEffect(() => {
    const el = chatListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, selectedWorkerId]);

  const sendMessage = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setSendError(null);
    setDraft('');
    try {
      await apiRequest('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ workerId: selectedWorkerId, message: trimmed }),
      });
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Gagal mengirim pesan');
    } finally {
      setSending(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(draft);
  };

  const activeJob =
    state.jobs.find((j) => j.id === state.activeJobId) ?? state.jobs[0] ?? null;
  const activeJobPct = !activeJob
    ? 0
    : typeof activeJob.progressPercent === 'number'
    ? activeJob.progressPercent
    : activeJob.status === 'completed'
    ? 100
    : 0;
  const batchTotal = state.activeBatchTotal ?? 0;
  const batchProcessed = state.activeBatchProcessed ?? 0;
  const batchPct = state.batchProgressPercent ?? activeJobPct;

  return (
    <div className="space-y-4">
      {/* LIVE REALTIME PERCENTAGE PROGRESS MONITOR */}
      {(state.isRunningBatch || activeJob) && (
        <section className="rounded-lg border border-[#e2ddd3] bg-white p-3.5 space-y-2.5 dark:border-[#2d2a26] dark:bg-[#191816]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span
                className={`h-2 w-2 rounded-full ${
                  state.isRunningBatch
                    ? state.isPaused
                      ? 'bg-amber-500'
                      : 'bg-[#d94e28] animate-pulse'
                    : activeJob?.status === 'failed'
                    ? 'bg-rose-500'
                    : 'bg-emerald-500'
                }`}
              />
              <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                {state.isRunningBatch
                  ? state.isPaused
                    ? 'Proses Dijeda'
                    : batchTotal > 1
                    ? `Batch ${Math.min(batchProcessed + 1, batchTotal)}/${batchTotal} Produk Berjalan`
                    : 'Sedang Berjalan Otomatis'
                  : activeJob?.status === 'failed'
                  ? `Terhenti pada Video #${activeJob.cycleNumber}`
                  : `Terakhir Selesai (#${activeJob?.cycleNumber})`}
              </span>
              {activeJob && (
                <span className="rounded bg-[#efece5] px-1.5 py-0.5 text-[10px] font-mono text-[#57544e] dark:bg-[#22201d] dark:text-[#a39e94]">
                  {activeJob.durationSec || state.config.videoDurationSec || 10}s Flow
                </span>
              )}
              {activeJob?.yellowBasketStatus === 'attached' && (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <ShoppingBag className="h-2.5 w-2.5" aria-hidden="true" />
                  Keranjang Tertaut
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="rounded bg-[#d94e28] px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-white">
                {batchTotal > 1 && state.isRunningBatch ? `${batchPct}%` : `${activeJobPct}%`}
              </span>
              {state.isRunningBatch && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void apiRequest(state.isPaused ? '/api/batch/resume' : '/api/batch/pause', {
                        method: 'POST',
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border border-amber-600/40 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300"
                  >
                    {state.isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                    {state.isPaused ? 'Lanjut' : 'Jeda'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void apiRequest('/api/batch/stop', { method: 'POST' })}
                    className="inline-flex items-center gap-1 rounded border border-rose-600/40 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    Stop
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            {batchTotal > 1 && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[#57544e] dark:text-[#a39e94]">
                  <span className="truncate">{state.batchStatusLabel || `Progres batch ${batchProcessed}/${batchTotal} produk`}</span>
                  <span className="font-mono font-semibold tabular-nums text-[#d94e28]">{batchPct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#efece5] dark:bg-[#2d2a26]">
                  <div
                    className="h-full rounded-full bg-[#d94e28] transition-all duration-300"
                    style={{ width: `${Math.max(state.isRunningBatch ? 3 : 0, Math.min(100, batchPct))}%` }}
                  />
                </div>
              </div>
            )}

            {activeJob && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[#141413] dark:text-[#f4f2ed] truncate">
                    #{activeJob.cycleNumber} {activeJob.productName} ·{' '}
                    <span className="text-[#57544e] dark:text-[#a39e94]">
                      {activeJob.progressStageLabel || activeJob.status}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono font-semibold tabular-nums text-[#141413] dark:text-[#f4f2ed]">
                    {activeJobPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#efece5] dark:bg-[#2d2a26]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      activeJob.status === 'failed'
                        ? 'bg-rose-600'
                        : activeJob.status === 'completed'
                        ? 'bg-emerald-600'
                        : 'bg-[#d94e28]'
                    }`}
                    style={{ width: `${Math.max(activeJob.status === 'queued' ? 3 : 0, Math.min(100, activeJobPct))}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 1. Direct Worker Roster & Chat FIRST so users can command agents immediately */}
      <section className="rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816] overflow-clip">
        {/* Select Worker to Chat */}
        <div className="border-b border-[#e2ddd3] p-4 space-y-3 dark:border-[#2d2a26]">
          <div className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
            Pilih Pekerja atau Petugas Pengingat untuk Ngobrol
          </div>
          <div className="space-y-2.5">
            {ROSTER_GROUPS.map((grp) => (
              <div key={grp.groupTitle} className="space-y-1">
                <div className="text-[11px] font-medium text-[#57544e] dark:text-[#a39e94]">
                  {grp.groupTitle}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {grp.members.map((m) => {
                    const active = selectedWorkerId === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onSelectWorker(m.id)}
                        className={`min-h-[34px] rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                          active
                            ? 'border-[#d94e28] bg-[#d94e28] text-white'
                            : 'border-[#e2ddd3] bg-[#f6f4ef] text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed] dark:hover:bg-[#22201d]'
                        }`}
                      >
                        {m.name} · <span className="opacity-80">{m.role}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Conversation Thread */}
        <div className="flex flex-col h-72 sm:h-80 bg-[#f6f4ef] dark:bg-[#111110]">
          <div className="border-b border-[#e2ddd3] bg-white px-4 py-2 text-xs flex items-center justify-between dark:border-[#2d2a26] dark:bg-[#191816]">
            <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Obrolan dengan {selectedMember.name} ({selectedMember.role})
            </span>
            <span className="font-mono text-[11px] text-[#57544e] dark:text-[#a39e94]">
              {state.config.executionMode === 'live_api' ? 'Live LLM' : 'Studio Engine'}
            </span>
          </div>

          <div ref={chatListRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-2.5">
            {messages.length === 0 ? (
              <div className="text-xs text-[#57544e] dark:text-[#a39e94] space-y-2">
                <p>
                  Belum ada percakapan dengan <strong>{selectedMember.name}</strong>. Perintah langsung misalnya: <em>"edit 5 produk teratas dan upload ada keranjangnya"</em> atau tanyakan progres persen (%).
                </p>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.sender === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-[85%] rounded-lg px-3 py-2 text-xs leading-relaxed ${
                      msg.sender === 'user'
                        ? 'bg-[#d94e28] text-white'
                        : 'border border-[#e2ddd3] bg-white text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]'
                    }`}
                  >
                    <p className="whitespace-pre-line">{renderChatMessageText(msg.text)}</p>
                    {msg.actionExecuted && (
                      <div className="mt-1.5 border-t border-[#e2ddd3] pt-1 text-[11px] font-mono text-emerald-700 dark:border-[#2d2a26] dark:text-emerald-400">
                        Aksi dijalankan: {msg.actionExecuted}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Quick Prompts + Input Form */}
        <div className="border-t border-[#e2ddd3] bg-white p-3 space-y-2.5 dark:border-[#2d2a26] dark:bg-[#191816]">
          <div className="flex flex-wrap gap-1.5">
            {quickPrompts.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => void sendMessage(q)}
                className="rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1 text-xs text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26]"
              >
                {q}
              </button>
            ))}
          </div>

          {sendError && (
            <div className="text-xs text-rose-600 dark:text-rose-400">{sendError}</div>
          )}

          <form onSubmit={handleFormSubmit} className="flex items-center gap-2">
            <label htmlFor="worker-chat-input" className="sr-only">
              Kirim pesan ke {selectedMember.name}
            </label>
            <input
              id="worker-chat-input"
              type="text"
              placeholder={`Tanya atau beri perintah ke ${selectedMember.name}...`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="flex-1 min-h-[40px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-2 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-[#d94e28] px-4 py-2 text-xs font-semibold text-white hover:bg-[#bf401e] disabled:opacity-50 transition"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              {sending ? 'Kirim...' : 'Kirim'}
            </button>
          </form>
        </div>
      </section>

      {/* 2. Active Walking Reminders Box */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
            Pengingat Aktif dari Petugas Keliling ({activeReminders.length})
          </h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                void apiRequest('/api/reminders/trigger', {
                  method: 'POST',
                  body: JSON.stringify({ floor: 'tiktok' }),
                })
              }
              className="min-h-[30px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
            >
              Patroli Lt.1
            </button>
            <button
              type="button"
              onClick={() =>
                void apiRequest('/api/reminders/trigger', {
                  method: 'POST',
                  body: JSON.stringify({ floor: 'shopee' }),
                })
              }
              className="min-h-[30px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
            >
              Patroli Lt.2
            </button>
          </div>
        </div>

        {activeReminders.length > 0 ? (
          <div className="max-h-44 overflow-y-auto overscroll-contain divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816]">
            {activeReminders.slice(0, 4).map((rem) => (
              <div key={rem.id} className="p-3.5 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        rem.severity === 'warn' ? 'bg-amber-500' : 'bg-[#d94e28]'
                      }`}
                    />
                    <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                      {rem.title}
                    </span>
                    <span className="text-[#57544e] dark:text-[#a39e94]">
                      oleh {rem.speakerName}
                    </span>
                  </div>
                  <p className="text-xs text-[#57544e] dark:text-[#a39e94]">{rem.message}</p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {rem.suggestedAction && (
                    <button
                      type="button"
                      onClick={() =>
                        void apiRequest(rem.suggestedAction!.endpoint, {
                          method: 'POST',
                          body: rem.suggestedAction!.body
                            ? JSON.stringify(rem.suggestedAction!.body)
                            : undefined,
                        })
                      }
                      className="min-h-[32px] rounded-md bg-[#d94e28] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#bf401e]"
                    >
                      {rem.suggestedAction.label}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectWorker(rem.speakerId)}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed]"
                  >
                    <MessageSquare className="h-3 w-3" aria-hidden="true" />
                    Ngobrol
                  </button>
                  <button
                    type="button"
                    aria-label={`Tandai selesai: ${rem.title}`}
                    onClick={() => void apiRequest(`/api/reminders/${rem.id}/dismiss`, { method: 'POST' })}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#e2ddd3] text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-[#d5cfc4] bg-white p-4 text-xs text-[#57544e] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]">
            Tidak ada pengingat yang belum ditindaklanjuti. Tekan <strong>Patroli Lt.1</strong> atau <strong>Patroli Lt.2</strong> untuk meminta laporan keliling baru.
          </div>
        )}
      </section>
    </div>
  );
};
