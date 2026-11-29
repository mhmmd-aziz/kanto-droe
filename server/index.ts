import express from 'express';
import cors from 'cors';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { WebSocketServer } from 'ws';
import type {
  AgentId,
  FloorId,
  GoogleFlowAccount,
  ModelId,
  OfficeConfig,
  SkillDefinition,
  UploadAccount,
  WorkerNodeId,
} from '../shared/types';
import { officeStore } from './store';
import { officeOrchestrator } from './orchestrator';
import { handleWorkerChat, WORKER_PERSONAS } from './chat';
import {
  buildClaudeDesktopConfig,
  buildLangGraphPythonScript,
  buildN8nWorkflowJson,
} from './blueprints';

const PORT = Number(process.env.PORT || 3001);

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Health & Full State
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'kantor-ai-virtual-office', time: new Date().toISOString() });
});

app.get('/api/state', (_req, res) => {
  res.json(officeStore.getPublicState());
});

// Batch & Cycle Execution Controls
app.post('/api/batch/start', (req, res) => {
  const count = typeof req.body?.count === 'number' ? Math.max(1, Math.min(100, req.body.count)) : undefined;
  officeOrchestrator.startBatch(count);
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/single', (_req, res) => {
  officeOrchestrator.startBatch(1);
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/pause', (_req, res) => {
  officeOrchestrator.pauseBatch();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/resume', (_req, res) => {
  officeOrchestrator.resumeBatch();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/stop', (_req, res) => {
  officeOrchestrator.stopBatch();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

app.post('/api/batch/reset-day', (_req, res) => {
  officeOrchestrator.resetDailyCounters();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

// Office Config Updates
app.patch('/api/config', (req, res) => {
  const state = officeStore.getState();
  const patch = req.body as Partial<OfficeConfig>;

  // Preserve unmasked API keys if client sends masked placeholder back
  const nextGemini =
    typeof patch.geminiApiKey === 'string' && !patch.geminiApiKey.startsWith('••••')
      ? patch.geminiApiKey
      : state.config.geminiApiKey;
  const nextAnthropic =
    typeof patch.anthropicApiKey === 'string' && !patch.anthropicApiKey.startsWith('••••')
      ? patch.anthropicApiKey
      : state.config.anthropicApiKey;

  state.config = {
    ...state.config,
    ...patch,
    geminiApiKey: nextGemini,
    anthropicApiKey: nextAnthropic,
  };
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, config: officeStore.getPublicState().config });
});

// Agent Model / Prompt / Skills Updates
app.patch('/api/agents/:agentId', (req, res) => {
  const agentId = req.params.agentId as AgentId;
  const state = officeStore.getState();
  if (!state.agents[agentId]) {
    res.status(404).json({ error: 'Agent not found' });
    return;
  }

  const { modelId, systemPrompt, skillIds, memoryResetPerCycle } = req.body as {
    modelId?: ModelId;
    systemPrompt?: string;
    skillIds?: string[];
    memoryResetPerCycle?: boolean;
  };

  if (modelId) state.agents[agentId].modelId = modelId;
  if (typeof systemPrompt === 'string') state.agents[agentId].systemPrompt = systemPrompt;
  if (Array.isArray(skillIds)) state.agents[agentId].skillIds = skillIds;
  if (typeof memoryResetPerCycle === 'boolean') state.agents[agentId].memoryResetPerCycle = memoryResetPerCycle;

  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, agent: state.agents[agentId] });
});

// Quick Brain Architecture Presets (Hybrid / All Flash / All Sonnet / All Pro)
app.post('/api/agents/preset', (req, res) => {
  const preset = req.body?.preset as 'hybrid' | 'all_flash' | 'all_sonnet' | 'all_pro';
  const state = officeStore.getState();

  if (preset === 'hybrid') {
    state.agents.analisis.modelId = 'gemini-2.5-flash';
    state.agents.editor.modelId = 'claude-3.7-sonnet';
    state.agents.upload.modelId = 'gemini-2.5-flash';
    state.agents.manajer.modelId = 'gemini-2.5-flash';
  } else if (preset === 'all_flash') {
    state.agents.analisis.modelId = 'gemini-2.5-flash';
    state.agents.editor.modelId = 'gemini-3-flash';
    state.agents.upload.modelId = 'gemini-2.5-flash';
    state.agents.manajer.modelId = 'gemini-2.5-flash';
  } else if (preset === 'all_sonnet') {
    state.agents.analisis.modelId = 'claude-3.5-sonnet';
    state.agents.editor.modelId = 'claude-3.7-sonnet';
    state.agents.upload.modelId = 'claude-3.5-sonnet';
    state.agents.manajer.modelId = 'claude-3.5-sonnet';
  } else if (preset === 'all_pro') {
    state.agents.analisis.modelId = 'gemini-2.5-pro';
    state.agents.editor.modelId = 'gemini-2.5-pro';
    state.agents.upload.modelId = 'gemini-2.5-flash';
    state.agents.manajer.modelId = 'gemini-2.5-pro';
  }

  officeOrchestrator.emitEvent({
    type: 'state_sync',
    label: `Preset Otak AI diterapkan: ${preset.toUpperCase()}`,
  });
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, state: officeStore.getPublicState() });
});

// Skills Management
app.put('/api/skills/:skillId', (req, res) => {
  const state = officeStore.getState();
  const skill = state.skills.find((s) => s.id === req.params.skillId);
  if (!skill) {
    res.status(404).json({ error: 'Skill not found' });
    return;
  }
  const patch = req.body as Partial<SkillDefinition>;
  if (typeof patch.name === 'string') skill.name = patch.name;
  if (typeof patch.description === 'string') skill.description = patch.description;
  if (typeof patch.content === 'string') {
    skill.content = patch.content;
    skill.tokenFootprint = Math.max(250, Math.round(patch.content.length / 3.6));
  }
  skill.updatedAt = new Date().toISOString();
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, skill });
});

// Google Flow Pool Management
app.post('/api/flow-accounts', (req, res) => {
  const state = officeStore.getState();
  const { label, email, dailyLimit } = req.body as Partial<GoogleFlowAccount>;
  const newAcc: GoogleFlowAccount = {
    id: `flow-${Date.now().toString(36)}`,
    label: label || `Flow Pool #0${state.flowAccounts.length + 1}`,
    email: email || `studio.flow0${state.flowAccounts.length + 1}@kantor-ai.id`,
    dailyLimit: typeof dailyLimit === 'number' ? Math.max(1, dailyLimit) : 8,
    usedToday: 0,
    status: 'active',
    cookieHealth: 'valid',
    cooldownUntil: null,
    lastUsedAt: null,
    lastError: null,
    rotationsToday: 0,
  };
  state.flowAccounts.push(newAcc);
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, account: newAcc });
});

app.patch('/api/flow-accounts/:id', (req, res) => {
  const state = officeStore.getState();
  const acc = state.flowAccounts.find((a) => a.id === req.params.id);
  if (!acc) {
    res.status(404).json({ error: 'Account not found' });
    return;
  }
  Object.assign(acc, req.body);
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, account: acc });
});

app.delete('/api/flow-accounts/:id', (req, res) => {
  const state = officeStore.getState();
  state.flowAccounts = state.flowAccounts.filter((a) => a.id !== req.params.id);
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true });
});

app.post('/api/flow-accounts/rotate', (req, res) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Simulasi insufficient_credits / rate_limit_exceeded';
  const next = officeOrchestrator.triggerManualFlowRotation(reason);
  res.json({ ok: true, activeAccount: next });
});

app.post('/api/flow-accounts/recharge', (_req, res) => {
  const state = officeStore.getState();
  state.flowAccounts.forEach((acc) => {
    if (acc.status !== 'disabled') {
      acc.usedToday = 0;
      acc.status = 'active';
      acc.lastError = null;
      acc.cookieHealth = 'valid';
    }
  });
  officeOrchestrator.emitEvent({
    type: 'state_sync',
    fromNode: 'flow_pool',
    color: '#10b981',
    label: 'Seluruh akun Google Flow Pool diisi ulang (Reset Kredit Harian)',
  });
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true });
});

// Upload Accounts & Anti-Shadowban Config
app.patch('/api/upload-accounts/:id', (req, res) => {
  const state = officeStore.getState();
  const acc = state.uploadAccounts.find((a) => a.id === req.params.id);
  if (!acc) {
    res.status(404).json({ error: 'Upload account not found' });
    return;
  }
  const patch = req.body as Partial<UploadAccount>;
  Object.assign(acc, patch);
  officeStore.scheduleSave();
  officeOrchestrator.broadcastState();
  res.json({ ok: true, account: acc });
});

// Blueprints for n8n / LangGraph / Claude Desktop
app.get('/api/blueprints', (_req, res) => {
  const state = officeStore.getPublicState();
  res.json({
    claudeDesktopConfig: buildClaudeDesktopConfig(process.cwd()),
    langGraphPython: buildLangGraphPythonScript(state),
    n8nWorkflow: buildN8nWorkflowJson(state),
  });
});

// Interactive Worker & Reminder Chat
app.get('/api/workers', (_req, res) => {
  res.json({ workers: Object.values(WORKER_PERSONAS) });
});

app.post('/api/chat', async (req, res) => {
  try {
    const { workerId, message } = req.body as { workerId?: WorkerNodeId; message?: string };
    if (!workerId || !message?.trim()) {
      res.status(400).json({ error: 'workerId dan message wajib diisi' });
      return;
    }
    const result = await handleWorkerChat(workerId, message);
    res.json({ ok: true, ...result, state: officeStore.getPublicState() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Chat gagal' });
  }
});

// Walking Reminders Management
app.post('/api/reminders/:id/dismiss', (req, res) => {
  officeOrchestrator.dismissReminder(req.params.id);
  res.json({ ok: true });
});

app.post('/api/reminders/trigger', (req, res) => {
  const floor = (req.body?.floor as FloorId) || 'tiktok';
  const state = officeStore.getState();
  const remaining = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status === 'active' ? Math.max(0, a.dailyLimit - a.usedToday) : 0),
    0
  );
  const rem = officeOrchestrator.pushReminder({
    severity: remaining < 20 ? 'warn' : 'info',
    floor,
    speakerId: floor === 'tiktok' ? 'reminder-floor1' : 'reminder-floor2',
    speakerName:
      floor === 'tiktok' ? 'Kiki (Pengingat Lt.1)' : 'Bima (Pengingat Lt.2)',
    title: `Laporan Patroli ${floor === 'tiktok' ? 'Lantai 1 TikTok' : 'Lantai 2 Shopee'}`,
    message: `Progres saat ini ${state.metrics.videosCompleted}/${state.config.targetVideosPerDay} video, sisa kredit Flow ${remaining}. Klik untuk mengobrol atau beri instruksi.`,
    suggestedAction:
      remaining < 20
        ? { label: 'Isi Ulang Pool', endpoint: '/api/flow-accounts/recharge' }
        : { label: 'Jalankan 1 Tiket', endpoint: '/api/batch/single' },
  });
  res.json({ ok: true, reminder: rem });
});

// External Webhook Receiver (for n8n / LangGraph / Python scripts to animate the 3D Virtual Office!)
app.post('/api/webhooks/external', (req, res) => {
  const { type, fromNode, toNode, label, detail, color } = req.body as {
    type?: string;
    fromNode?: AgentId | 'mcp_rack' | 'flow_pool' | 'upload_gate';
    toNode?: AgentId | 'mcp_rack' | 'flow_pool' | 'upload_gate';
    label?: string;
    detail?: string;
    color?: string;
  };

  const event = officeOrchestrator.emitEvent({
    type: (type as never) || 'packet_transfer',
    fromNode,
    toNode,
    label: label || 'External Orchestrator Event',
    detail,
    color: color || '#38bdf8',
  });

  if (type === 'memory_reset') {
    const state = officeStore.getState();
    (Object.keys(state.agents) as AgentId[]).forEach((id) => {
      state.agents[id].currentContextTokens = 0;
    });
    state.metrics.memoryResetsCount += 1;
    officeOrchestrator.broadcastState();
  }

  res.json({ ok: true, event });
});

// Serve built frontend in production if dist/ exists
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
officeOrchestrator.attachWebSocketServer(wss);

server.listen(PORT, () => {
  console.log(`[KANTOR AI] Server & WebSocket berjalan di http://localhost:${PORT}`);
});
