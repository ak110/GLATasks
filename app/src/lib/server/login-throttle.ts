import { isIPv6 } from "node:net";
import { processState } from "#lib/server/process-state.ts";

const FREE_FAILURES = 5;
const MAX_WAIT_MS = 60_000;
const FORGET_MS = 3_600_000;
const MAX_ENTRIES = 10_000;
const MAX_TICKETS_PER_ACCOUNT = 1_000;

interface Failures {
  count: number;
  last: number;
}
interface AccountFailures extends Failures {
  // pyfltr: allow-comment — 接続元ごとの、次に照合する時刻。ほかの接続元の失敗では延びない。
  tickets: Map<string, number>;
}

export type Admission =
  | { admitted: false; retryAfterMs: number }
  | {
      admitted: true;
      succeeded: () => void;
      failed: () => number;
      cancelled: () => void;
    };

function emptyState() {
  return {
    sources: new Map<string, Failures>(),
    accounts: new Map<string, AccountFailures>(),
  };
}

function waitMs(count: number): number {
  if (count < FREE_FAILURES) return 0;
  return Math.min(MAX_WAIT_MS, 1000 * 2 ** (count - FREE_FAILURES));
}

function put<T>(map: Map<string, T>, key: string, value: T, limit: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}

function current<T extends Failures>(
  map: Map<string, T>,
  key: string,
  now: number,
): T | undefined {
  const entry = map.get(key);
  if (entry && now - entry.last < FORGET_MS) return entry;
  map.delete(key);
  return undefined;
}

/**
 * パスワードの照合を許すかを決める。許した要求は、並行する要求がすり抜けないよう照合の前に失敗として数える。
 *
 * pyfltr: allow-comment — アカウントの待ちは、接続元ごとに最初に断った時刻で決めて固定する。
 * 「最後の失敗からの時間」で待たせると、他人が期限の直後に失敗し続けるだけで本人が入れなくなる。
 */
export function createLoginThrottle(state = emptyState()) {
  const { sources, accounts } = state;

  return function admit(
    source: string,
    account: string,
    now = performance.now(),
  ): Admission {
    const sourceEntry = current(sources, source, now);
    const accountEntry = current(accounts, account, now);
    let until = sourceEntry
      ? sourceEntry.last + waitMs(sourceEntry.count)
      : now;
    if (accountEntry && waitMs(accountEntry.count) > 0) {
      let ticket = accountEntry.tickets.get(source);
      if (ticket === undefined) {
        ticket = accountEntry.last + waitMs(accountEntry.count);
        put(accountEntry.tickets, source, ticket, MAX_TICKETS_PER_ACCOUNT);
      }
      until = Math.max(until, ticket);
    }
    if (until > now) return { admitted: false, retryAfterMs: until - now };

    const previousLast = sourceEntry?.last ?? now;
    const nextSource = { count: (sourceEntry?.count ?? 0) + 1, last: now };
    put(sources, source, nextSource, MAX_ENTRIES);
    const nextAccount: AccountFailures = {
      count: (accountEntry?.count ?? 0) + 1,
      last: now,
      tickets: accountEntry?.tickets ?? new Map(),
    };
    put(accounts, account, nextAccount, MAX_ENTRIES);
    put(
      nextAccount.tickets,
      source,
      now + waitMs(nextAccount.count),
      MAX_TICKETS_PER_ACCOUNT,
    );

    function undoSource() {
      const entry = sources.get(source);
      if (!entry) return;
      entry.count--;
      if (entry.last === now) entry.last = previousLast;
      if (entry.count <= 0) sources.delete(source);
    }
    return {
      admitted: true,
      succeeded() {
        undoSource();
        accounts.delete(account);
      },
      failed() {
        return Math.max(waitMs(nextSource.count), waitMs(nextAccount.count));
      },
      cancelled() {
        undoSource();
        const entry = accounts.get(account);
        if (entry && --entry.count <= 0) accounts.delete(account);
      },
    };
  };
}

export const admitLogin = createLoginThrottle(
  processState("auth.loginThrottle", emptyState),
);

export function loginSource(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (!isIPv6(address)) return address;
  const [head, tail] = address.split("%")[0].split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(":") : [];
    while (groups.length + rest.length < 8) groups.push("0");
    groups.push(...rest);
  }
  return groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(":");
}

export function unknownAccount(user: string): string {
  return user
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trimEnd()
    .slice(0, 80);
}
