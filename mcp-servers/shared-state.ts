import fs from 'fs';
import path from 'path';
import type { OfficeRuntimeState } from '../shared/types';
import { createDefaultOfficeState } from '../server/defaults';

const STATE_FILE = path.resolve(process.cwd(), 'data', 'office-state.json');

export function readOfficeState(): OfficeRuntimeState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as OfficeRuntimeState;
    }
  } catch {
    // Fallback
  }
  return createDefaultOfficeState();
}

export function writeOfficeState(state: OfficeRuntimeState) {
  const dir = path.dirname(STATE_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
}

export async function notifyOfficeUi(payload: Record<string, unknown>) {
  try {
    await fetch('http://localhost:3001/api/webhooks/external', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Office UI server may not be running during standalone MCP calls
  }
}
