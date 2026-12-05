import fs from 'fs';
import path from 'path';
import type { OfficeRuntimeState } from '../shared/types';
import { createDefaultOfficeState } from '../server/defaults';

const STATE_FILE = path.resolve(process.cwd(), 'data', 'office-state.json');

/**
 * Write JSON atomically via a temporary file + rename so concurrent MCP readers
 * never observe a truncated file.
 */
export function atomicWriteJsonSync(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const json = JSON.stringify(data, null, 2);
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, json, 'utf-8');
  try {
    fs.renameSync(tmpFile, filePath);
  } catch (err) {
    try {
      fs.writeFileSync(filePath, json, 'utf-8');
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
    if (!fs.existsSync(filePath)) throw err;
  }
}

export function readOfficeState(): OfficeRuntimeState {
  if (fs.existsSync(STATE_FILE)) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const raw = fs.readFileSync(STATE_FILE, 'utf-8');
        if (raw.trim().length > 0) {
          return JSON.parse(raw) as OfficeRuntimeState;
        }
      } catch (err) {
        if (attempt === 2) {
          console.error('[shared-state] Failed to read office-state.json:', err);
        }
      }
    }
  }
  return createDefaultOfficeState();
}

export function writeOfficeState(state: OfficeRuntimeState) {
  atomicWriteJsonSync(STATE_FILE, state);
}

export async function notifyOfficeUi(payload: Record<string, unknown>) {
  const port = Number(process.env.PORT || 3001);
  try {
    await fetch(`http://localhost:${port}/api/webhooks/external`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Office UI server may not be running during standalone MCP calls
  }
}

export async function reportJobProgress(params: {
  jobId?: string;
  percent: number;
  label: string;
}) {
  const port = Number(process.env.PORT || 3001);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1800);
  try {
    await fetch(`http://localhost:${port}/api/webhooks/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify(params),
    });
  } catch {
    // Non-blocking progress update
  } finally {
    clearTimeout(t);
  }
}
