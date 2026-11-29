import type { ModelId } from '../shared/types';
import { MODEL_SPECS } from '../shared/models';

export interface LiveLlmResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  usedLiveApi: boolean;
  providerError?: string;
}

function mapGeminiModel(modelId: ModelId): string {
  switch (modelId) {
    case 'gemini-3-flash':
      return 'gemini-2.5-flash';
    case 'gemini-2.5-pro':
      return 'gemini-2.5-pro';
    case 'gemini-2.5-flash':
    default:
      return 'gemini-2.5-flash';
  }
}

function mapAnthropicModel(modelId: ModelId): string {
  switch (modelId) {
    case 'claude-3.5-sonnet':
      return 'claude-3-5-sonnet-latest';
    case 'claude-3.7-sonnet':
    default:
      return 'claude-3-7-sonnet-latest';
  }
}

export async function callLiveLlmIfConfigured(params: {
  modelId: ModelId;
  systemPrompt: string;
  userPrompt: string;
  geminiApiKey?: string;
  anthropicApiKey?: string;
}): Promise<LiveLlmResult | null> {
  const spec = MODEL_SPECS[params.modelId];
  if (!spec) return null;

  if (spec.provider === 'google' && params.geminiApiKey && !params.geminiApiKey.startsWith('••••')) {
    const apiModel = mapGeminiModel(params.modelId);
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${apiModel}:generateContent?key=${encodeURIComponent(
          params.geminiApiKey
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: params.systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: params.userPrompt }] }],
            generationConfig: { temperature: 0.7, maxOutputTokens: 1600 },
          }),
        }
      );

      if (!resp.ok) {
        const errText = await resp.text();
        return {
          text: '',
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          usedLiveApi: false,
          providerError: `Gemini API ${resp.status}: ${errText.slice(0, 180)}`,
        };
      }

      const data = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      const inputTokens = data.usageMetadata?.promptTokenCount ?? Math.round((params.systemPrompt.length + params.userPrompt.length) / 4);
      const outputTokens = data.usageMetadata?.candidatesTokenCount ?? Math.round(text.length / 4);

      return {
        text,
        inputTokens,
        outputTokens,
        totalTokens: data.usageMetadata?.totalTokenCount ?? inputTokens + outputTokens,
        usedLiveApi: true,
      };
    } catch (err) {
      return {
        text: '',
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        usedLiveApi: false,
        providerError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (spec.provider === 'anthropic' && params.anthropicApiKey && !params.anthropicApiKey.startsWith('••••')) {
    const apiModel = mapAnthropicModel(params.modelId);
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': params.anthropicApiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: apiModel,
          max_tokens: 1600,
          system: params.systemPrompt,
          messages: [{ role: 'user', content: params.userPrompt }],
        }),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        return {
          text: '',
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          usedLiveApi: false,
          providerError: `Anthropic API ${resp.status}: ${errText.slice(0, 180)}`,
        };
      }

      const data = (await resp.json()) as {
        content?: Array<{ text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const text = data.content?.[0]?.text ?? '';
      const inputTokens = data.usage?.input_tokens ?? Math.round((params.systemPrompt.length + params.userPrompt.length) / 4);
      const outputTokens = data.usage?.output_tokens ?? Math.round(text.length / 4);

      return {
        text,
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        usedLiveApi: true,
      };
    } catch (err) {
      return {
        text: '',
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        usedLiveApi: false,
        providerError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return null;
}
