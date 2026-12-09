import fs from 'fs';
import path from 'path';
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

function getGeminiCandidateModels(modelId: ModelId): string[] {
  switch (modelId) {
    case 'gemini-3-flash':
      return [
        'gemini-3-flash-preview',
        'gemini-3.5-flash',
        'gemini-2.5-flash',
        'gemini-flash-latest',
        'gemini-3.5-flash-lite',
      ];
    case 'gemini-2.5-pro':
      return [
        'gemini-3.1-pro-preview',
        'gemini-pro-latest',
        'gemini-2.5-pro',
        'gemini-3-flash-preview',
      ];
    case 'gemini-2.5-flash':
    default:
      return [
        'gemini-2.5-flash',
        'gemini-3-flash-preview',
        'gemini-flash-latest',
        'gemini-3.5-flash-lite',
      ];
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

function buildImageInlineParts(
  imagePaths?: string[]
): Array<{ inlineData: { mimeType: string; data: string } }> {
  if (!imagePaths?.length) return [];
  const parts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
  for (const p of imagePaths) {
    if (!p || !fs.existsSync(p)) continue;
    try {
      const stat = fs.statSync(p);
      if (stat.size < 200 || stat.size > 4_500_000) continue;
      const ext = path.extname(p).toLowerCase();
      const mimeType =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const data = fs.readFileSync(p).toString('base64');
      parts.push({ inlineData: { mimeType, data } });
    } catch {
      // ignore unreadable image file
    }
  }
  return parts;
}

export interface LiveLlmTurn {
  role: 'user' | 'model';
  text: string;
}

function normalizeTurns(turns: LiveLlmTurn[] | undefined): LiveLlmTurn[] {
  if (!turns?.length) return [];
  const cleaned: LiveLlmTurn[] = [];
  for (const t of turns) {
    const txt = t.text.trim();
    if (!txt) continue;
    if (cleaned.length === 0 && t.role !== 'user') continue;
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev.role === t.role) {
      prev.text = `${prev.text}\n${txt}`;
    } else {
      cleaned.push({ role: t.role, text: txt });
    }
  }
  return cleaned;
}

export async function callLiveLlmIfConfigured(params: {
  modelId: ModelId;
  systemPrompt: string;
  userPrompt: string;
  history?: LiveLlmTurn[];
  imagePaths?: string[];
  jsonMode?: boolean;
  maxOutputTokens?: number;
  geminiApiKey?: string;
  anthropicApiKey?: string;
}): Promise<LiveLlmResult | null> {
  const spec = MODEL_SPECS[params.modelId];
  if (!spec) return null;

  const priorTurns = normalizeTurns(params.history);

  if (spec.provider === 'google' && params.geminiApiKey && !params.geminiApiKey.startsWith('••••')) {
    const candidates = getGeminiCandidateModels(params.modelId);
    const imageParts = buildImageInlineParts(params.imagePaths);
    const userParts: Array<Record<string, unknown>> = [
      ...imageParts,
      { text: params.userPrompt },
    ];
    const geminiContents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
    for (const t of priorTurns) {
      geminiContents.push({ role: t.role, parts: [{ text: t.text }] });
    }
    const lastTurn = geminiContents[geminiContents.length - 1];
    if (lastTurn && lastTurn.role === 'user') {
      lastTurn.parts.push(...userParts);
    } else {
      geminiContents.push({ role: 'user', parts: userParts });
    }
    let lastErr = '';

    for (const apiModel of candidates) {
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
              contents: geminiContents,
              generationConfig: {
                temperature: params.jsonMode ? 0.35 : 0.6,
                maxOutputTokens: params.maxOutputTokens ?? (params.jsonMode ? 8192 : 4096),
                ...(params.jsonMode ? { responseMimeType: 'application/json' } : {}),
              },
            }),
          }
        );

        if (!resp.ok) {
          const errText = await resp.text();
          lastErr = `Gemini API ${resp.status} (${apiModel}): ${errText.slice(0, 180)}`;
          // Try next active Gemini model on deprecated 404 or transient 429/503 spikes
          if ([404, 429, 500, 503].includes(resp.status)) {
            continue;
          }
          return {
            text: '',
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            usedLiveApi: false,
            providerError: lastErr,
          };
        }

        const data = (await resp.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            totalTokenCount?: number;
          };
        };
        const responseParts = data.candidates?.[0]?.content?.parts ?? [];
        const answerParts = responseParts.filter((p) => !p.thought && typeof p.text === 'string');
        const text =
          answerParts.map((p) => p.text).join('\n').trim() ||
          responseParts.find((p) => typeof p.text === 'string')?.text ||
          '';

        const inputTokens =
          data.usageMetadata?.promptTokenCount ??
          Math.round((params.systemPrompt.length + params.userPrompt.length) / 4);
        const outputTokens =
          data.usageMetadata?.candidatesTokenCount ?? Math.round(text.length / 4);

        return {
          text,
          inputTokens,
          outputTokens,
          totalTokens: data.usageMetadata?.totalTokenCount ?? inputTokens + outputTokens,
          usedLiveApi: true,
        };
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }

    return {
      text: '',
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      usedLiveApi: false,
      providerError: lastErr || 'Semua model Gemini cadangan gagal merespons.',
    };
  }

  if (spec.provider === 'anthropic' && params.anthropicApiKey && !params.anthropicApiKey.startsWith('••••')) {
    const apiModel = mapAnthropicModel(params.modelId);
    const anthropicMsgs: Array<{ role: 'user' | 'assistant'; content: string }> = priorTurns.map((t) => ({
      role: t.role === 'model' ? 'assistant' : 'user',
      content: t.text,
    }));
    const lastAnthropic = anthropicMsgs[anthropicMsgs.length - 1];
    if (lastAnthropic && lastAnthropic.role === 'user') {
      lastAnthropic.content = `${lastAnthropic.content}\n${params.userPrompt}`;
    } else {
      anthropicMsgs.push({ role: 'user', content: params.userPrompt });
    }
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
          max_tokens: params.maxOutputTokens ?? (params.jsonMode ? 3200 : 1600),
          system: params.systemPrompt,
          messages: anthropicMsgs,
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
      const inputTokens =
        data.usage?.input_tokens ??
        Math.round((params.systemPrompt.length + params.userPrompt.length) / 4);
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
