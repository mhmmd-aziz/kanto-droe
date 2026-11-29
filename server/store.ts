import fs from 'fs';
import path from 'path';
import type { OfficeRuntimeState } from '../shared/types';
import { createDefaultOfficeState, createInitialMetrics } from './defaults';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'office-state.json');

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
          activeFloor: null,
          config: {
            ...defaults.config,
            ...(parsed.config ?? {}),
          },
          agents: {
            analisis: { ...defaults.agents.analisis, ...(parsed.agents?.analisis ?? {}), status: 'idle' },
            editor: { ...defaults.agents.editor, ...(parsed.agents?.editor ?? {}), status: 'idle' },
            upload: { ...defaults.agents.upload, ...(parsed.agents?.upload ?? {}), status: 'idle' },
            manajer: { ...defaults.agents.manajer, ...(parsed.agents?.manajer ?? {}), status: 'idle' },
          },
          skills: parsed.skills?.length ? parsed.skills : defaults.skills,
          flowAccounts: parsed.flowAccounts?.length ? parsed.flowAccounts : defaults.flowAccounts,
          uploadAccounts: parsed.uploadAccounts?.length ? parsed.uploadAccounts : defaults.uploadAccounts,
          mcpServers: parsed.mcpServers?.length ? parsed.mcpServers : defaults.mcpServers,
          productCatalog: parsed.productCatalog?.length ? parsed.productCatalog : defaults.productCatalog,
          jobs: parsed.jobs ?? [],
          events: parsed.events?.slice(0, 120) ?? defaults.events,
          reminders: parsed.reminders?.length ? parsed.reminders : defaults.reminders,
          chatHistory: parsed.chatHistory ?? {},
          metrics: parsed.metrics ?? createInitialMetrics(),
        };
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
    // Mask raw API keys when sending to frontend
    if (cloned.config.geminiApiKey) {
      cloned.config.geminiApiKey = '••••••••' + cloned.config.geminiApiKey.slice(-4);
    }
    if (cloned.config.anthropicApiKey) {
      cloned.config.anthropicApiKey = '••••••••' + cloned.config.anthropicApiKey.slice(-4);
    }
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
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(STATE_FILE, JSON.stringify(stateToSave, null, 2), 'utf-8');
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
