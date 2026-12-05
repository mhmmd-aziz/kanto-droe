import React, { useEffect, useState } from 'react';
import type {
  OfficeRuntimeState,
  PlatformMode,
  TiktokUploadEngineMode,
  VeoModelId,
  VideoEngineMode,
} from '../../shared/types';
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

interface ReadinessResponse {
  browserName: string;
  browserExecutableFound: boolean;
  hasGeminiKey: boolean;
  hasAnthropicKey: boolean;
  hasTiktokToken: boolean;
  flowProfiles: Array<{ id: string; label: string; hasSession: boolean; hasApiKey: boolean }>;
  tiktokProfiles: Array<{ id: string; handle: string; hasSession: boolean; hasToken: boolean }>;
}

export const OrchestrationTab: React.FC<OrchestrationTabProps> = ({ state }) => {
  const [blueprints, setBlueprints] = useState<BlueprintsResponse | null>(null);
  const [readiness, setReadiness] = useState<ReadinessResponse | null>(null);
  const [activeBlueprint, setActiveBlueprint] = useState<'claude' | 'langgraph' | 'n8n'>('langgraph');
  const [copied, setCopied] = useState(false);
  const [geminiKey, setGeminiKey] = useState(state.config.geminiApiKey);
  const [anthropicKey, setAnthropicKey] = useState(state.config.anthropicApiKey);
  const [tiktokToken, setTiktokToken] = useState(state.config.tiktokAccessToken);
  const [savedKeys, setSavedKeys] = useState(false);

  const loadReadiness = () => {
    void apiRequest<ReadinessResponse>('/api/readiness').then(setReadiness).catch(() => {});
  };

  useEffect(() => {
    loadReadiness();
    void apiRequest<BlueprintsResponse>('/api/blueprints').then(setBlueprints).catch(() => {});
  }, [
    state.agents.analisis.modelId,
    state.agents.editor.modelId,
    state.agents.upload.modelId,
    state.agents.manajer.modelId,
    state.config.targetVideosPerDay,
    state.config.videoEngine,
    state.config.tiktokUploadEngine,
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
        tiktokAccessToken: tiktokToken,
      }),
    });
    setSavedKeys(true);
    loadReadiness();
    setTimeout(() => setSavedKeys(false), 1800);
  };

  const patchConfig = (patch: Record<string, unknown>) => {
    void apiRequest('/api/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  };

  const isRealMode =
    state.config.videoEngine !== 'simulation' || state.config.tiktokUploadEngine !== 'simulation';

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
      {/* Target Platform + Real Pipeline Switches */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Pipeline Produksi Nyata (Google Flow / Veo ke TikTok)
            </h2>
            <p className="mt-0.5 text-xs text-[#57544e] dark:text-[#a39e94]">
              Pilih antara Simulasi atau Produksi Nyata yang membuat file .mp4 asli lalu mengunggah ke TikTok
            </p>
          </div>
        </div>

        {/* Readiness Checklist */}
        {readiness && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-lg border border-[#e2ddd3] bg-white p-3 dark:border-[#2d2a26] dark:bg-[#191816]">
              <div className="font-medium text-[#57544e] dark:text-[#a39e94]">Browser Lokal</div>
              <div className="mt-1 font-semibold text-[#141413] dark:text-[#f4f2ed]">
                {readiness.browserExecutableFound ? readiness.browserName : 'Chrome tidak ditemukan'}
              </div>
            </div>
            <div className="rounded-lg border border-[#e2ddd3] bg-white p-3 dark:border-[#2d2a26] dark:bg-[#191816]">
              <div className="font-medium text-[#57544e] dark:text-[#a39e94]">Mesin Video Google</div>
              <div className="mt-1 font-semibold text-[#141413] dark:text-[#f4f2ed]">
                {readiness.hasGeminiKey ? 'Gemini/Veo Key Siap' : 'Gemini Key Kosong'} ·{' '}
                {readiness.flowProfiles.filter((p) => p.hasSession).length} Sesi Chrome Flow
              </div>
            </div>
            <div className="rounded-lg border border-[#e2ddd3] bg-white p-3 dark:border-[#2d2a26] dark:bg-[#191816]">
              <div className="font-medium text-[#57544e] dark:text-[#a39e94]">Uploader TikTok</div>
              <div className="mt-1 font-semibold text-[#141413] dark:text-[#f4f2ed]">
                {readiness.tiktokProfiles.filter((p) => p.hasSession).length} Sesi Chrome TikTok ·{' '}
                {readiness.hasTiktokToken ? 'API Token Siap' : 'API Token Kosong'}
              </div>
            </div>
          </div>
        )}

        {/* Quick Mode Switch: Simulation vs Real Production */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() =>
              patchConfig({
                executionMode: 'simulation',
                videoEngine: 'simulation',
                tiktokUploadEngine: 'simulation',
              })
            }
            className={`rounded-lg border p-3.5 text-left transition ${
              !isRealMode
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-white hover:border-[#b8b1a4] dark:border-[#2d2a26] dark:bg-[#191816]'
            }`}
          >
            <div className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Simulasi Arsitektur
            </div>
            <p className="mt-1 text-xs text-[#57544e] dark:text-[#a39e94]">
              Uji alur animasi 3D, rotasi kredit, dan estimasi token tanpa render MP4 atau upload akun asli
            </p>
          </button>

          <button
            type="button"
            onClick={() =>
              patchConfig({
                executionMode: 'live_api',
                platformMode: 'tiktok_only',
                videoEngine:
                  state.config.videoEngine === 'simulation'
                    ? readiness?.hasGeminiKey
                      ? 'google_veo_api'
                      : 'google_flow_browser'
                    : state.config.videoEngine,
                tiktokUploadEngine:
                  state.config.tiktokUploadEngine === 'simulation'
                    ? 'tiktok_studio_browser'
                    : state.config.tiktokUploadEngine,
              })
            }
            className={`rounded-lg border p-3.5 text-left transition ${
              isRealMode
                ? 'border-[#d94e28] bg-[#d94e28]/10'
                : 'border-[#e2ddd3] bg-white hover:border-[#b8b1a4] dark:border-[#2d2a26] dark:bg-[#191816]'
            }`}
          >
            <div className="text-xs font-semibold text-[#141413] dark:text-[#f4f2ed]">
              Produksi Nyata (Google Flow / Veo + Upload TikTok)
            </div>
            <p className="mt-1 text-xs text-[#57544e] dark:text-[#a39e94]">
              Merender file .mp4 asli 9:16 lalu mengunggah ke TikTok Studio atau TikTok Open API (tanpa fallback palsu)
            </p>
          </button>
        </div>

        {/* Detailed Engine & Platform Selectors */}
        <div className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-4 dark:border-[#2d2a26] dark:bg-[#191816]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1.5">
              <label htmlFor="select-platform-mode" className="block font-medium text-[#141413] dark:text-[#f4f2ed]">
                Target Lantai & Platform
              </label>
              <select
                id="select-platform-mode"
                value={state.config.platformMode}
                onChange={(e) => patchConfig({ platformMode: e.target.value as PlatformMode })}
                className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1.5 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
              >
                <option value="tiktok_only">TikTok Dulu (Lantai 1 Aktif, Shopee Ditunda)</option>
                <option value="both">Semua Lantai (TikTok + Shopee)</option>
                <option value="shopee_only">Shopee Saja (Lantai 2)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="select-video-engine" className="block font-medium text-[#141413] dark:text-[#f4f2ed]">
                Mesin Render Video (Edit & Generate MP4)
              </label>
              <select
                id="select-video-engine"
                value={state.config.videoEngine}
                onChange={(e) => patchConfig({ videoEngine: e.target.value as VideoEngineMode })}
                className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1.5 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
              >
                <option value="simulation">Simulasi Canvas (Tanpa MP4 Asli)</option>
                <option value="google_flow_browser">Google Flow Web (Otomasi Chrome Login)</option>
                <option value="google_veo_api">Google Veo API Resmi (Pakai Gemini API Key)</option>
              </select>
            </div>

            {state.config.videoEngine === 'google_veo_api' && (
              <div className="space-y-1.5">
                <label htmlFor="select-veo-model" className="block font-medium text-[#141413] dark:text-[#f4f2ed]">
                  Model Google Veo
                </label>
                <select
                  id="select-veo-model"
                  value={state.config.veoModel}
                  onChange={(e) => patchConfig({ veoModel: e.target.value as VeoModelId })}
                  className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1.5 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
                >
                  <option value="veo-3.1-fast-generate-001">veo-3.1-fast-generate-001 (Cepat 9:16)</option>
                  <option value="veo-3.1-generate-001">veo-3.1-generate-001 (Kualitas Tinggi)</option>
                  <option value="veo-2.0-generate-001">veo-2.0-generate-001</option>
                </select>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="select-tiktok-engine" className="block font-medium text-[#141413] dark:text-[#f4f2ed]">
                Mesin Upload TikTok
              </label>
              <select
                id="select-tiktok-engine"
                value={state.config.tiktokUploadEngine}
                onChange={(e) =>
                  patchConfig({ tiktokUploadEngine: e.target.value as TiktokUploadEngineMode })
                }
                className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1.5 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
              >
                <option value="simulation">Simulasi Upload</option>
                <option value="tiktok_studio_browser">TikTok Studio Web (Otomasi Chrome Login)</option>
                <option value="tiktok_open_api">TikTok Content Posting API v2 (OAuth Token)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="select-tiktok-mode" className="block font-medium text-[#141413] dark:text-[#f4f2ed]">
                Mode Posting TikTok
              </label>
              <select
                id="select-tiktok-mode"
                value={state.config.tiktokPublishMode}
                onChange={(e) => patchConfig({ tiktokPublishMode: e.target.value as 'draft' | 'publish' })}
                className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1.5 text-xs text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
              >
                <option value="draft">Simpan Draft / Inbox (Aman + Bisa Tautkan Keranjang)</option>
                <option value="publish">Post Langsung (Publish Otomatis)</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="toggle-fast-upload"
              className="flex items-center justify-between rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
            >
              <span className="text-[#141413] dark:text-[#f4f2ed]">
                Mode Upload Cepat (Video #1 langsung upload, antar-video batch hanya 20–45 detik)
              </span>
              <input
                id="toggle-fast-upload"
                type="checkbox"
                checked={state.config.fastUploadMode !== false}
                onChange={(e) => patchConfig({ fastUploadMode: e.target.checked })}
                className="h-4 w-4 accent-[#d94e28]"
              />
            </label>

            <label
              htmlFor="toggle-realtime-delay"
              className="flex items-center justify-between rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-3 py-2 text-xs dark:border-[#2d2a26] dark:bg-[#111110]"
            >
              <span className="text-[#141413] dark:text-[#f4f2ed]">
                Tunggu jeda anti-shadowban asli (real-time countdown detik sebelum upload TikTok)
              </span>
              <input
                id="toggle-realtime-delay"
                type="checkbox"
                checked={state.config.realTimeUploadDelay}
                onChange={(e) => patchConfig({ realTimeUploadDelay: e.target.checked })}
                className="h-4 w-4 accent-[#d94e28]"
              />
            </label>
          </div>
        </div>

        {/* Credentials Box */}
        <div className="rounded-lg border border-[#e2ddd3] bg-white p-4 space-y-3 dark:border-[#2d2a26] dark:bg-[#191816]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#141413] dark:text-[#f4f2ed]">
              API Keys & Token (Disimpan di server lokal, dimask saat dikirim ke UI)
            </span>
            <button
              type="button"
              onClick={() => void handleSaveKeys()}
              className="min-h-[32px] rounded-md bg-[#141413] px-3 py-1 text-xs font-semibold text-white hover:bg-[#2a2723] dark:bg-[#f4f2ed] dark:text-[#111110] dark:hover:bg-white transition"
            >
              {savedKeys ? 'Tersimpan' : 'Simpan Key'}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="gemini-key-input" className="block text-[11px] text-[#57544e] dark:text-[#a39e94] mb-1">
                Gemini / Veo API Key
              </label>
              <input
                id="gemini-key-input"
                type="password"
                placeholder="AIza..."
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1.5 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
              />
            </div>
            <div>
              <label htmlFor="anthropic-key-input" className="block text-[11px] text-[#57544e] dark:text-[#a39e94] mb-1">
                Anthropic API Key (Opsional)
              </label>
              <input
                id="anthropic-key-input"
                type="password"
                placeholder="sk-ant-..."
                value={anthropicKey}
                onChange={(e) => setAnthropicKey(e.target.value)}
                className="w-full min-h-[38px] rounded-md border border-[#e2ddd3] bg-[#f6f4ef] px-2.5 py-1.5 text-xs font-mono text-[#141413] dark:border-[#2d2a26] dark:bg-[#111110] dark:text-[#f4f2ed]"
              />
            </div>
            <div>
              <label htmlFor="tiktok-token-input" className="block text-[11px] text-[#57544e] dark:text-[#a39e94] mb-1">
                TikTok Open API Token (Jika pakai API v2)
              </label>
              <input
                id="tiktok-token-input"
                type="password"
                placeholder="act...."
                value={tiktokToken}
                onChange={(e) => setTiktokToken(e.target.value)}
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
