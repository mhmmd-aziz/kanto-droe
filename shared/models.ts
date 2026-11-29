import type { AgentId, ModelId, ModelSpec, OfficeConfig } from './types';

export const MODEL_SPECS: Record<ModelId, ModelSpec> = {
  'gemini-2.5-flash': {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    provider: 'google',
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 1.0,
    dailyEstimate30VideosUsd: [0.15, 0.35],
    monthlyEstimateUsd: [5, 10],
    characteristics:
      'Sangat cepat, murah, konteks besar (muat banyak skill tanpa bengkak biaya). Ideal untuk Analisis, Upload, dan Manajer.',
    badge: 'Fast & Ultra Budget',
  },
  'gemini-3-flash': {
    id: 'gemini-3-flash',
    name: 'Gemini 3 Flash',
    provider: 'google',
    inputPerMillionUsd: 0.35,
    outputPerMillionUsd: 1.2,
    dailyEstimate30VideosUsd: [0.18, 0.38],
    monthlyEstimateUsd: [6, 11],
    characteristics:
      'Generasi Flash terbaru dengan kecepatan tinggi & konteks panjang untuk tool-calling MCP harian.',
    badge: 'Next-Gen Flash',
  },
  'gemini-2.5-pro': {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    provider: 'google',
    inputPerMillionUsd: 1.25,
    outputPerMillionUsd: 5.0,
    dailyEstimate30VideosUsd: [1.2, 2.2],
    monthlyEstimateUsd: [35, 65],
    characteristics:
      'Kuat untuk analisis data produk mendalam + reasoning multi-agen serta komposisi prompt detail.',
    badge: 'Deep Reasoning',
  },
  'claude-3.5-sonnet': {
    id: 'claude-3.5-sonnet',
    name: 'Claude 3.5 Sonnet',
    provider: 'anthropic',
    inputPerMillionUsd: 3.0,
    outputPerMillionUsd: 15.0,
    dailyEstimate30VideosUsd: [2.5, 4.2],
    monthlyEstimateUsd: [75, 125],
    characteristics:
      'Sangat patuh pada instruksi skill kompleks & tool calling MCP berantai (12-panel storyboard + subtitle).',
    badge: 'High Skill Compliance',
  },
  'claude-3.7-sonnet': {
    id: 'claude-3.7-sonnet',
    name: 'Claude 3.7 Sonnet',
    provider: 'anthropic',
    inputPerMillionUsd: 3.0,
    outputPerMillionUsd: 15.0,
    dailyEstimate30VideosUsd: [2.7, 4.5],
    monthlyEstimateUsd: [80, 135],
    characteristics:
      'Kepatuhan skill tertinggi untuk prompt visual 12 panel padat, dialog natural, dan MCP chaining.',
    badge: 'Flagship Editor Brain',
  },
};

export function calculateTokenCostUsd(modelId: ModelId, totalTokens: number): number {
  const spec = MODEL_SPECS[modelId] ?? MODEL_SPECS['gemini-2.5-flash'];
  // Assume ~72% input tokens (system prompt + skills + MCP JSON) and ~28% output tokens
  const inputTokens = totalTokens * 0.72;
  const outputTokens = totalTokens * 0.28;
  return (
    (inputTokens / 1_000_000) * spec.inputPerMillionUsd +
    (outputTokens / 1_000_000) * spec.outputPerMillionUsd
  );
}

export function estimateDailyProjection(
  agentModels: Record<AgentId, ModelId>,
  config: Pick<OfficeConfig, 'targetVideosPerDay' | 'revisionLoopProbability' | 'retryProbability' | 'idrPerUsd'>
) {
  // Baseline tokens per video:
  // Analisis: 3,000 - 5,000 (avg 4,000)
  // Editor: 6,000 - 10,000 (avg 8,000)
  // Upload + Manajer: 2,000 - 3,000 (Upload avg 1,500, Manajer avg 1,000)
  const baseByAgent: Record<AgentId, [number, number]> = {
    analisis: [3000, 5000],
    editor: [6000, 10000],
    upload: [1200, 1800],
    manajer: [800, 1200],
  };

  const loopFactor = 1 + config.revisionLoopProbability * 0.25;
  const videos = config.targetVideosPerDay;

  let minTokensPerVideo = 0;
  let maxTokensPerVideo = 0;
  let minCostPerDayUsd = 0;
  let maxCostPerDayUsd = 0;

  (Object.keys(baseByAgent) as AgentId[]).forEach((agentId) => {
    const [minT, maxT] = baseByAgent[agentId];
    const modelId = agentModels[agentId];
    minTokensPerVideo += minT;
    maxTokensPerVideo += maxT;
    minCostPerDayUsd += calculateTokenCostUsd(modelId, minT * videos);
    maxCostPerDayUsd += calculateTokenCostUsd(modelId, maxT * videos * loopFactor);
  });

  const avgGenerationsPerDay = Math.round(videos * (1 + config.retryProbability));
  const recommendedAccountsMin = Math.max(1, Math.ceil(avgGenerationsPerDay / 10));
  const recommendedAccountsMax = Math.max(recommendedAccountsMin, Math.ceil(avgGenerationsPerDay / 6));

  return {
    minTokensPerVideo,
    maxTokensPerVideo,
    minTokensPerDay: minTokensPerVideo * videos,
    maxTokensPerDay: Math.round(maxTokensPerVideo * videos * loopFactor),
    minCostPerDayUsd,
    maxCostPerDayUsd,
    minCostPerDayIdr: Math.round(minCostPerDayUsd * config.idrPerUsd),
    maxCostPerDayIdr: Math.round(maxCostPerDayUsd * config.idrPerUsd),
    monthlyCostMinUsd: minCostPerDayUsd * 30,
    monthlyCostMaxUsd: maxCostPerDayUsd * 30,
    avgGenerationsPerDay,
    recommendedAccountsRange: [recommendedAccountsMin, recommendedAccountsMax] as [number, number],
  };
}

export function formatIdr(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}
