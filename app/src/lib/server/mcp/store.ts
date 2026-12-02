import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { getEnv } from "../env";
import { processState } from "../process-state";

export interface RegisteredClient {
  client_id: string;
  client_id_issued_at: number;
  client_secret?: string;
  client_secret_expires_at?: number;
  redirect_uris: string[];
  token_endpoint_auth_method: string;
  grant_types: string[];
  response_types: string[];
  scope?: string;
  client_name?: string;
}

export interface AuthorizationCodeRecord {
  code: string;
  client_id: string;
  redirect_uri: string;
  user_id: number;
  scope: string;
  code_challenge: string;
  code_challenge_method: string;
  resource?: string;
  expires_at: number;
}

const AUTH_CODE_TTL_SECONDS = 600;

function getClientsPath(): string {
  return path.join(getEnv().DATA_DIR, ".mcp_clients.json");
}

const MAX_REGISTERED_CLIENTS = 1000;

export class RegistrationCapacityError extends Error {}

type Clients = Map<string, RegisteredClient>;

const clientStore = processState<{
  clients?: Promise<Clients>;
  saved: Promise<unknown>;
}>("oauth.clients", () => ({ saved: Promise.resolve() }));

async function readClients(): Promise<Clients> {
  let raw: string;
  try {
    raw = await fs.readFile(getClientsPath(), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return new Map();
    throw error;
  }
  const clients = JSON.parse(raw) as RegisteredClient[];
  return new Map(clients.map((client) => [client.client_id, client]));
}

function loadClients(): Promise<Clients> {
  return (clientStore.clients ??= readClients().catch((error) => {
    delete clientStore.clients;
    throw error;
  }));
}

export async function getClient(
  clientId: string,
): Promise<RegisteredClient | null> {
  return (await loadClients()).get(clientId) ?? null;
}

export function registerClient(
  metadata: Omit<RegisteredClient, "client_id" | "client_id_issued_at">,
): Promise<RegisteredClient> {
  const pending = clientStore.saved.then(async () => {
    const clients = await loadClients();
    if (clients.size >= MAX_REGISTERED_CLIENTS)
      throw new RegistrationCapacityError();

    const client: RegisteredClient = {
      ...metadata,
      client_id: crypto.randomUUID(),
      client_id_issued_at: Math.floor(Date.now() / 1000),
    };
    const filePath = getClientsPath();
    const tmp = filePath + ".tmp";
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(tmp, JSON.stringify([...clients.values(), client]), {
      mode: 0o600,
    });
    await fs.rename(tmp, filePath);
    // pyfltr: allow-comment — 保存中や失敗時に認可・トークン経路から新しいクライアントを参照させない。
    clients.set(client.client_id, client);
    return client;
  });
  clientStore.saved = pending.catch(() => {});
  return pending;
}

const codes = processState<Map<string, AuthorizationCodeRecord>>(
  "oauth.codes",
  () => new Map(),
);

export function issueAuthorizationCode(
  params: Omit<AuthorizationCodeRecord, "code" | "expires_at">,
): string {
  pruneExpiredCodes();
  const code = crypto.randomBytes(32).toString("base64url");
  codes.set(code, {
    ...params,
    code,
    expires_at: Date.now() + AUTH_CODE_TTL_SECONDS * 1000,
  });
  return code;
}

export function consumeAuthorizationCode(
  code: string,
): AuthorizationCodeRecord | null {
  const record = codes.get(code);
  if (!record) return null;
  codes.delete(code);
  if (record.expires_at < Date.now()) return null;
  return record;
}

function pruneExpiredCodes(): void {
  const now = Date.now();
  for (const [key, value] of codes) {
    if (value.expires_at < now) codes.delete(key);
  }
}
