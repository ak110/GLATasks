import { textUrls } from "#lib/text-urls.ts";

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    body?: string;
    signal?: AbortSignal;
    headers?: Record<string, string>;
  },
) => Promise<Response>;

export type XPostRef = { screenName: string; id: string };

export type XPostContent = {
  name: string;
  screenName: string;
  text: string;
  isJapanese?: boolean;
};

export type ShareIngestOptions = {
  fetch: FetchLike;
  timeoutMs?: number;
  log?: (message: string) => void;
  deeplApiKey?: string;
};

export const X_FETCH_TIMEOUT_MS = 3000;

export const X_POST_TEXT_MAX_CHARS = 200;

export const DEEPL_SOURCE_MAX_CHARS = 500;

const X_HOSTS = new Set([
  "x.com",
  "twitter.com",
  "www.x.com",
  "www.twitter.com",
  "mobile.x.com",
  "mobile.twitter.com",
]);

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "yclid",
  "igshid",
  "mc_cid",
  "mc_eid",
]);

export function findFirstUrl(value: string): string | undefined {
  return textUrls(value).next().value?.url;
}

/** AndroidのXアプリは`url`を空にしてURLを`text`側へ入れて渡す場合があるため、`text`・`title`からも探す。 */
export function extractUrl(params: {
  title: string;
  text: string;
  url: string;
}): string | undefined {
  const direct = params.url.trim();
  if (direct) return direct;
  return findFirstUrl(params.text) ?? findFirstUrl(params.title);
}

export function parseXPostUrl(raw: string): XPostRef | undefined {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }
  if (!X_HOSTS.has(parsed.hostname.toLowerCase())) return undefined;
  const match = parsed.pathname.match(/^\/([A-Za-z0-9_]+)\/status\/(\d+)/);
  if (!match) return undefined;
  return { screenName: match[1], id: match[2] };
}

export function normalizeUrl(raw: string): string {
  const post = parseXPostUrl(raw);
  if (post) return `https://x.com/${post.screenName}/status/${post.id}`;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return raw;
  }
  const keys = [...parsed.searchParams.keys()];
  const removable = keys.filter(
    (key) =>
      key.toLowerCase().startsWith("utm_") ||
      TRACKING_PARAMS.has(key.toLowerCase()),
  );
  if (removable.length === 0) return raw;
  for (const key of removable) parsed.searchParams.delete(key);
  return parsed.toString();
}

export function normalizeUrlsInText(value: string): string {
  let result = "";
  let offset = 0;
  for (const { url, start } of textUrls(value)) {
    result += value.slice(offset, start) + normalizeUrl(url);
    offset = start + url.length;
  }
  return result + value.slice(offset);
}

async function fetchJson(
  fetchFn: FetchLike,
  url: string,
  timeoutMs: number,
  request: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  } = {},
): Promise<{ status: number; body: unknown }> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = request.signal
    ? AbortSignal.any([timeoutSignal, request.signal])
    : timeoutSignal;
  const response = await fetchFn(url, {
    method: request.method,
    body: request.body,
    signal,
    headers: { Accept: "application/json", ...request.headers },
  });
  const body: unknown = await response.json();
  return { status: response.status, body };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

const TRANSLATION_PROBE_LENGTH = 120;
const SENTENCE_END = /[。！？\r\n]|[.!?](?=\s|$)/gu;
const ABBREVIATION_BEFORE_PERIOD = /(?:^|\s)(?:[A-Za-z]|[A-Z][a-z]{1,2})$/u;
const DEEPL_VERSION_WARNING =
  /older version of DeepL|ältere Version von DeepL|古いバージョンのDeepLを使用/iu;
const JAPANESE_CHAR_PATTERN =
  /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
const KANA_CHAR_PATTERN = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const UNDETERMINED_LANGS = new Set(["und", "qme", "zxx", "qht", "qam", "art"]);

function isJapaneseLanguage(
  lang: string | undefined,
  text: string,
  fallbackPattern: RegExp,
): boolean {
  const normalized = lang?.trim().toLowerCase();
  if (normalized && !UNDETERMINED_LANGS.has(normalized)) {
    return normalized === "ja" || normalized.startsWith("ja-");
  }
  return fallbackPattern.test(text);
}

function leadingSentence(text: string): string {
  for (const match of text.matchAll(SENTENCE_END)) {
    const before = text.slice(0, match.index);
    if (match[0] === "." && ABBREVIATION_BEFORE_PERIOD.test(before)) continue;
    return before;
  }
  return text.slice(0, TRANSLATION_PROBE_LENGTH);
}

export function parseFxTwitter(
  body: unknown,
  log: (message: string) => void = () => {},
): XPostContent | undefined {
  const root = asRecord(body);
  if (!root || root.code !== 200) return undefined;
  const tweet = asRecord(root.tweet);
  const author = asRecord(tweet?.author);
  const name = nonEmptyString(author?.name);
  const screenName = nonEmptyString(author?.screen_name);
  if (!tweet || !name || !screenName) return undefined;
  let translation = nonEmptyString(asRecord(tweet.translation)?.text);
  if (translation) {
    const firstSentence = leadingSentence(translation.trimStart());
    const reason = DEEPL_VERSION_WARNING.test(translation)
      ? "古いバージョンのDeepLに対する警告"
      : !JAPANESE_CHAR_PATTERN.test(firstSentence)
        ? "先頭の文に日本語がない"
        : undefined;
    if (reason) {
      log(`FxTwitter APIの訳を使わず原文で続行した（対応不要）: ${reason}`);
      translation = undefined;
    }
  }
  const original = nonEmptyString(tweet.text);
  const articleTitle = nonEmptyString(asRecord(tweet.article)?.title);
  const text = translation ?? original ?? articleTitle;
  if (!text) return undefined;
  const tweetLang = nonEmptyString(tweet.lang);
  const isJapanese = translation
    ? true
    : isJapaneseLanguage(tweetLang, text, JAPANESE_CHAR_PATTERN);
  return { name, screenName, text, isJapanese };
}

const HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g,
    (whole, entity: string) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        return String.fromCodePoint(parseInt(entity.slice(2), 16));
      }
      if (entity.startsWith("#"))
        return String.fromCodePoint(parseInt(entity.slice(1), 10));
      return HTML_ENTITIES[entity.toLowerCase()] ?? whole;
    },
  );
}

const OEMBED_TRAILING_LINK =
  /(?:\s*(?:https?:\/\/)?(?:t\.co|pic\.twitter\.com|pic\.x\.com)\/[A-Za-z0-9]+)+$/iu;

export function parseOEmbed(
  body: unknown,
  screenName: string,
): XPostContent | undefined {
  const root = asRecord(body);
  const name = nonEmptyString(root?.author_name);
  const html = nonEmptyString(root?.html);
  if (!name || !html) return undefined;
  const paragraph = html.match(/<p\b([^>]*)>([\s\S]*?)<\/p>/i);
  if (!paragraph) return undefined;
  const lang = paragraph[1].match(/\blang=["']([^"']+)["']/i)?.[1];
  const text = decodeHtmlEntities(
    paragraph[2].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""),
  )
    .replace(OEMBED_TRAILING_LINK, "")
    .trim();
  if (!text) return undefined;
  const isJapanese = isJapaneseLanguage(lang, text, KANA_CHAR_PATTERN);
  return { name, screenName, text, isJapanese };
}

type SourceName = "oembed" | "fxtwitter";

type SourceOutcome =
  | { kind: "ready"; source: SourceName; content: XPostContent }
  | { kind: "fallback"; source: SourceName; content: XPostContent }
  | undefined;

type SourceContext = {
  fetch: FetchLike;
  deeplApiKey?: string;
  timeoutMs: number;
  log: (message: string) => void;
  signal: AbortSignal;
  tryClaimDeepL: () => boolean;
};

async function finalizeSourceContent(
  source: SourceName,
  content: XPostContent,
  context: SourceContext,
): Promise<SourceOutcome> {
  if (content.isJapanese ?? JAPANESE_CHAR_PATTERN.test(content.text)) {
    return { kind: "ready", source, content };
  }
  if (!context.deeplApiKey || !context.tryClaimDeepL()) {
    return { kind: "fallback", source, content };
  }
  const translated = await translateWithDeepL(content.text, {
    fetch: context.fetch,
    apiKey: context.deeplApiKey,
    timeoutMs: context.timeoutMs,
    log: context.log,
    signal: context.signal,
  });
  if (context.signal.aborted) return undefined;
  if (translated) {
    return {
      kind: "ready",
      source,
      content: { ...content, text: translated, isJapanese: true },
    };
  }
  return { kind: "fallback", source, content };
}

async function fetchFromOEmbed(
  post: XPostRef,
  context: SourceContext,
): Promise<SourceOutcome> {
  const canonical = `https://x.com/${post.screenName}/status/${post.id}`;
  const oembedUrl = `https://publish.x.com/oembed?url=${encodeURIComponent(canonical)}&omit_script=1`;
  try {
    const { status, body } = await fetchJson(
      context.fetch,
      oembedUrl,
      context.timeoutMs,
      { signal: context.signal },
    );
    if (context.signal.aborted) return undefined;
    const content =
      status === 200 ? parseOEmbed(body, post.screenName) : undefined;
    if (content) return finalizeSourceContent("oembed", content, context);
    context.log(
      `X公式のoEmbedから投稿内容を取得できなかった（対応不要、HTTP ${status}）`,
    );
  } catch {
    if (!context.signal.aborted) {
      context.log(`X公式のoEmbedの取得に失敗した（対応不要）`);
    }
  }
  return undefined;
}

async function fetchFromFxTwitter(
  post: XPostRef,
  context: SourceContext,
): Promise<SourceOutcome> {
  const fxUrl = `https://api.fxtwitter.com/${post.screenName}/status/${post.id}/ja`;
  try {
    const { status, body } = await fetchJson(
      context.fetch,
      fxUrl,
      context.timeoutMs,
      { signal: context.signal },
    );
    if (context.signal.aborted) return undefined;
    const content =
      status === 200 ? parseFxTwitter(body, context.log) : undefined;
    if (content) return finalizeSourceContent("fxtwitter", content, context);
    context.log(
      `FxTwitter APIから投稿内容を取得できなかった（対応不要、HTTP ${status}）`,
    );
  } catch {
    if (!context.signal.aborted) {
      context.log(`FxTwitter APIの取得に失敗した（対応不要）`);
    }
  }
  return undefined;
}

export async function fetchXPost(
  post: XPostRef,
  options: {
    fetch: FetchLike;
    timeoutMs?: number;
    log?: (message: string) => void;
    deeplApiKey?: string;
  },
): Promise<XPostContent | undefined> {
  const timeoutMs = options.timeoutMs ?? X_FETCH_TIMEOUT_MS;
  const log = options.log ?? (() => {});
  const controller = new AbortController();
  let deeplClaimed = false;
  const context: SourceContext = {
    fetch: options.fetch,
    deeplApiKey: options.deeplApiKey,
    timeoutMs,
    log,
    signal: controller.signal,
    tryClaimDeepL: () => {
      if (deeplClaimed) return false;
      deeplClaimed = true;
      return true;
    },
  };

  let fallback: { source: SourceName; content: XPostContent } | undefined;
  let remaining = 2;
  let settled = false;

  return await new Promise<XPostContent | undefined>((resolve) => {
    const finish = (result: XPostContent | undefined) => {
      if (settled) return;
      settled = true;
      controller.abort();
      resolve(result);
    };
    const track = (promise: Promise<SourceOutcome>) => {
      void promise.then(
        (outcome) => {
          if (settled) return;
          if (outcome?.kind === "ready") {
            finish(outcome.content);
            return;
          }
          if (
            outcome?.kind === "fallback" &&
            (!fallback || outcome.source === "fxtwitter")
          ) {
            fallback = { source: outcome.source, content: outcome.content };
          }
          remaining -= 1;
          if (remaining === 0) finish(fallback?.content);
        },
        () => {
          if (settled) return;
          remaining -= 1;
          if (remaining === 0) finish(fallback?.content);
        },
      );
    };

    track(fetchFromOEmbed(post, context));
    track(fetchFromFxTwitter(post, context));
  });
}

export function deeplEndpoint(apiKey: string): string {
  return apiKey.endsWith(":fx")
    ? "https://api-free.deepl.com/v2/translate"
    : "https://api.deepl.com/v2/translate";
}

export function parseDeepL(body: unknown): string | undefined {
  const translations = asRecord(body)?.translations;
  if (!Array.isArray(translations)) return undefined;
  const first = asRecord(translations[0]);
  if (first?.detected_source_language === "JA") return undefined;
  const text = nonEmptyString(first?.text);
  return text && JAPANESE_CHAR_PATTERN.test(text) ? text : undefined;
}

export async function translateWithDeepL(
  text: string,
  options: {
    fetch: FetchLike;
    apiKey: string;
    timeoutMs?: number;
    log?: (message: string) => void;
    signal?: AbortSignal;
  },
): Promise<string | undefined> {
  const log = options.log ?? (() => {});
  const endpoint = deeplEndpoint(options.apiKey);
  try {
    const { status, body } = await fetchJson(
      options.fetch,
      endpoint,
      options.timeoutMs ?? X_FETCH_TIMEOUT_MS,
      {
        method: "POST",
        headers: {
          Authorization: `DeepL-Auth-Key ${options.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: [toSingleLine(text, DEEPL_SOURCE_MAX_CHARS)],
          target_lang: "JA",
        }),
        signal: options.signal,
      },
    );
    if (options.signal?.aborted) return undefined;
    const translation = status === 200 ? parseDeepL(body) : undefined;
    if (translation) return translation;
    log(
      `DeepL APIの日本語訳を使わず原文で続行する（日本語の原文か応答の不備、HTTP ${status}）`,
    );
  } catch {
    if (!options.signal?.aborted) {
      log(`DeepL APIの翻訳に失敗し、原文で続行する（キーと利用上限を確認）`);
    }
  }
  return undefined;
}

export function toSingleLine(
  value: string,
  maxChars: number = X_POST_TEXT_MAX_CHARS,
): string {
  const line = value.replace(/\s+/gu, " ").trim();
  const chars = Array.from(line);
  if (chars.length <= maxChars) return line;
  return `${chars.slice(0, maxChars - 1).join("")}…`;
}

/** X投稿を取得できた場合は、本文の途中までしか含まず`&amp;`が残るChrome拡張のタブのタイトルと`text`を使わない。 */
export async function buildShareInitialText(
  params: { title: string; text: string; url: string },
  options: ShareIngestOptions,
): Promise<string> {
  const rawUrl = extractUrl(params);
  const url = rawUrl ? normalizeUrl(rawUrl) : "";
  const post = rawUrl ? parseXPostUrl(rawUrl) : undefined;
  if (post) {
    const content = await fetchXPost(post, options);
    if (content) {
      return `${content.name} (@${content.screenName}): ${toSingleLine(content.text)}\n\n${url}`;
    }
  }
  const title = normalizeUrlsInText(params.title);
  const text = normalizeUrlsInText(params.text);
  const parts = [title, text].filter(Boolean);
  if (url) {
    const target = URL.parse(url)?.href ?? url;
    for (const part of parts) {
      for (const link of textUrls(part)) {
        if ((URL.parse(link.url)?.href ?? link.url) === target)
          return parts.join("\n\n");
      }
    }
    parts.push(url);
  }
  return parts.join("\n\n");
}
