import { writeFile } from "node:fs/promises";
import { test } from "@playwright/test";
import type { Page } from "@playwright/test";

const phases = ["open-login", "login", "logout", "back"] as const;
type Phase = (typeof phases)[number];
type Observation<T> =
  | { state: "observed"; value: T }
  | { state: "not-applicable" | "not-observed" };

const notObserved = { state: "not-observed" } as const;
const notApplicable = { state: "not-applicable" } as const;

function observed<T>(value: T): Observation<T> {
  return { state: "observed", value };
}

function route(url: URL | null) {
  switch (url?.pathname) {
    case "/":
      return "tasks";
    case "/auth/login":
      return "login";
    case "/auth/logout":
      return "logout";
    default:
      return "other";
  }
}

type Route = ReturnType<typeof route>;
type Navigation = {
  kind: "document" | "same-document";
  route: Route;
  bfcache: Observation<boolean>;
  loader?: string;
};
type HttpRequest = {
  route: Route;
  response: Observation<{ status: number; fromServiceWorker: boolean }>;
};
type CookieSample = {
  empty: boolean;
  matchingNames: string[];
};

async function observe<T>(read: () => Promise<T>): Promise<Observation<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read().then(observed),
      new Promise<typeof notObserved>((resolve) => {
        timer = setTimeout(() => resolve(notObserved), 500);
      }),
    ]);
  } catch {
    return notObserved;
  } finally {
    clearTimeout(timer);
  }
}

function stream<T>(values: T[], ready: boolean, completed: boolean) {
  return values.length > 0 || (ready && completed)
    ? observed(values)
    : notObserved;
}

function emptyPhase() {
  return {
    status: "not-started" as "not-started" | "started" | "completed",
    navigations: [] as Navigation[],
    requests: new Map<string, HttpRequest[]>(),
    serviceWorker: notObserved as Observation<boolean>,
    cookies: notObserved as Observation<CookieSample>,
  };
}

class LogoutHistoryDiagnostics {
  private readonly records = {
    "open-login": emptyPhase(),
    login: emptyPhase(),
    logout: emptyPhase(),
    back: emptyPhase(),
  };
  private phase?: Phase;
  private page?: Page;
  private sawNavigationEvents = false;
  private sawRequests = false;
  private sessionCookieName?: string;
  private readonly cleanupCallbacks: Array<() => Promise<unknown>> = [];

  constructor(private readonly origin: string | undefined) {}

  private applicationUrl(url: string): URL | null {
    const parsed = URL.parse(url);
    return parsed?.origin === this.origin ? parsed : null;
  }

  async watch(page: Page) {
    this.page = page;
    const session = await observe(() => page.context().newCDPSession(page));
    if (session.state !== "observed") return;
    const cdp = session.value;
    let mainFrameId: string | undefined;
    cdp.on("Page.frameNavigated", ({ frame, type }) => {
      if (frame.parentId !== undefined) return;
      mainFrameId = frame.id;
      if (!this.phase) return;
      this.records[this.phase].navigations.push({
        kind: "document",
        route: route(this.applicationUrl(frame.url)),
        loader: type === "Navigation" ? frame.loaderId : undefined,
        bfcache:
          this.phase !== "back"
            ? notApplicable
            : type === "Navigation" || type === "BackForwardCacheRestore"
              ? observed(type === "BackForwardCacheRestore")
              : notObserved,
      });
    });
    cdp.on("Page.navigatedWithinDocument", ({ frameId, url }) => {
      if (frameId !== mainFrameId || !this.phase) return;
      this.records[this.phase].navigations.push({
        kind: "same-document",
        route: route(this.applicationUrl(url)),
        bfcache: notApplicable,
      });
    });
    const [enabled, frameTree] = await Promise.all([
      observe(() => cdp.send("Page.enable")),
      observe(() => cdp.send("Page.getFrameTree")),
    ]);
    this.sawNavigationEvents = enabled.state === "observed";
    if (frameTree.state === "observed")
      mainFrameId = frameTree.value.frameTree.frame.id;

    cdp.on("Network.requestWillBeSent", (event) => {
      if (
        !this.phase ||
        !mainFrameId ||
        event.frameId !== mainFrameId ||
        event.type !== "Document" ||
        !event.loaderId
      )
        return;
      const captures = this.records[this.phase].requests;
      const chain = captures.get(event.loaderId) ?? [];
      const preceding = chain.at(-1);
      if (preceding && event.redirectResponse) {
        preceding.response = observed({
          status: event.redirectResponse.status,
          fromServiceWorker: event.redirectResponse.fromServiceWorker ?? false,
        });
      }
      chain.push({
        route: route(this.applicationUrl(event.request.url)),
        response: notObserved,
      });
      captures.set(event.loaderId, chain);
    });
    cdp.on("Network.responseReceived", (event) => {
      if (
        !this.phase ||
        !mainFrameId ||
        event.frameId !== mainFrameId ||
        event.type !== "Document"
      )
        return;
      const request = this.records[this.phase].requests
        .get(event.loaderId)
        ?.at(-1);
      if (!request) return;
      request.response = observed({
        status: event.response.status,
        fromServiceWorker: event.response.fromServiceWorker ?? false,
      });
    });
    const network = await observe(() =>
      cdp.send("Network.enable", { maxPostDataSize: 0 }),
    );
    this.sawRequests =
      network.state === "observed" && mainFrameId !== undefined;
  }

  start(phase: Phase) {
    this.phase = phase;
    this.records[phase].status = "started";
  }

  async finish() {
    if (!this.phase) return;
    await this.sampleUnfinishedPhase();
    const record = this.records[this.phase];
    record.status = "completed";
    if (
      this.phase === "login" &&
      record.cookies.state === "observed" &&
      record.cookies.value.matchingNames.length === 1
    ) {
      this.sessionCookieName = record.cookies.value.matchingNames[0];
    }
  }

  async sampleUnfinishedPhase() {
    if (!this.phase || !this.page) return;
    const record = this.records[this.phase];
    if (record.status === "completed") return;
    const page = this.page;
    const url = this.applicationUrl(page.url());
    if (!url) {
      record.cookies = notApplicable;
      record.serviceWorker = notApplicable;
      return;
    }
    [record.cookies, record.serviceWorker] = await Promise.all([
      observe(async () => {
        const cookies = await page.context().cookies(url.href);
        return {
          empty: cookies.length === 0,
          matchingNames: cookies
            .filter(
              ({ httpOnly, secure, sameSite, path }) =>
                httpOnly && secure && sameSite === "None" && path === "/",
            )
            .map(({ name }) => name),
        };
      }),
      observe(() =>
        page.evaluate(() =>
          navigator.serviceWorker ? !!navigator.serviceWorker.controller : null,
        ),
      ).then((probe) => {
        if (probe.state !== "observed") return probe;
        return probe.value === null ? notApplicable : observed(probe.value);
      }),
    ]);
  }

  deferCleanup(callback: () => Promise<unknown>) {
    this.cleanupCallbacks.push(callback);
  }

  async cleanup() {
    const errors: unknown[] = [];
    for (const callback of this.cleanupCallbacks) {
      try {
        await callback();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) throw errors[0];
  }

  async save(path: string) {
    const results = phases.map((phase) => {
      const record = this.records[phase];
      const completed = record.status === "completed";
      const unmatched = new Map(record.requests);
      const navigations = record.navigations.map(
        ({ loader, ...navigation }) => {
          const requests = loader ? unmatched.get(loader) : undefined;
          if (loader && requests) unmatched.delete(loader);
          return {
            ...navigation,
            http: requests
              ? observed(requests)
              : navigation.kind === "same-document" ||
                  (navigation.bfcache.state === "observed" &&
                    navigation.bfcache.value)
                ? notApplicable
                : notObserved,
          };
        },
      );
      const cookies = record.cookies;
      const sessionCookie =
        cookies.state !== "observed"
          ? cookies
          : this.sessionCookieName
            ? observed(
                cookies.value.matchingNames.includes(this.sessionCookieName),
              )
            : cookies.value.empty
              ? observed(false)
              : notObserved;
      return {
        phase,
        status: record.status,
        navigations: stream(navigations, this.sawNavigationEvents, completed),
        uncommittedRequests: stream(
          [...unmatched.values()],
          this.sawRequests,
          completed,
        ),
        serviceWorker: record.serviceWorker,
        sessionCookie,
      };
    });
    await writeFile(path, JSON.stringify(results, null, 2) + "\n", "utf8");
  }
}

export const logoutHistoryTest = test.extend<{
  logoutHistory: LogoutHistoryDiagnostics;
}>({
  logoutHistory: async ({ baseURL }, use, testInfo) => {
    const diagnostics = new LogoutHistoryDiagnostics(
      baseURL === undefined ? undefined : URL.parse(baseURL)?.origin,
    );
    await use(diagnostics);
    const failed =
      testInfo.status === "failed" || testInfo.status === "timedOut";
    const save = async () => {
      try {
        await diagnostics.save(testInfo.outputPath("logout-history.json"));
      } catch {
        console.warn(
          "ログアウト履歴の診断を保存できませんでした。試行の出力先の書き込み権限と空き容量を確認してください。",
        );
      }
    };
    if (failed) {
      await diagnostics.sampleUnfinishedPhase();
      await save();
    }
    try {
      await diagnostics.cleanup();
    } catch (error) {
      if (!failed) {
        await save();
        throw error;
      }
      console.warn(
        "ログアウト履歴の試験の後片付けに失敗しました。試験用リストとChromiumが残っていないか確認してください。",
      );
    }
  },
});
