import React, { useEffect, useState } from 'react';
import type { OfficeRuntimeState } from '../../shared/types';
import { apiRequest } from '../lib/api';
import { Check, Copy, Send } from 'lucide-react';

interface OrchestrationTabProps {
  state: OfficeRuntimeState;
}

interface BlueprintsResponse {
  claudeDesktopConfig: Record<string, unknown>;
  langGraphPython: string;
  n8nWorkflow: Record<string, unknown>;
}

export const OrchestrationTab: React.FC<OrchestrationTabProps> = ({ state }) => {
  const [blueprints, setBlueprints] = useState<BlueprintsResponse | null>(null);
  const [activeBlueprint, setActiveBlueprint] = useState<'claude' | 'langgraph' | 'n8n'>('langgraph');
  const [copied, setCopied] = useState(false);
  const [geminiKey, setGeminiKey] = useState(state.config.geminiApiKey);
  const [anthropicKey, setAnthropicKey] = useState(state.config.anthropicApiKey);
  const [savedKeys, setSavedKeys] = useState(false);

  useEffect(() => {
    void apiRequest<BlueprintsResponse>('/api/blueprints').then(setBlueprints).catch(() => {});
  }, [
    state.agents.analisis.modelId,
    state.agents.editor.modelId,
    state.agents.upload.modelId,
    state.agents.manajer.modelId,
    state.config.targetVideosPerDay,
  ]);

  const blueprintText = !blueprints
    ? 'Memuat blueprint...'
    : activeBlueprint === 'claude'
    ? JSON.stringify(blueprints.claudeDesktopConfig, null, 2)
    : activeBlueprint === 'langgraph'
    ? blueprints.langGraphPython
    : JSON.stringify(blueprints.n8nWorkflow, null, 2);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(blueprintText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleSaveKeys = async () => {
    await apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify({
        geminiApiKey: geminiKey,
        anthropicApiKey: anthropicKey,
      }),
    });
    setSavedKeys(true);
    setTimeout(() => setSavedKeys(false), 1800);
  };

  const handleTestWebhook = async () => {
    await apiRequest('/api/webhooks/external', {
      method: 'POST',
      body: JSON.stringify({
        type: 'packet_transfer',
        fromNode: 'mcp_rack',
        toNode: 'editor',
        color: '#d94e28',
        label: 'Webhook Eksternal (n8n/LangGraph) -> Editor',
        detail: 'Ping orkestrasi diterima oleh Virtual Office 3D',
      }),
    });
  };

  return (
    <div className="space-y-6">
      {/* Execution Mode */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
          Mode Eksekusi Mesin Agen
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() =>
              void apiRequest('/api/config', {
                method: 'PATCH',
                body: JSON.stringify({ executionMode: 'simulation' }),
              })
            }
            className={`rounded-lg border p-3.5 text-left transition ${
              state.config.executionMode === 'simulation'
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-white hover:border-[#b8b1a4] dark:border-[#2d2a26] dark:bg-[#191816]'
            }`}
          >
            <div className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Simulasi Arsitektur
            </div>
            <p className="mt-1 text-xs text-[#57544e] dark:text-[#a39e94]">
              Jalankan alur 30 video, rotasi Google Flow, dan proyeksi biaya tanpa memakan kuota API
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              void apiRequest('/api/config', {
                method: 'PATCH',
                body: JSON.stringify({ executionMode: 'live_api' }),
              })
            }
            className={`rounded-lg border p-3.5 text-left transition ${
              state.config.executionMode === 'live_api'
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-white hover:border-[#b8b1a4] dark:border-[#2d2a26] dark:bg-[#191816]'
            }`}
          >
            <div className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Live LLM API
            </div>
            <p className="mt-1 text-xs text-[#57544e] dark:text-[#a39e94]">
              Panggil Gemini & Anthropic API asli untuk meracik analisis dan storyboard
            </p>
          </button>
        </div>

        <div className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3 dark:border-[#2d2a26] dark:bg-[#191816]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#141413] dark:text-[#f4f2ed]">
              API Keys (Opsional untuk Live LLM API)
            </span>
            <button
              type="button"
              onClick={() => void handleSaveKeys()}
              className="min-h-[32px] rounded-md bg-[#141413] px-3 py-1 text-xs font-semibold text-white hover:bg-[#2a2723] dark:bg-[#f4f2ed] dark:text-[#111110] dark:hover:bg-white transition"
            >
              {savedKeys ? 'Tersimpan' : 'Simpan Key'}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="gemini-key-input" className="block text-[11px] text-[#57544e] dark:text-[#a39e94] mb-1">
                Gemini API Key
              </label>
              <input
                id="gemini-key-input"
                type="password"
                placeholder="AIza... (opsional)"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1.5 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
              />
            </div>
            <div>
              <label htmlFor="anthropic-key-input" className="block text-[11px] text-[#57544e] dark:text-[#a39e94] mb-1">
                Anthropic API Key
              </label>
              <input
                id="anthropic-key-input"
                type="password"
                placeholder="sk-ant-... (opsional)"
                value={anthropicKey}
                onChange={(e) => setAnthropicKey(e.target.value)}
                className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1.5 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* External Connectors */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Konektor Eksternal (LangGraph, n8n, Claude Desktop)
            </h2>
            <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94]">
              Server MCP stdio aktif di direktori <code className="font-mono">mcp-servers/</code>
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleTestWebhook()}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] transition"
          >
            <Send className="h-3 w-3" aria-hidden="true" />
            Test Pelemparan Tiket 3D
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            {(
              [
                ['langgraph', 'LangGraph (Python)'],
                ['n8n', 'n8n JSON'],
                ['claude', 'Claude Desktop MCP'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveBlueprint(key)}
                className={`min-h-[34px] rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                  activeBlueprint === key
                    ? 'border-[#d94e28] bg-[#d94e28]/10 text-[#141413] font-semibold dark:text-[#f4f2ed]'
                    : 'border-[#e2ddd3] bg-white text-[#57544e] hover:text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#e2ddd3] bg-white px-2.5 py-1 text-xs text-[#141413] hover:bg-[#efece5] dark:border-[#2d2a26] dark:bg-[#22201d] dark:text-[#f4f2ed] dark:hover:bg-[#2d2a26] transition"
          >
            {copied ? (
              <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            ) : (
              <Copy className="h-3 w-3" aria-hidden="true" />
            )}
            {copied ? 'Disalin' : 'Salin Kode'}
          </button>
        </div>

        <pre className="max-h-72 overflow-auto rounded-lg border border-[#e2ddd3] bg-white p-4 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#191816] dark:text-[#f4f2ed] leading-relaxed">
          {blueprintText}
        </pre>
      </section>
    </div>
  );
};
