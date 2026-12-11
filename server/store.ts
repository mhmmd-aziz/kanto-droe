import fs from 'fs';
import path from 'path';
import type { OfficeRuntimeState } from '../shared/types';
import { atomicWriteJsonSync } from '../mcp-servers/shared-state';
import { detectSkillForProduct, extractDimensionsCm, normalizeDimensionsCm } from './skillDesigner';
import { deduplicateProductCatalog } from './providers/tiktokResearcher';
import { pruneStoredVideos } from './videoStorage';
import {
  createDefaultOfficeState,
  createInitialMetrics,
  DEFAULT_MODEL_FILE,
  DEFAULT_MODEL_PUBLIC_URL,
  DEFAULT_MODEL_VISUAL_DESC,
  DEFAULT_PRODUCT_CATALOG,
  DEFAULT_SKILLS,
  DEFAULT_TELEGRAM_ACCOUNTS,
} from './defaults';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'office-state.json');

/** Strip Telegram Web icon glyphs (PUA Unicode) and trailing list timestamps from saved labels. */
function cleanTelegramTargetLabel(txt?: string): string {
  return (txt || '')
    .replace(/[\uE000-\uF8FF]/g, ' ')
    .replace(/\b\d{1,2}:\d{2}\b\s*$/g, '')
    .replace(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

class OfficeStore {
  private state: OfficeRuntimeState;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): OfficeRuntimeState {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(STATE_FILE)) {
        const raw = fs.readFileSync(STATE_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<OfficeRuntimeState>;
        const defaults = createDefaultOfficeState();

        // Merge with defaults safely so newly added fields exist
        const merged: OfficeRuntimeState = {
          ...defaults,
          ...parsed,
          // Always reset live execution flags on server boot
          isRunningBatch: false,
          isPaused: false,
          activeJobId: null,
          activeBatchRemaining: 0,
          activeBatchTotal: 0,
          activeBatchProcessed: 0,
          batchProgressPercent: 0,
          batchStatusLabel: '',
          activeFloor: null,
          config: {
            ...defaults.config,
            ...(parsed.config ?? {}),
            defaultModelImagePath:
              parsed.config?.defaultModelImagePath ||
              (fs.existsSync(DEFAULT_MODEL_FILE) ? DEFAULT_MODEL_FILE : ''),
            defaultModelImageUrl:
              parsed.config?.defaultModelImageUrl ||
              (fs.existsSync(DEFAULT_MODEL_FILE) ? DEFAULT_MODEL_PUBLIC_URL : ''),
            defaultModelDescription: (() => {
              const chosenPath =
                parsed.config?.defaultModelImagePath ||
                (fs.existsSync(DEFAULT_MODEL_FILE) ? DEFAULT_MODEL_FILE : '');
              const savedDesc = parsed.config?.defaultModelDescription || DEFAULT_MODEL_VISUAL_DESC;
              const isCustomPhoto =
                Boolean(chosenPath) && !chosenPath.toLowerCase().endsWith('default-model-cewek.jpg');
              if (isCustomPhoto && savedDesc === DEFAULT_MODEL_VISUAL_DESC) {
                return 'wanita muda Indonesia sesuai persis foto referensi model yang diunggah';
              }
              return savedDesc;
            })(),
            preferredSkillType: parsed.config?.preferredSkillType || 'auto',
            preferredResearchNiche: parsed.config?.preferredResearchNiche ?? '',
            autoResearchTikTok: parsed.config?.autoResearchTikTok ?? true,
            fastUploadMode: parsed.config?.fastUploadMode ?? true,
            requireYellowBasket: parsed.config?.requireYellowBasket ?? true,
            deliveryMode: parsed.config?.deliveryMode || 'telegram',
            telegramBotToken: parsed.config?.telegramBotToken ?? defaults.config.telegramBotToken,
            telegramSendAsDocument: parsed.config?.telegramSendAsDocument ?? true,
            selectedFlowAccountId:
              parsed.config?.selectedFlowAccountId ||
              parsed.flowAccounts?.[0]?.id ||
              defaults.config.selectedFlowAccountId,
            selectedUploadAccountId:
              parsed.config?.selectedUploadAccountId ||
              parsed.uploadAccounts?.find((a) => a.platform === 'tiktok')?.id ||
              defaults.config.selectedUploadAccountId,
            selectedTelegramAccountId:
              parsed.config?.selectedTelegramAccountId ||
              parsed.telegramAccounts?.[0]?.id ||
              defaults.config.selectedTelegramAccountId,
            selectedTelegramGroupId: parsed.config?.selectedTelegramGroupId || '',
            maxSavedUploadedVideos:
              typeof parsed.config?.maxSavedUploadedVideos === 'number'
                ? parsed.config.maxSavedUploadedVideos
                : 5,
            uiExperienceMode: parsed.config?.uiExperienceMode || 'simple',
          },
          agents: {
            analisis: { ...defaults.agents.analisis, ...(parsed.agents?.analisis ?? {}), status: 'idle' },
            editor: {
              ...defaults.agents.editor,
              ...(parsed.agents?.editor ?? {}),
              skillIds:
                parsed.agents?.editor?.skillIds?.length &&
                !parsed.agents.editor.skillIds.includes('skill-storyboard-12-panel')
                  ? parsed.agents.editor.skillIds
                  : defaults.agents.editor.skillIds,
              status: 'idle',
            },
            upload: { ...defaults.agents.upload, ...(parsed.agents?.upload ?? {}), status: 'idle' },
            manajer: { ...defaults.agents.manajer, ...(parsed.agents?.manajer ?? {}), status: 'idle' },
          },
          skills: (() => {
            const existing = parsed.skills ?? [];
            const customOrKept = existing.filter(
              (s) => s.id !== 'skill-storyboard-12-panel' && s.id !== 'skill-line-by-line-subtitle'
            );
            const map = new Map<string, (typeof DEFAULT_SKILLS)[number]>();
            for (const s of DEFAULT_SKILLS) map.set(s.id, s);
            for (const s of customOrKept) {
              if (!map.has(s.id)) {
                map.set(s.id, s);
              }
            }
            return Array.from(map.values());
          })(),
          flowAccounts: parsed.flowAccounts?.length
            ? parsed.flowAccounts.map((acc, idx) => {
                const bumpedLimit = acc.dailyLimit <= 12 ? 100 : acc.dailyLimit;
                const clearFalseCap =
                  acc.status === 'insufficient_credits' &&
                  acc.usedToday < bumpedLimit &&
                  (typeof acc.realCreditsRemaining !== 'number' || acc.realCreditsRemaining >= 20) &&
                  (!acc.lastError || acc.lastError === 'insufficient_credits' || acc.lastError.includes('Kuota harian'));
                return {
                  ...acc,
                  dailyLimit: bumpedLimit,
                  status: clearFalseCap ? 'active' : acc.status,
                  lastError: clearFalseCap ? null : acc.lastError,
                  profileDir: acc.profileDir || `flow-0${idx + 1}`,
                };
              })
            : defaults.flowAccounts,
          uploadAccounts: parsed.uploadAccounts?.length
            ? parsed.uploadAccounts.map((acc) => ({
                ...acc,
                profileDir: acc.profileDir || acc.id,
                publishMode: acc.publishMode || 'draft',
                telegramGroupLabel: acc.telegramGroupLabel
                  ? cleanTelegramTargetLabel(acc.telegramGroupLabel) || acc.telegramGroupLabel
                  : acc.telegramGroupLabel,
              }))
            : defaults.uploadAccounts,
          telegramAccounts: (() => {
            if (Array.isArray(parsed.telegramAccounts) && parsed.telegramAccounts.length > 0) {
              return parsed.telegramAccounts.map((acc, idx) => ({
                ...acc,
                profileDir: acc.profileDir || acc.id || `tg-acc-${idx + 1}`,
                authMode: acc.authMode || 'telegram_web',
                defaultTarget: acc.defaultTarget
                  ? cleanTelegramTargetLabel(acc.defaultTarget) || acc.defaultTarget
                  : acc.defaultTarget,
                status: acc.status || (acc.botToken ? 'ready' : 'needs_login'),
              }));
            }
            const legacyToken = parsed.config?.telegramBotToken?.trim();
            if (legacyToken) {
              return [
                {
                  id: 'tg-acc-1',
                  label: 'Telegram Bot Utama',
                  authMode: 'bot_token',
                  profileDir: 'tg-acc-1',
                  botToken: legacyToken,
                  defaultTarget: parsed.telegramGroups?.[0]?.chatId || '',
                  defaultTopicId: parsed.telegramGroups?.[0]?.topicId,
                  sendAsDocument: Boolean(parsed.config?.telegramSendAsDocument),
                  enabled: true,
                  sentToday: 0,
                  lastSentAt: null,
                  lastError: null,
                  status: 'ready',
                },
              ];
            }
            return structuredClone(DEFAULT_TELEGRAM_ACCOUNTS);
          })(),
          telegramGroups: Array.isArray(parsed.telegramGroups)
            ? parsed.telegramGroups.map((g) => {
                const cleanedLabel = cleanTelegramTargetLabel(g.label) || g.chatId;
                const cleanedQuery = cleanTelegramTargetLabel(g.targetQuery) || cleanedLabel;
                return { ...g, label: cleanedLabel, targetQuery: cleanedQuery };
              })
            : [],
          mcpServers: (() => {
            const existing = (parsed.mcpServers ?? []).map((srv) => ({
              ...srv,
              connected: false,
              lastError: null,
            }));
            const map = new Map(existing.map((s) => [s.id, s]));
            for (const defSrv of defaults.mcpServers) {
              if (!map.has(defSrv.id)) {
                map.set(defSrv.id, { ...defSrv, connected: false, lastError: null });
              }
            }
            return Array.from(map.values());
          })(),
          productCatalog: (() => {
            const base = (parsed.productCatalog?.length ? [...parsed.productCatalog] : [...defaults.productCatalog]).map(
              (p) => {
                const normDim = normalizeDimensionsCm(
                  p.dimensionsCm || extractDimensionsCm(`${p.productName} ${p.tiktokShowcaseTitle ?? ''} ${p.sellingPoints?.join(' ') ?? ''}`)
                );
                const enriched = {
                  ...p,
                  dimensionsCm: normDim,
                  researchSource: p.researchSource ?? ('sample' as const),
                };
                const isFurn =
                  detectSkillForProduct(enriched, enriched.researchSource === 'manual' ? enriched.skillType : 'auto') ===
                  'prompt-affliate-furniture';
                enriched.skillType = isFurn ? 'furniture' : 'bebas';
                return enriched;
              }
            );
            const existingIds = new Set(base.map((p) => p.id));
            const newFurniture = DEFAULT_PRODUCT_CATALOG.filter(
              (p) => p.skillType === 'furniture' && !existingIds.has(p.id)
            ).map((p) => ({ ...p, researchSource: 'sample' as const }));
            return [...newFurniture, ...base];
          })(),
          jobs: (parsed.jobs ?? []).map((job) => {
            const staleActive = [
              'analyzing',
              'scripting',
              'generating_video',
              'retrying_flow',
              'uploading',
              'waiting_delay',
              'qa_reset',
            ].includes(job.status);
            return {
              ...job,
              status: staleActive ? 'failed' : job.status,
              currentAgent: staleActive ? null : job.currentAgent,
              errorMessage: staleActive
                ? job.errorMessage || 'Terhenti saat server restart. Silakan klik Jalankan 1 Video lagi.'
                : job.errorMessage,
              videoUrl: job.videoUrl ?? null,
              videoFilePath: job.videoFilePath ?? null,
              videoProviderUsed: job.videoProviderUsed ?? null,
              uploadPublishId: job.uploadPublishId ?? null,
              uploadRemoteStatus: job.uploadRemoteStatus ?? null,
              progressPercent:
                job.status === 'completed'
                  ? 100
                  : typeof job.progressPercent === 'number'
                  ? job.progressPercent
                  : 0,
              progressStageLabel:
                staleActive
                  ? 'Terhenti saat server restart'
                  : job.progressStageLabel ?? (job.status === 'completed' ? 'Selesai 100%' : undefined),
            };
          }),
          events: parsed.events?.slice(0, 120) ?? defaults.events,
          reminders: (parsed.reminders?.length ? parsed.reminders : defaults.reminders).map((r) => {
            if (r.id === 'rem-boot-1') return defaults.reminders[0];
            if (r.id === 'rem-boot-2') return defaults.reminders[1];
            return r;
          }),
          chatHistory: parsed.chatHistory ?? {},
          metrics: parsed.metrics ?? createInitialMetrics(),
          productSnapshots: parsed.productSnapshots ?? {},
          researchCursor: typeof parsed.researchCursor === 'number' ? parsed.researchCursor : 0,
          lastTopProductIds: Array.isArray(parsed.lastTopProductIds) ? parsed.lastTopProductIds : [],
        };
        const prevCatalogLen = merged.productCatalog.length;
        merged.productCatalog = deduplicateProductCatalog(merged.productCatalog, merged.jobs);
        const startupPrune =
          process.env.KANTOR_AI_SKIP_STARTUP_PRUNE === '1'
            ? { deletedFiles: [], freedBytes: 0, keptMp4Files: [], totalRemainingBytes: 0 }
            : pruneStoredVideos(merged);
        if (startupPrune.deletedFiles.length > 0 || merged.productCatalog.length !== prevCatalogLen) {
          if (merged.productCatalog.length !== prevCatalogLen) {
            console.info(
              `[CatalogDedup] Menghapus ${prevCatalogLen - merged.productCatalog.length} produk duplikat (tersisa ${merged.productCatalog.length} produk unik).`
            );
          }
          if (startupPrune.deletedFiles.length > 0) {
            console.info(
              `[VideoStorage] Hemat storage boot: hapus ${startupPrune.deletedFiles.length} file lama (${(
                startupPrune.freedBytes /
                (1024 * 1024)
              ).toFixed(1)} MB dibebaskan, tersisa ${startupPrune.keptMp4Files.length} MP4).`
            );
          }
          this.persistNow(merged);
        }
        return merged;
      }
    } catch (err) {
      console.error('[OfficeStore] Failed to load state, falling back to defaults:', err);
    }
    const fresh = createDefaultOfficeState();
    this.persistNow(fresh);
    return fresh;
  }

  public getState(): OfficeRuntimeState {
    return this.state;
  }

  public getPublicState(): OfficeRuntimeState {
    const cloned = structuredClone(this.state);
    const maskSecret = (val?: string) => (val ? '••••••••' + val.slice(-4) : '');
    // Mask raw API keys and OAuth tokens when sending to frontend
    cloned.config.geminiApiKey = maskSecret(cloned.config.geminiApiKey);
    cloned.config.anthropicApiKey = maskSecret(cloned.config.anthropicApiKey);
    cloned.config.tiktokAccessToken = maskSecret(cloned.config.tiktokAccessToken);
    cloned.config.telegramBotToken = maskSecret(cloned.config.telegramBotToken);
    cloned.flowAccounts = cloned.flowAccounts.map((acc) => ({
      ...acc,
      apiKey: acc.apiKey ? maskSecret(acc.apiKey) : undefined,
    }));
    cloned.uploadAccounts = cloned.uploadAccounts.map((acc) => ({
      ...acc,
      tiktokAccessToken: acc.tiktokAccessToken ? maskSecret(acc.tiktokAccessToken) : undefined,
    }));
    if (Array.isArray(cloned.telegramAccounts)) {
      cloned.telegramAccounts = cloned.telegramAccounts.map((acc) => ({
        ...acc,
        botToken: acc.botToken ? maskSecret(acc.botToken) : undefined,
      }));
    }
    cloned.mcpServers = cloned.mcpServers.map((srv) => ({
      ...srv,
      env: srv.env
        ? Object.fromEntries(Object.entries(srv.env).map(([k, v]) => [k, maskSecret(v)]))
        : undefined,
    }));
    return cloned;
  }

  public scheduleSave() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      this.persistNow(this.state);
      this.saveTimer = null;
    }, 250);
  }

  public persistNow(stateToSave: OfficeRuntimeState = this.state) {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      atomicWriteJsonSync(STATE_FILE, stateToSave);
    } catch (err) {
      console.error('[OfficeStore] Error saving state:', err);
    }
  }

  public resetToDefaults(): OfficeRuntimeState {
    this.state = createDefaultOfficeState();
    this.persistNow(this.state);
    return this.state;
  }
}

export const officeStore = new OfficeStore();
