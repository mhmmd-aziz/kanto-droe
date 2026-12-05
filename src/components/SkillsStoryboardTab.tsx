import React, { useState } from 'react';
import type { OfficeRuntimeState, VideoJob } from '../../shared/types';
import { apiRequest } from '../lib/api';
import { Play, Save } from 'lucide-react';

interface SkillsStoryboardTabProps {
  state: OfficeRuntimeState;
  inspectedJob: VideoJob | null;
  onSelectJob: (job: VideoJob) => void;
  onPlayVideo: (job: VideoJob) => void;
}

export const SkillsStoryboardTab: React.FC<SkillsStoryboardTabProps> = ({
  state,
  inspectedJob,
  onSelectJob,
  onPlayVideo,
}) => {
  const [selectedSkillId, setSelectedSkillId] = useState(state.skills[0]?.id ?? '');
  const activeSkill = state.skills.find((s) => s.id === selectedSkillId) ?? state.skills[0];
  const [contentDraft, setContentDraft] = useState(activeSkill?.content ?? '');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  React.useEffect(() => {
    if (activeSkill) {
      setContentDraft(activeSkill.content);
    }
  }, [activeSkill?.id, activeSkill?.content]);

  const currentJob = inspectedJob ?? state.jobs[0] ?? null;

  const handleSaveSkill = async () => {
    if (!activeSkill) return;
    setSaving(true);
    try {
      await apiRequest(`/api/skills/${activeSkill.id}`, {
        method: 'PUT',
        body: JSON.stringify({ content: contentDraft }),
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Skill Editor */}
      <section className="space-y-3 rounded-lg border border-[#e2ddd3] bg-white p-4 sm:p-5 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
            Editor Skill Instruksi (SKILL.md)
          </h2>
          {activeSkill && (
            <button
              type="button"
              onClick={() => void handleSaveSkill()}
              disabled={saving}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#141413] px-3 py-1 text-xs font-semibold text-white hover:bg-[#2a2723] dark:bg-[#f4f2ed] dark:text-[#111110] dark:hover:bg-white transition"
            >
              <Save className="h-3 w-3" aria-hidden="true" />
              {saving ? 'Menyimpan...' : savedNotice ? 'Tersimpan' : 'Simpan Skill'}
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {state.skills.map((sk) => (
            <button
              key={sk.id}
              type="button"
              onClick={() => setSelectedSkillId(sk.id)}
              className={`min-h-[34px] rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                activeSkill?.id === sk.id
                  ? 'border-[#d94e28] bg-[#d94e28]/10 text-[#141413] font-semibold dark:text-[#f4f2ed]'
                  : 'border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
              }`}
            >
              {sk.name}
            </button>
          ))}
        </div>

        {activeSkill && (
          <>
            <p className="text-xs text-[#57544e] dark:text-[#a39e94]">{activeSkill.description}</p>
            <label htmlFor="skill-content-editor" className="sr-only">
              Isi markdown skill
            </label>
            <textarea
              id="skill-content-editor"
              value={contentDraft}
              onChange={(e) => setContentDraft(e.target.value)}
              rows={8}
              className="w-full rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed] leading-relaxed"
            />
          </>
        )}
      </section>

      {/* 12-Panel Storyboard Output */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
            Output 12-Panel & Line-by-Line Subtitle
          </h2>

          <div className="flex items-center gap-2">
            {currentJob && currentJob.storyboard.length > 0 && (
              <button
                type="button"
                onClick={() => onPlayVideo(currentJob)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#d94e28] px-3 py-1 text-xs font-semibold text-white hover:bg-[#bf401e] transition"
              >
                <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                Putar 10s
              </button>
            )}
            {state.jobs.length > 0 && (
              <>
                <label htmlFor="inspect-job-select" className="sr-only">
                  Pilih video untuk diperiksa
                </label>
                <select
                  id="inspect-job-select"
                  value={currentJob?.id ?? ''}
                  onChange={(e) => {
                    const found = state.jobs.find((j) => j.id === e.target.value);
                    if (found) onSelectJob(found);
                  }}
                  className="min-h-[34px] rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs text-[#141413] max-w-[220px] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed]"
                >
                  {state.jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      #{j.cycleNumber} · {j.productName.slice(0, 26)}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
        </div>

        {currentJob && currentJob.storyboard.length > 0 ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {currentJob.storyboard.map((panel) => (
                <div
                  key={panel.panel}
                  className="rounded-lg border border-[#e2ddd3] bg-white p-3 space-y-1.5 dark:border-[#2d2a26] dark:bg-[#191816]"
                >
                  <div className="flex items-center justify-between text-xs font-mono text-[#57544e] dark:text-[#a39e94]">
                    <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">
                      Panel {panel.panel}
                    </span>
                    <span>
                      {panel.timeRange} · {panel.camera}
                    </span>
                  </div>
                  <p className="text-xs text-[#57544e] dark:text-[#a39e94] leading-relaxed">
                    {panel.visualPrompt}
                  </p>
                  <div className="pt-1.5 border-t border-[#e2ddd3] dark:border-[#2d2a26] text-xs font-medium text-[#141413] dark:text-[#f4f2ed]">
                    "{panel.subtitleLine}"
                  </div>
                </div>
              ))}
            </div>

            {currentJob.promptCanvas1 && (
              <div className="rounded-lg border border-[#e2ddd3] bg-white p-3.5 text-xs space-y-1.5 dark:border-[#2d2a26] dark:bg-[#191816]">
                <div className="font-mono font-semibold text-[#d94e28]">
                  Canvas 1 · Prompt Video Anti-Grid ({currentJob.skillUsed || '10s'})
                </div>
                <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] text-[#141413] dark:text-[#f4f2ed]">
                  {currentJob.promptCanvas1}
                </pre>
              </div>
            )}

            {currentJob.caption && (
              <div className="rounded-lg border border-[#e2ddd3] bg-white p-3.5 text-xs space-y-1 dark:border-[#2d2a26] dark:bg-[#191816]">
                <div className="font-mono text-[#57544e] dark:text-[#a39e94]">
                  Canvas 2 · Judul, Caption & Hashtag ({currentJob.uploadAccountUsed})
                </div>
                {currentJob.videoTitle && (
                  <div className="font-semibold text-[#141413] dark:text-[#f4f2ed]">{currentJob.videoTitle}</div>
                )}
                <p className="text-[#141413] dark:text-[#f4f2ed]">{currentJob.caption}</p>
                <div className="text-[#57544e] dark:text-[#a39e94] font-mono">
                  {currentJob.hashtags.join(' ')}
                </div>
              </div>
            )}

            {currentJob.logs.length > 0 && (
              <div className="rounded-lg border border-[#e2ddd3] bg-[#f6f4ef] p-3.5 space-y-1 text-xs font-mono dark:border-[#2d2a26] dark:bg-[#111110]">
                <div className="text-[#57544e] dark:text-[#a39e94] mb-1">
                  Log Siklus #{currentJob.cycleNumber}
                </div>
                {currentJob.logs.map((l, idx) => (
                  <div key={idx} className="text-[#141413] dark:text-[#f4f2ed]">
                    <span className="text-[#d94e28]">[{l.agent}]</span> {l.message}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-[#d5cfc4] bg-white p-6 text-xs text-[#57544e] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94]">
            Belum ada storyboard 12-panel yang dihasilkan. Tekan <strong>1 Tiket Video</strong> di header untuk meracik storyboard dan subtitle pertama.
          </div>
        )}
      </section>
    </div>
  );
};
