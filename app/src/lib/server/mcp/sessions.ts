import { logFailure } from "#lib/server/service-log.ts";
import {
  onProcessShutdown,
  processInterval,
  processState,
} from "../process-state";

const SESSION_IDLE_MS = 24 * 60 * 60 * 1000;

const EXPIRE_INTERVAL_MS = 60 * 1000;

export const MAX_SESSIONS = 100;

type McpSession<T> = { userId: number; transport: T; lastRequestAt: number };

export type McpSessionEntries<T> = Map<string, McpSession<T>>;

export class McpSessions<T extends { close(): Promise<void> }> {
  constructor(
    private readonly entries: McpSessionEntries<T> = new Map(),
    private readonly now: () => number = Date.now,
  ) {}

  set(id: string, userId: number, transport: T): void {
    if (!this.entries.has(id) && this.entries.size >= MAX_SESSIONS) {
      this.evictLeastRecent();
    }
    this.entries.set(id, { userId, transport, lastRequestAt: this.now() });
  }

  private evictLeastRecent(): void {
    let oldest: [string, McpSession<T>] | undefined;
    for (const item of this.entries) {
      if (!oldest || item[1].lastRequestAt < oldest[1].lastRequestAt) {
        oldest = item;
      }
    }
    if (!oldest) return;
    this.entries.delete(oldest[0]);
    void oldest[1].transport.close().catch(() => logFailure("mcp_close"));
  }

  get(id: string, userId: number): T | undefined {
    const entry = this.entries.get(id);
    if (!entry || entry.userId !== userId) return undefined;
    if (this.now() - entry.lastRequestAt >= SESSION_IDLE_MS) {
      this.entries.delete(id);
      void entry.transport.close().catch(() => logFailure("mcp_close"));
      return undefined;
    }
    entry.lastRequestAt = this.now();
    return entry.transport;
  }

  delete(id: string, userId: number): void {
    if (this.entries.get(id)?.userId !== userId) return;
    this.entries.delete(id);
  }

  async closeAll(): Promise<void> {
    const entries = [...this.entries.values()];
    this.entries.clear();
    for (const entry of entries) {
      try {
        await entry.transport.close();
      } catch {
        logFailure("mcp_close");
      }
    }
  }

  async expire(): Promise<void> {
    for (const [id, entry] of this.entries) {
      if (this.now() - entry.lastRequestAt < SESSION_IDLE_MS) continue;
      this.entries.delete(id);
      try {
        await entry.transport.close();
      } catch {
        logFailure("mcp_close");
      }
    }
  }
}

export function ownMcpSessions<T extends { close(): Promise<void> }>(): {
  sessions: McpSessions<T>;
  stop(): Promise<void>;
} {
  const sessions = new McpSessions<T>(
    processState<McpSessionEntries<T>>("mcp.sessions", () => new Map()),
  );
  const cleanup = processInterval(
    "mcp.sessions.expire",
    EXPIRE_INTERVAL_MS,
    () => void sessions.expire(),
    { unref: true },
  );
  cleanup.start();
  onProcessShutdown("mcp.sessions", () => void sessions.closeAll());
  return {
    sessions,
    async stop() {
      cleanup.stop();
      await sessions.closeAll();
    },
  };
}
