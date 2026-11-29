import path from 'path';
import type { OfficeRuntimeState } from '../shared/types';

export function buildClaudeDesktopConfig(workspaceRoot: string = process.cwd()) {
  const mcpPath = (file: string) => path.join(workspaceRoot, 'mcp-servers', file);
  return {
    mcpServers: {
      'shopee-tiktok-trends': {
        command: 'npx',
        args: ['tsx', mcpPath('shopee-tiktok-mcp.ts')],
      },
      'google-flow-pool': {
        command: 'npx',
        args: ['tsx', mcpPath('google-flow-mcp.ts')],
      },
      'affiliate-upload-guard': {
        command: 'npx',
        args: ['tsx', mcpPath('affiliate-upload-mcp.ts')],
      },
      'office-manager-memory': {
        command: 'npx',
        args: ['tsx', mcpPath('office-manager-mcp.ts')],
      },
    },
  };
}

export function buildLangGraphPythonScript(state: OfficeRuntimeState): string {
  return `"""
KANTOR AI — LangGraph Multi-Agent Affiliate Office (30 Video/Hari)
Menghubungkan Agen Analisis -> Editor+Skill -> Upload -> Manajer
serta mengirim event live ke Virtual Office 3D di http://localhost:3001/api/webhooks/external
"""
import time
import random
import requests
from typing import TypedDict, List, Dict, Any
from langgraph.graph import StateGraph, END

OFFICE_WEBHOOK = "http://localhost:3001/api/webhooks/external"

class VideoCycleState(TypedDict):
    cycle_number: int
    product: Dict[str, Any]
    storyboard_12_panel: List[Dict[str, str]]
    flow_account_used: str
    video_asset_id: str
    upload_result: Dict[str, Any]
    tokens_used: int

def emit_3d_event(event_type: str, from_node: str, to_node: str, label: str):
    try:
        requests.post(OFFICE_WEBHOOK, json={
            "type": event_type,
            "fromNode": from_node,
            "toNode": to_node,
            "label": label,
        }, timeout=1.5)
    except Exception:
        pass

def agen_analisis(state: VideoCycleState):
    # Otak: ${state.agents.analisis.modelId} (~3.000 - 5.000 token)
    emit_3d_event("packet_transfer", "mcp_rack", "analisis", "Fetch produk viral Shopee/TikTok")
    return {
        **state,
        "tokens_used": state.get("tokens_used", 0) + 4100
    }

def agen_editor_skill(state: VideoCycleState):
    # Otak: ${state.agents.editor.modelId} (~6.000 - 10.000 token + 12-Panel Skill)
    emit_3d_event("packet_transfer", "analisis", "editor", "Racik 12-Panel Storyboard & Subtitle")
    # MCP google-flow-mcp otomatis merotasi 7 akun jika insufficient_credits / rate_limit_exceeded
    emit_3d_event("packet_transfer", "editor", "flow_pool", "Call Google Flow MCP (10s render)")
    return {
        **state,
        "tokens_used": state.get("tokens_used", 0) + 8400
    }

def agen_upload(state: VideoCycleState):
    # Otak: ${state.agents.upload.modelId} + Anti-Shadowban Random Jitter
    delay_sec = random.randint(180, 420)
    emit_3d_event("upload_jitter", "editor", "upload", f"Anti-shadowban delay {delay_sec}s")
    return {
        **state,
        "tokens_used": state.get("tokens_used", 0) + 1550
    }

def agen_manajer_reset(state: VideoCycleState):
    # Otak: ${state.agents.manajer.modelId} — WAJIB reset memory setelah 1 video
    emit_3d_event("memory_reset", "manajer", "analisis", "QA Selesai & Reset Context Memory")
    return {
        **state,
        "tokens_used": state.get("tokens_used", 0) + 950
    }

workflow = StateGraph(VideoCycleState)
workflow.add_node("analisis", agen_analisis)
workflow.add_node("editor", agen_editor_skill)
workflow.add_node("upload", agen_upload)
workflow.add_node("manajer", agen_manajer_reset)

workflow.set_entry_point("analisis")
workflow.add_edge("analisis", "editor")
workflow.add_edge("editor", "upload")
workflow.add_edge("upload", "manajer")
workflow.add_edge("manajer", END)

app = workflow.compile()

if __name__ == "__main__":
    for cycle in range(1, ${state.config.targetVideosPerDay} + 1):
        # PENTING: Inisialisasi state fresh tiap 1 video (cegah pembengkakan context window!)
        result = app.invoke({"cycle_number": cycle, "product": {}, "storyboard_12_panel": [], "flow_account_used": "", "video_asset_id": "", "upload_result": {}, "tokens_used": 0})
        print(f"Video #{cycle} selesai: {result['tokens_used']} tokens")
        time.sleep(2)
`;
}

export function buildN8nWorkflowJson(state: OfficeRuntimeState) {
  return {
    name: `Kantor Virtual AI - ${state.config.targetVideosPerDay} Video Affiliate/Hari`,
    nodes: [
      {
        id: 'cron-daily',
        name: 'Jadwal Harian (30 Video Terdistribusi)',
        type: 'n8n-nodes-base.scheduleTrigger',
        position: [120, 240],
        parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 35 }] } },
      },
      {
        id: 'agent-analisis',
        name: `Agen Analisis (${state.agents.analisis.modelId})`,
        type: '@n8n/n8n-nodes-langchain.agent',
        position: [380, 240],
        parameters: {
          systemMessage: state.agents.analisis.systemPrompt,
          mcpServer: 'shopee-tiktok-trends',
        },
      },
      {
        id: 'agent-editor',
        name: `Agen Editor + 12-Panel Skill (${state.agents.editor.modelId})`,
        type: '@n8n/n8n-nodes-langchain.agent',
        position: [660, 240],
        parameters: {
          systemMessage: state.agents.editor.systemPrompt,
          mcpServer: 'google-flow-pool',
        },
      },
      {
        id: 'wait-jitter',
        name: 'Anti-Shadowban Random Delay',
        type: 'n8n-nodes-base.wait',
        position: [920, 240],
        parameters: { amount: '={{ Math.floor(Math.random() * 240) + 180 }}', unit: 'seconds' },
      },
      {
        id: 'agent-upload',
        name: `Agen Upload (${state.agents.upload.modelId})`,
        type: '@n8n/n8n-nodes-langchain.agent',
        position: [1180, 240],
        parameters: {
          systemMessage: state.agents.upload.systemPrompt,
          mcpServer: 'affiliate-upload-guard',
        },
      },
      {
        id: 'agent-manajer-reset',
        name: `Agen Manajer & Reset Memory (${state.agents.manajer.modelId})`,
        type: 'n8n-nodes-base.httpRequest',
        position: [1440, 240],
        parameters: {
          url: 'http://localhost:3001/api/webhooks/external',
          method: 'POST',
          body: { type: 'memory_reset', fromNode: 'manajer', label: 'Siklus selesai - Reset Memory' },
        },
      },
    ],
    connections: {
      'Jadwal Harian (30 Video Terdistribusi)': { main: [[{ node: `Agen Analisis (${state.agents.analisis.modelId})`, type: 'main', index: 0 }]] },
      [`Agen Analisis (${state.agents.analisis.modelId})`]: { main: [[{ node: `Agen Editor + 12-Panel Skill (${state.agents.editor.modelId})`, type: 'main', index: 0 }]] },
      [`Agen Editor + 12-Panel Skill (${state.agents.editor.modelId})`]: { main: [[{ node: 'Anti-Shadowban Random Delay', type: 'main', index: 0 }]] },
      'Anti-Shadowban Random Delay': { main: [[{ node: `Agen Upload (${state.agents.upload.modelId})`, type: 'main', index: 0 }]] },
      [`Agen Upload (${state.agents.upload.modelId})`]: { main: [[{ node: `Agen Manajer & Reset Memory (${state.agents.manajer.modelId})`, type: 'main', index: 0 }]] },
    },
  };
}
