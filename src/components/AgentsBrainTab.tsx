import React, { useState } from 'react';
import type { AgentId, ModelId, OfficeRuntimeState } from '../../shared/types';
import { MODEL_SPECS, estimateDailyProjection, formatIdr } from '../../shared/models';
import { apiRequest } from '../lib/api';
import { Check, Save } from 'lucide-react';

interface AgentsBrainTabProps {
  state: OfficeRuntimeState;
  focusedAgent: AgentId;
  onSelectAgent: (id: AgentId) => void;
}

export const AgentsBrainTab: React.FC<AgentsBrainTabProps> = ({
  state,
  focusedAgent,
  onSelectAgent,
}) => {
  const agent = state.agents[focusedAgent];
  const [promptDraft, setPromptDraft] = useState(agent.systemPrompt);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  React.useEffect(() => {
    setPromptDraft(state.agents[focusedAgent].systemPrompt);
  }, [focusedAgent, state.agents]);

  const agentModels: Record<AgentId, ModelId> = {
    analisis: state.agents.analisis.modelId,
    editor: state.agents.editor.modelId,
    upload: state.agents.upload.modelId,
    manajer: state.agents.manajer.modelId,
  };

  const projection = estimateDailyProjection(agentModels, state.config);

  const applyPreset = async (preset: 'hybrid' | 'all_flash' | 'all_sonnet' | 'all_pro') => {
    await apiRequest('/api/agents/preset', {
      method: 'POST',
      body: JSON.stringify({ preset }),
    });
  };

  const handleModelChange = async (agentId: AgentId, modelId: ModelId) => {
    await apiRequest(`/api/agents/${agentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ modelId }),
    });
  };

  const handleToggleSkill = async (skillId: string) => {
    const exists = agent.skillIds.includes(skillId);
    const nextSkills = exists
      ? agent.skillIds.filter((s) => s !== skillId)
      : [...agent.skillIds, skillId];
    await apiRequest(`/api/agents/${agent.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ skillIds: nextSkills }),
    });
  };

  const handleSavePrompt = async () => {
    setSaving(true);
    try {
      await apiRequest(`/api/agents/${agent.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ systemPrompt: promptDraft }),
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Architecture Presets (Varied Asymmetric Layout: Primary Hybrid Highlight + Secondary List) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
            Konfigurasi Otak Model AI
          </h2>
          <span className="text-xs text-[#57544e] dark:text-[#a39e94]">
            Pilih preset atau atur model per agen
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <button
            type="button"
            onClick={() => void applyPreset('hybrid')}
            className="lg:col-span-6 rounded-lg border-2 border-[#d94e28] bg-white p-4 text-left hover:bg-[#f6f4ef] dark:bg-[#191816] dark:hover:bg-[#22201d] transition"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
                Arsitektur Hybrid (Rekomendasi)
              </span>
              <span className="text-xs font-medium text-[#d94e28]">Efisien</span>
            </div>
            <p className="mt-1.5 text-xs text-[#57544e] dark:text-[#a39e94]">
              Claude 3.7 Sonnet hanya untuk Agen Editor (kepatuhan skill 12-panel), Gemini 2.5 Flash untuk Analisis, Upload, dan Manajer.
            </p>
          </button>

          <div className="lg:col-span-6 divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816]">
            <button
              type="button"
              onClick={() => void applyPreset('all_flash')}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-[#f6f4ef] dark:hover:bg-[#22201d]"
            >
              <span className="font-medium text-[#141413] dark:text-[#f4f2ed]">All Gemini Flash</span>
              <span className="font-mono text-[#57544e] dark:text-[#a39e94]">~$0.15 - $0.35 / hari</span>
            </button>
            <button
              type="button"
              onClick={() => void applyPreset('all_pro')}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-[#f6f4ef] dark:hover:bg-[#22201d]"
            >
              <span className="font-medium text-[#141413] dark:text-[#f4f2ed]">Gemini 2.5 Pro Core</span>
              <span className="font-mono text-[#57544e] dark:text-[#a39e94]">~$1.20 - $2.20 / hari</span>
            </button>
            <button
              type="button"
              onClick={() => void applyPreset('all_sonnet')}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs hover:bg-[#f6f4ef] dark:hover:bg-[#22201d]"
            >
              <span className="font-medium text-[#141413] dark:text-[#f4f2ed]">All Claude Sonnet</span>
              <span className="font-mono text-[#57544e] dark:text-[#a39e94]">~$2.50 - $4.50 / hari</span>
            </button>
          </div>
        </div>
      </section>

      {/* Per-Agent Editor */}
      <section className="space-y-4 rounded-lg border border-[#e2ddd3] bg-white p-4 sm:p-5 dark:border-[#2d2a26] dark:bg-[#191816]">
        <div className="flex flex-wrap gap-1.5 border-b border-[#e2ddd3] dark:border-[#2d2a26] pb-3">
          {(['analisis', 'editor', 'upload', 'manajer'] as AgentId[]).map((id) => {
            const ag = state.agents[id];
            const active = focusedAgent === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectAgent(id)}
                className={`inline-flex min-h-[36px] items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-[#d94e28] text-white'
                    : 'bg-[#f6f4ef] text-[#57544e] hover:text-[#141413] border border-[#e2ddd3] dark:bg-[#111110] dark:text-[#a39e94] dark:hover:text-[#f4f2ed] dark:border-[#2d2a26]'
                }`}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: active ? '#ffffff' : ag.accentColor }} />
                {ag.name}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="agent-model-select" className="block text-xs font-medium text-[#141413] dark:text-[#f4f2ed]">
              Model LLM untuk {agent.name}
            </label>
            <select
              id="agent-model-select"
              value={agent.modelId}
              onChange={(e) => void handleModelChange(agent.id, e.target.value as ModelId)}
              className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-2 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
            >
              {(Object.keys(MODEL_SPECS) as ModelId[]).map((mId) => (
                <option key={mId} value={mId}>
                  {MODEL_SPECS[mId].name} ({MODEL_SPECS[mId].badge})
                </option>
              ))}
            </select>
            <p className="text-xs text-[#57544e] dark:text-[#a39e94]">
              {MODEL_SPECS[agent.modelId].characteristics}
            </p>
          </div>

          <div className="divide-y divide-[#e2ddd3] dark:divide-[#2d2a26] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] dark:border-[#2d2a26] dark:bg-[#111110] text-xs">
            <div className="flex justify-between px-3 py-2">
              <span className="text-[#57544e] dark:text-[#a39e94]">Estimasi per Video</span>
              <span className="font-mono tabular-nums">
                {agent.tokenRangeMin.toLocaleString()} - {agent.tokenRangeMax.toLocaleString()} tok
              </span>
            </div>
            <div className="flex justify-between px-3 py-2">
              <span className="text-[#57544e] dark:text-[#a39e94]">Terpakai Hari Ini</span>
              <span className="font-mono tabular-nums">
                {agent.tokensUsedToday.toLocaleString()} tok
              </span>
            </div>
            <div className="flex justify-between px-3 py-2">
              <span className="text-[#57544e] dark:text-[#a39e94]">Context Aktif</span>
              <span className="font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                {agent.currentContextTokens.toLocaleString()} tok
              </span>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-[#141413] dark:text-[#f4f2ed]">Skill Terpasang</div>
          <div className="flex flex-wrap gap-2">
            {state.skills.map((sk) => {
              const attached = agent.skillIds.includes(sk.id);
              return (
                <button
                  key={sk.id}
                  type="button"
                  onClick={() => void handleToggleSkill(sk.id)}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition ${
                    attached
                      ? 'border-[#d94e28] bg-[#d94e28]/10 text-[#141413] font-medium dark:text-[#f4f2ed]'
                      : 'border-[#e2ddd3] bg-[#f6f4ef] text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
                  }`}
                >
                  {attached && <Check className="h-3.5 w-3.5 text-[#d94e28]" aria-hidden="true" />}
                  <span>{sk.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="agent-system-prompt" className="text-xs font-medium text-[#141413] dark:text-[#f4f2ed]">
              System Prompt
            </label>
            <button
              type="button"
              onClick={() => void handleSavePrompt()}
              disabled={saving}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#141413] px-3 py-1 text-xs font-semibold text-white hover:bg-[#2a2723] dark:bg-[#f4f2ed] dark:text-[#111110] dark:hover:bg-white transition"
            >
              <Save className="h-3 w-3" aria-hidden="true" />
              {saving ? 'Menyimpan...' : savedNotice ? 'Tersimpan' : 'Simpan Prompt'}
            </button>
          </div>
          <textarea
            id="agent-system-prompt"
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            rows={3}
            className="w-full rounded-md border border-[#e2ddd3] bg-[#f6f4ef] p-3 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
          />
        </div>

        <label
          htmlFor="toggle-auto-reset"
          className="flex items-center justify-between rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3.5 py-2.5 dark:border-[#2d2a26] dark:bg-[#111110]"
        >
          <div>
            <div className="text-xs font-medium text-[#141413] dark:text-[#f4f2ed]">
              Auto-Reset Memory Context Setelah 1 Video
            </div>
            <div className="text-xs text-[#57544e] dark:text-[#a39e94]">
              Mencegah pembengkakan context window saat menjalankan 30 video berurutan
            </div>
          </div>
          <input
            id="toggle-auto-reset"
            type="checkbox"
            checked={state.config.autoResetMemoryPerCycle}
            onChange={(e) =>
              void apiRequest('/api/config', {
                method: 'PATCH',
                body: JSON.stringify({ autoResetMemoryPerCycle: e.target.checked }),
              })
            }
            className="h-4 w-4 accent-[#d94e28]"
          />
        </label>
      </section>

      {/* Token & Cost Simulator */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
          Kalkulator Token & Biaya ({state.config.targetVideosPerDay} Video/Hari)
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg border border-[#e2ddd3] bg-white p-3.5 dark:border-[#2d2a26] dark:bg-[#191816]">
            <div className="flex justify-between mb-2">
              <label htmlFor="range-target-videos" className="text-[#57544e] dark:text-[#a39e94]">
                Target Video/Hari
              </label>
              <span className="font-mono font-semibold tabular-nums">
                {state.config.targetVideosPerDay} video
              </span>
            </div>
            <input
              id="range-target-videos"
              type="range"
              min={5}
              max={60}
              step={5}
              value={state.config.targetVideosPerDay}
              onChange={(e) =>
                void apiRequest('/api/config', {
                  method: 'PATCH',
                  body: JSON.stringify({ targetVideosPerDay: Number(e.target.value) }),
                })
              }
              className="w-full accent-[#d94e28]"
            />
          </div>

          <div className="rounded-lg border border-[#e2ddd3] bg-white p-3.5 dark:border-[#2d2a26] dark:bg-[#191816]">
            <div className="flex justify-between mb-2">
              <label htmlFor="range-retry-factor" className="text-[#57544e] dark:text-[#a39e94]">
                Faktor Retry Google Flow
              </label>
              <span className="font-mono font-semibold tabular-nums">
                {(1 + state.config.retryProbability).toFixed(2)}x ({projection.avgGenerationsPerDay} gen)
              </span>
            </div>
            <input
              id="range-retry-factor"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={state.config.retryProbability}
              onChange={(e) =>
                void apiRequest('/api/config', {
                  method: 'PATCH',
                  body: JSON.stringify({ retryProbability: Number(e.target.value) }),
                })
              }
              className="w-full accent-[#d94e28]"
            />
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-[#e2ddd3] bg-white dark:border-[#2d2a26] dark:bg-[#191816]">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#f6f4ef] text-[#57544e] border-b border-[#e2ddd3] dark:bg-[#111110] dark:text-[#a39e94] dark:border-[#2d2a26]">
              <tr>
                <th className="px-3.5 py-2.5 font-medium">Model Otak AI</th>
                <th className="px-3.5 py-2.5 font-medium">Biaya / Hari (30 Video)</th>
                <th className="px-3.5 py-2.5 font-medium">Biaya / Bulan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e2ddd3] dark:divide-[#2d2a26]">
              <tr>
                <td className="px-3.5 py-2.5 font-medium">Gemini 2.5 / 3 Flash</td>
                <td className="px-3.5 py-2.5 font-mono tabular-nums">~$0.15 - $0.35 (Rp2.5rb - 5.5rb)</td>
                <td className="px-3.5 py-2.5 font-mono tabular-nums">~$5 - $10</td>
              </tr>
              <tr>
                <td className="px-3.5 py-2.5 font-medium">Claude 3.5 / 3.7 Sonnet</td>
                <td className="px-3.5 py-2.5 font-mono tabular-nums">~$2.50 - $4.50 (Rp40rb - 72rb)</td>
                <td className="px-3.5 py-2.5 font-mono tabular-nums">~$75 - $135</td>
              </tr>
              <tr>
                <td className="px-3.5 py-2.5 font-medium">Gemini 2.5 Pro</td>
                <td className="px-3.5 py-2.5 font-mono tabular-nums">~$1.20 - $2.20 (Rp19rb - 35rb)</td>
                <td className="px-3.5 py-2.5 font-mono tabular-nums">~$35 - $65</td>
              </tr>
              <tr className="bg-[#d94e28]/10">
                <td className="px-3.5 py-2.5 font-semibold text-[#d94e28]">Konfigurasi Aktif</td>
                <td className="px-3.5 py-2.5 font-mono font-semibold tabular-nums">
                  ~${projection.minCostPerDayUsd.toFixed(2)} - ${projection.maxCostPerDayUsd.toFixed(2)} (
                  {formatIdr(projection.minCostPerDayIdr)} - {formatIdr(projection.maxCostPerDayIdr)})
                </td>
                <td className="px-3.5 py-2.5 font-mono font-semibold tabular-nums">
                  ~${projection.monthlyCostMinUsd.toFixed(0)} - ${projection.monthlyCostMaxUsd.toFixed(0)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
