import path from 'path';
import fs from 'fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { McpServerInfo } from '../shared/types';
import { officeStore } from './store';

interface ActiveMcpConnection {
  client: Client;
  transport: StdioClientTransport;
}

const TSX_CLI = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');

function splitCommandArgs(rawCommand: string): { cmd: string; args: string[] } {
  const parts = rawCommand.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  const clean = parts.map((p) => p.replace(/^"|"$/g, ''));
  const cmd = clean[0] || '';
  const args = clean.slice(1);
  return { cmd, args };
}

function resolveLaunchSpec(srv: McpServerInfo): { command: string; args: string[] } {
  const builtInScript = srv.scriptPath ? path.resolve(process.cwd(), srv.scriptPath) : '';
  const isDefaultTsx =
    srv.command.trim().startsWith('npx tsx ') && builtInScript && fs.existsSync(builtInScript);

  if (isDefaultTsx && fs.existsSync(TSX_CLI)) {
    return {
      command: process.execPath,
      args: [TSX_CLI, builtInScript],
    };
  }

  const parsed = srv.args?.length
    ? { cmd: srv.command.trim(), args: srv.args }
    : splitCommandArgs(srv.command);

  let executable = parsed.cmd;
  if (process.platform === 'win32') {
    if (executable === 'npx') executable = 'npx.cmd';
    else if (executable === 'npm') executable = 'npm.cmd';
  }
  return { command: executable, args: parsed.args };
}

class McpClientManager {
  private connections = new Map<string, ActiveMcpConnection>();
  private connecting = new Map<string, Promise<McpServerInfo>>();

  public async connectAll(onUpdate?: () => void): Promise<McpServerInfo[]> {
    const servers = officeStore.getState().mcpServers;
    await Promise.all(
      servers.map((srv) =>
        this.connectServer(srv.id).catch(() => srv)
      )
    );
    if (onUpdate) onUpdate();
    return officeStore.getState().mcpServers;
  }

  public async connectServer(serverId: string): Promise<McpServerInfo> {
    const existingPromise = this.connecting.get(serverId);
    if (existingPromise) return existingPromise;

    const promise = (async () => {
      const state = officeStore.getState();
      const srv = state.mcpServers.find((s) => s.id === serverId);
      if (!srv) {
        throw new Error(`MCP server "${serverId}" tidak ditemukan.`);
      }

      await this.disconnectServer(serverId);

      const startedAt = Date.now();
      const spec = resolveLaunchSpec(srv);
      const mergedEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (typeof v === 'string') mergedEnv[k] = v;
      }
      if (state.config.geminiApiKey) mergedEnv.GEMINI_API_KEY = state.config.geminiApiKey;
      if (state.config.anthropicApiKey) mergedEnv.ANTHROPIC_API_KEY = state.config.anthropicApiKey;
      if (state.config.tiktokAccessToken) mergedEnv.TIKTOK_ACCESS_TOKEN = state.config.tiktokAccessToken;
      if (srv.env) {
        for (const [k, v] of Object.entries(srv.env)) {
          if (v && !v.startsWith('••••')) mergedEnv[k] = v;
        }
      }

      const transport = new StdioClientTransport({
        command: spec.command,
        args: spec.args,
        cwd: process.cwd(),
        env: mergedEnv,
      });

      const client = new Client({
        name: 'kantor-ai-orchestrator',
        version: '1.0.0',
      });

      try {
        await client.connect(transport);
        const toolList = await client.listTools();
        const elapsed = Date.now() - startedAt;

        this.connections.set(serverId, { client, transport });

        srv.connected = true;
        srv.lastError = null;
        srv.avgLatencyMs = Math.round(srv.avgLatencyMs * 0.6 + elapsed * 0.4);
        srv.tools = toolList.tools.map((t) => ({
          name: t.name,
          description: t.description || '',
        }));
        return srv;
      } catch (err) {
        await transport.close().catch(() => {});
        srv.connected = false;
        srv.errorsToday += 1;
        srv.lastError = err instanceof Error ? err.message : String(err);
        throw err;
      } finally {
        this.connecting.delete(serverId);
      }
    })();

    this.connecting.set(serverId, promise);
    return promise;
  }

  public isConnected(serverId: string): boolean {
    return this.connections.has(serverId);
  }

  public async ensureConnected(serverId: string): Promise<Client> {
    const existing = this.connections.get(serverId);
    if (existing) return existing.client;
    await this.connectServer(serverId);
    const connected = this.connections.get(serverId);
    if (!connected) {
      throw new Error(`MCP "${serverId}" gagal tersambung.`);
    }
    return connected.client;
  }

  public async callTool<T = Record<string, unknown>>(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
    timeoutMs = 360_000
  ): Promise<{ isError: boolean; rawText: string; data: T | null }> {
    const state = officeStore.getState();
    const srv = state.mcpServers.find((s) => s.id === serverId);
    const client = await this.ensureConnected(serverId);
    const start = Date.now();

    try {
      const result = await client.callTool(
        {
          name: toolName,
          arguments: args,
        },
        undefined,
        {
          timeout: timeoutMs,
          resetTimeoutOnProgress: true,
          maxTotalTimeout: timeoutMs + 60_000,
        }
      );

      const elapsed = Date.now() - start;
      if (srv) {
        srv.callsToday += 1;
        srv.lastCalledAt = new Date().toISOString();
        srv.avgLatencyMs = Math.round(srv.avgLatencyMs * 0.7 + elapsed * 0.3);
        if (result.isError) srv.errorsToday += 1;
      }

      const contentArr = Array.isArray(result.content) ? result.content : [];
      const rawText = contentArr
        .map((c) => (typeof c === 'object' && c !== null && 'text' in c ? String(c.text) : ''))
        .filter(Boolean)
        .join('\n');

      let parsed: T | null = null;
      try {
        parsed = JSON.parse(rawText) as T;
      } catch {
        parsed = null;
      }

      return {
        isError: Boolean(result.isError),
        rawText,
        data: parsed,
      };
    } catch (err) {
      if (srv) {
        srv.errorsToday += 1;
        srv.connected = false;
        srv.lastError = err instanceof Error ? err.message : String(err);
      }
      await this.disconnectServer(serverId);
      setTimeout(() => {
        void this.connectServer(serverId).catch(() => {});
      }, 1000);
      throw err;
    }
  }

  public async disconnectServer(serverId: string) {
    const conn = this.connections.get(serverId);
    if (conn) {
      this.connections.delete(serverId);
      await conn.transport.close().catch(() => {});
    }
  }

  public async closeAll() {
    const ids = Array.from(this.connections.keys());
    await Promise.all(ids.map((id) => this.disconnectServer(id)));
  }
}

export const mcpClientManager = new McpClientManager();
