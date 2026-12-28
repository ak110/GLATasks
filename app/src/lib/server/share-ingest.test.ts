import { describe, expect, it } from "vitest";

import {
  buildShareInitialText,
  normalizeUrl,
  type FetchLike,
} from "./share-ingest";

const POST_URL = "https://x.com/kaelig/status/2120347307988381787";
const SHARED_URL = `${POST_URL}?a=uUMYTuEhNFknokWBpdk&s=19`;
const FX_URL = "https://api.fxtwitter.com/kaelig/status/2120347307988381787/ja";
const OEMBED_PREFIX = "https://publish.x.com/oembed";
const OEMBED_URL = `${OEMBED_PREFIX}?url=${encodeURIComponent(POST_URL)}&omit_script=1`;

type Route = { status: number; body: unknown } | "network-error";

function fakeFetch(
  routes: Record<string, Route>,
): FetchLike & { calls: string[]; inits: Parameters<FetchLike>[1][] } {
  const calls: string[] = [];
  const inits: Parameters<FetchLike>[1][] = [];
  const fn = (async (input: string, init?: Parameters<FetchLike>[1]) => {
    calls.push(input);
    inits.push(init);
    const route = Object.entries(routes).find(([prefix]) =>
      input.startsWith(prefix),
    )?.[1];
    if (!route || route === "network-error")
      throw new TypeError("fetch failed");
    return new Response(JSON.stringify(route.body), { status: route.status });
  }) as FetchLike & { calls: string[]; inits: Parameters<FetchLike>[1][] };
  fn.calls = calls;
  fn.inits = inits;
  return fn;
}

const fxBody = (translation: string | null) => ({
  code: 200,
  tweet: {
    text: "decision fatigue hit me hard last week",
    author: { name: "Kaelig", screen_name: "kaelig" },
    ...(translation
      ? { translation: { text: translation, target_lang: "ja" } }
      : {}),
  },
});

const oembedBody = {
  author_name: "Kaelig",
  html: '<blockquote class="twitter-tweet"><p lang="en" dir="ltr">quality &amp; ambitions<br>line2 i…</p>&mdash; Kaelig (@kaelig)</blockquote>',
};

const shared = (
  params: Partial<{ title: string; text: string; url: string }>,
) => ({
  title: "",
  text: "",
  url: "",
  ...params,
});

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

describe("buildShareInitialText", () => {
  it("FxTwitterの日本語訳を使い、URLのクエリを除く", async () => {
    const fetch = fakeFetch({
      [FX_URL]: { status: 200, body: fxBody("先週は決断疲れがひどかった") },
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
    });
    expect(text).toBe(
      `Kaelig (@kaelig): 先週は決断疲れがひどかった\n\n${POST_URL}`,
    );
  });

  it.each([
    ["英語の固有名詞で始まる訳", "DeepL の翻訳機能を使いました。"],
    ["敬称の略記で始まる訳", "Mr. Smithは到着した。"],
    ["複数の略記で始まる訳", "Mr. and Mrs. Smithは到着した。"],
    ["語中にピリオドを含む製品名で始まる訳", "Node.jsの使い方を紹介します。"],
    ["感嘆符を含む固有名詞で始まる訳", "Yahoo!ニュースで紹介された。"],
  ])("日本語訳（%s）を使う", async (_label, translation) => {
    const fetch = fakeFetch({
      [FX_URL]: { status: 200, body: fxBody(translation) },
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
    });
    expect(text).toBe(`Kaelig (@kaelig): ${translation}\n\n${POST_URL}`);
  });

  it("訳が無ければ原文を使う", async () => {
    const fetch = fakeFetch({ [FX_URL]: { status: 200, body: fxBody(null) } });
    const text = await buildShareInitialText(
      shared({ url: SHARED_URL, title: "XユーザーのKaeligさん: 「…」 / X" }),
      { fetch },
    );
    expect(text).toBe(
      `Kaelig (@kaelig): decision fatigue hit me hard last week\n\n${POST_URL}`,
    );
  });

  it("FxTwitterが失敗したらX公式のoEmbedの名前と原文を使う", async () => {
    const fetch = fakeFetch({
      [FX_URL]: "network-error",
      [OEMBED_PREFIX]: { status: 200, body: oembedBody },
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
    });
    expect(text).toBe(
      `Kaelig (@kaelig): quality & ambitions line2 i…\n\n${POST_URL}`,
    );
    expect(fetch.calls).toContain(OEMBED_URL);
  });

  it("oEmbedの末尾の短縮リンクと画像リンクを除き、途中のリンクは残す", async () => {
    const fetch = fakeFetch({
      [OEMBED_PREFIX]: {
        status: 200,
        body: {
          author_name: "Kaelig",
          html: '<blockquote class="twitter-tweet"><p lang="ja" dir="ltr">参考 https://t.co/mid123 の長文… <a href="https://t.co/end1">https://t.co/end1</a> <a href="https://t.co/img1">pic.twitter.com/img1</a> <a href="https://t.co/img2">pic.x.com/img2</a></p></blockquote>',
        },
      },
      [FX_URL]: "network-error",
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
    });
    expect(text).toBe(
      `Kaelig (@kaelig): 参考 https://t.co/mid123 の長文…\n\n${POST_URL}`,
    );
  });

  it.each([
    [
      "括弧内のリンク",
      '詳細はこちら（<a href="https://t.co/abcDEF1234">https://t.co/abcDEF1234</a>）',
      "詳細はこちら（https://t.co/abcDEF1234）",
    ],
    [
      "リンク直後に空白なしで文が続く",
      '記事 <a href="https://t.co/abcDEF1234">https://t.co/abcDEF1234</a>を読んだ',
      "記事 https://t.co/abcDEF1234を読んだ",
    ],
    [
      "先頭リンク直後に空白なしで文が続く",
      '<a href="https://t.co/abcDEF1234">https://t.co/abcDEF1234</a>を読んだ。とても良い記事',
      "https://t.co/abcDEF1234を読んだ。とても良い記事",
    ],
  ])("oEmbedの%sでは本文を消さない", async (_label, htmlBody, expected) => {
    const fetch = fakeFetch({
      [OEMBED_PREFIX]: {
        status: 200,
        body: {
          author_name: "Kaelig",
          html: `<blockquote class="twitter-tweet"><p lang="ja" dir="ltr">${htmlBody}</p></blockquote>`,
        },
      },
      [FX_URL]: "network-error",
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
    });
    expect(text).toBe(`Kaelig (@kaelig): ${expected}\n\n${POST_URL}`);
  });

  it("oEmbedがリンクだけの投稿ならFxTwitterの結果を待つ", async () => {
    const oembedCalled = Promise.withResolvers<void>();
    const fxGate = Promise.withResolvers<Response>();
    const fetch: FetchLike = async (input) => {
      if (input.startsWith(OEMBED_PREFIX)) {
        oembedCalled.resolve();
        return new Response(
          JSON.stringify({
            author_name: "Kaelig",
            html: '<blockquote class="twitter-tweet"><p lang="zxx" dir="ltr"><a href="https://t.co/img1">pic.twitter.com/img1</a></p></blockquote>',
          }),
          { status: 200 },
        );
      }
      if (input === FX_URL) return fxGate.promise;
      throw new TypeError("unexpected");
    };
    const pending = buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
    });
    await oembedCalled.promise;
    await flushMicrotasks();
    fxGate.resolve(
      new Response(JSON.stringify(fxBody("画像付きの投稿")), { status: 200 }),
    );
    expect(await pending).toBe(
      `Kaelig (@kaelig): 画像付きの投稿\n\n${POST_URL}`,
    );
  });

  it("oEmbedのlang=jaは漢字だけの短文でもFxTwitterを待たずに採用する", async () => {
    let fxSignal: AbortSignal | undefined;
    const logs: string[] = [];
    const fetch: FetchLike = async (input, init) => {
      if (input.startsWith(OEMBED_PREFIX)) {
        return new Response(
          JSON.stringify({
            author_name: "Kaelig",
            html: '<blockquote class="twitter-tweet"><p lang="ja" dir="ltr">本日休業</p></blockquote>',
          }),
          { status: 200 },
        );
      }
      if (input === FX_URL) {
        fxSignal = init?.signal;
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        });
      }
      throw new TypeError("unexpected");
    };
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      log: (msg) => logs.push(msg),
    });
    expect(text).toBe(`Kaelig (@kaelig): 本日休業\n\n${POST_URL}`);
    expect(fxSignal?.aborted).toBe(true);
    expect(logs).toEqual([]);
  });

  it("oEmbedが先に揃ったらFxTwitterを待たずに返し、FxTwitterの通信を中断する", async () => {
    let fxSignal: AbortSignal | undefined;
    const logs: string[] = [];
    const fetch: FetchLike = async (input, init) => {
      if (input.startsWith(OEMBED_PREFIX)) {
        return new Response(
          JSON.stringify({
            author_name: "Kaelig",
            html: '<blockquote class="twitter-tweet"><p lang="ja" dir="ltr">日本語の投稿… https://t.co/abc</p></blockquote>',
          }),
          { status: 200 },
        );
      }
      if (input === FX_URL) {
        fxSignal = init?.signal;
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        });
      }
      throw new TypeError("unexpected");
    };
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      log: (message) => logs.push(message),
    });
    expect(text).toBe(`Kaelig (@kaelig): 日本語の投稿…\n\n${POST_URL}`);
    expect(fxSignal?.aborted).toBe(true);
    expect(logs).toEqual([]);
  });

  it("oEmbedが遅くFxTwitterが先に揃ったらFxTwitterを使い、oEmbedの通信を中断する", async () => {
    let oembedSignal: AbortSignal | undefined;
    const logs: string[] = [];
    const fetch: FetchLike = async (input, init) => {
      if (input.startsWith(OEMBED_PREFIX)) {
        oembedSignal = init?.signal;
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        });
      }
      if (input === FX_URL) {
        return new Response(
          JSON.stringify(fxBody("先週は決断疲れがひどかった")),
          { status: 200 },
        );
      }
      throw new TypeError("unexpected");
    };
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      log: (message) => logs.push(message),
    });
    expect(text).toBe(
      `Kaelig (@kaelig): 先週は決断疲れがひどかった\n\n${POST_URL}`,
    );
    expect(oembedSignal?.aborted).toBe(true);
    expect(logs).toEqual([]);
  });

  it("本文の改行と連続した空白を1つの空白へまとめ、200文字を超える分を省く", async () => {
    const longTranslation = `先週は\n\n決断疲れが\u3000ひどかった。  ${"あ".repeat(300)}`;
    const fetch = fakeFetch({
      [FX_URL]: { status: 200, body: fxBody(longTranslation) },
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
    });
    const [body, blank, url, ...rest] = text.split("\n");
    expect([blank, url, rest]).toEqual(["", POST_URL, []]);
    const postText = body.slice("Kaelig (@kaelig): ".length);
    expect(Array.from(postText)).toHaveLength(200);
    expect(postText.startsWith("先週は 決断疲れが ひどかった。 あ")).toBe(true);
    expect(postText.endsWith("あ…")).toBe(true);
  });

  it.each([
    [
      "古いバージョンのDeepLに対する警告",
      "You're using an older version of DeepL. To continue using the app, please update to the latest version.",
    ],
    [
      "英語・ドイツ語・日本語を含むバージョンの警告",
      "You're using an older version of DeepL. To continue using the app, please update to the latest version. \u0053ie verwenden eine ältere Version von DeepL. Bitte aktualisieren \u0053ie die App, um \u0073ie weiterhin nutzen zu können. 古いバージョンのDeepLを使用しています。",
    ],
    [
      "日本語の文で始まるバージョンの警告",
      "古いバージョンの翻訳アプリを使用しています。You're using an older version of DeepL.",
    ],
    [
      "最初の文に日本語を含まない警告文",
      "Unable to translate! 翻訳できませんでした。",
    ],
    ["英語の失敗文", "Rate limit exceeded. Please try again later."],
  ])("採用できない訳（%s）は使わず原文を使う", async (_label, translation) => {
    const logs: string[] = [];
    const fetch = fakeFetch({
      [FX_URL]: { status: 200, body: fxBody(translation) },
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      log: (message) => logs.push(message),
    });
    expect(text).toBe(
      `Kaelig (@kaelig): decision fatigue hit me hard last week\n\n${POST_URL}`,
    );
    expect(fetch.calls).toContain(FX_URL);
    expect(logs.some((log) => log.includes("FxTwitter APIの訳を使わず"))).toBe(
      true,
    );
  });

  it("両方失敗したら共有元の内容を使い、URLを1回だけ正規化して入れる", async () => {
    const logs: string[] = [];
    const fetch = fakeFetch({
      [FX_URL]: { status: 404, body: { code: 404 } },
      [OEMBED_PREFIX]: "network-error",
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      log: (message) => logs.push(message),
    });
    expect(text).toBe(POST_URL);
    expect(logs).toHaveLength(2);
  });

  it("X以外のURLは追跡用パラメーターだけを除き、外部取得をしない", async () => {
    const fetch = fakeFetch({});
    const text = await buildShareInitialText(
      shared({
        title: "記事",
        url: "https://example.com/a?utm_source=x&id=3&fbclid=abc",
      }),
      { fetch },
    );
    expect(text).toBe("記事\n\nhttps://example.com/a?id=3");
    expect(fetch.calls).toEqual([]);
  });

  it("URLの末尾で対になった括弧を残し外側の括弧と区別する", async () => {
    const url = "https://en.wikipedia.org/wiki/Mercury_(planet)";
    for (const input of [
      { url },
      { url, title: url },
      { url, text: `(${url})` },
    ]) {
      expect(
        await buildShareInitialText(shared(input), { fetch: fakeFetch({}) }),
      ).toBe(input.text ?? url);
    }
  });

  it("textだけにある既存のURLを重複させない", async () => {
    const fetch = fakeFetch({});
    const text = await buildShareInitialText(
      shared({ text: "見て https://example.com/b?utm_medium=y" }),
      { fetch },
    );
    expect(text).toBe("見て https://example.com/b");
  });
});

describe("DeepL APIによる訳の補完", () => {
  const FREE_KEY = "test-key:fx";
  const FREE_URL = "https://api-free.deepl.com/v2/translate";
  const deeplBody = (text: string, source = "EN") => ({
    translations: [{ detected_source_language: source, text }],
  });

  it("FxTwitterの訳が無ければDeepL API Freeで訳し、仕様どおりに要求する", async () => {
    const fetch = fakeFetch({
      [FX_URL]: { status: 200, body: fxBody(null) },
      [FREE_URL]: {
        status: 200,
        body: deeplBody("先週は決断疲れがひどかった"),
      },
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: FREE_KEY,
    });
    expect(text).toBe(
      `Kaelig (@kaelig): 先週は決断疲れがひどかった\n\n${POST_URL}`,
    );
    const deeplCallIndex = fetch.calls.indexOf(FREE_URL);
    expect(deeplCallIndex).toBeGreaterThanOrEqual(0);
    const init = fetch.inits[deeplCallIndex];
    expect(init?.method).toBe("POST");
    expect(init?.headers?.Authorization).toBe(`DeepL-Auth-Key ${FREE_KEY}`);
    expect(init?.headers?.["Content-Type"]).toBe("application/json");
    expect(JSON.parse(init?.body ?? "")).toEqual({
      text: ["decision fatigue hit me hard last week"],
      target_lang: "JA",
    });
  });

  it("有料版のキーはapi.deepl.comへ送る", async () => {
    const fetch = fakeFetch({
      [FX_URL]: { status: 200, body: fxBody(null) },
      "https://api.deepl.com/v2/translate": {
        status: 200,
        body: deeplBody("訳"),
      },
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: "pro-key",
    });
    expect(text).toBe(`Kaelig (@kaelig): 訳\n\n${POST_URL}`);
  });

  it("oEmbedの原文も訳し、FxTwitterより先に揃えばFxTwitterを中断する", async () => {
    let fxSignal: AbortSignal | undefined;
    const fetch: FetchLike = async (input, init) => {
      if (input.startsWith(OEMBED_PREFIX)) {
        return new Response(JSON.stringify(oembedBody), { status: 200 });
      }
      if (input === FREE_URL) {
        return new Response(JSON.stringify(deeplBody("品質と野心")), {
          status: 200,
        });
      }
      if (input === FX_URL) {
        fxSignal = init?.signal;
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        });
      }
      throw new TypeError("unexpected");
    };
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: FREE_KEY,
    });
    expect(text).toBe(`Kaelig (@kaelig): 品質と野心\n\n${POST_URL}`);
    expect(fxSignal?.aborted).toBe(true);
  });

  it("oEmbed後のDeepL翻訳が失敗しても、FxTwitterが日本語訳を返せばそちらを使う", async () => {
    const deeplCalled = Promise.withResolvers<void>();
    const fxGate = Promise.withResolvers<Response>();
    const fetch: FetchLike = async (input) => {
      if (input.startsWith(OEMBED_PREFIX)) {
        return new Response(JSON.stringify(oembedBody), { status: 200 });
      }
      if (input === FREE_URL) {
        deeplCalled.resolve();
        return new Response(JSON.stringify({ message: "Quota exceeded" }), {
          status: 456,
        });
      }
      if (input === FX_URL) return fxGate.promise;
      throw new TypeError("unexpected");
    };
    const pending = buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: FREE_KEY,
    });
    await deeplCalled.promise;
    await flushMicrotasks();
    fxGate.resolve(
      new Response(JSON.stringify(fxBody("FxTwitterの日本語訳")), {
        status: 200,
      }),
    );
    expect(await pending).toBe(
      `Kaelig (@kaelig): FxTwitterの日本語訳\n\n${POST_URL}`,
    );
  });

  it.each([
    ["中国語の漢字投稿（lang=zh）", "zh", "今天天气真好", "今日は良い天気だ"],
    [
      "日本語を引用した英語投稿（lang=en）",
      "en",
      "Nice word: 決定疲労 is real",
      "いい言葉だ：決定疲労は現実にある",
    ],
  ])(
    "%sはoEmbed先着でもDeepLキーがあれば翻訳し、キーなしならFxTwitterの訳を待つ",
    async (_label, lang, originalText, translatedText) => {
      const oembedHtml = `<blockquote class="twitter-tweet"><p lang="${lang}" dir="ltr">${originalText}</p></blockquote>`;

      let fxSignal: AbortSignal | undefined;
      const fetchWithKey: FetchLike = async (input, init) => {
        if (input.startsWith(OEMBED_PREFIX)) {
          return new Response(
            JSON.stringify({ author_name: "Kaelig", html: oembedHtml }),
            { status: 200 },
          );
        }
        if (input === FREE_URL) {
          return new Response(
            JSON.stringify(deeplBody(translatedText, lang.toUpperCase())),
            { status: 200 },
          );
        }
        if (input === FX_URL) {
          fxSignal = init?.signal;
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          });
        }
        throw new TypeError("unexpected");
      };
      expect(
        await buildShareInitialText(shared({ text: SHARED_URL }), {
          fetch: fetchWithKey,
          deeplApiKey: FREE_KEY,
        }),
      ).toBe(`Kaelig (@kaelig): ${translatedText}\n\n${POST_URL}`);
      expect(fxSignal?.aborted).toBe(true);

      const oembedCalled = Promise.withResolvers<void>();
      const fxGate = Promise.withResolvers<Response>();
      const fetchWithoutKey: FetchLike = async (input) => {
        if (input.startsWith(OEMBED_PREFIX)) {
          oembedCalled.resolve();
          return new Response(
            JSON.stringify({ author_name: "Kaelig", html: oembedHtml }),
            { status: 200 },
          );
        }
        if (input === FX_URL) return fxGate.promise;
        throw new TypeError("unexpected");
      };
      const pending = buildShareInitialText(shared({ text: SHARED_URL }), {
        fetch: fetchWithoutKey,
      });
      await oembedCalled.promise;
      await flushMicrotasks();
      fxGate.resolve(
        new Response(JSON.stringify(fxBody(translatedText)), { status: 200 }),
      );
      expect(await pending).toBe(
        `Kaelig (@kaelig): ${translatedText}\n\n${POST_URL}`,
      );
    },
  );

  it("両方訳なしのときはoEmbed先着でも後から届いたFxTwitterの全文原文を優先する", async () => {
    const oembedCalled = Promise.withResolvers<void>();
    const fxGate = Promise.withResolvers<Response>();
    const fetch: FetchLike = async (input) => {
      if (input.startsWith(OEMBED_PREFIX)) {
        oembedCalled.resolve();
        return new Response(JSON.stringify(oembedBody), { status: 200 });
      }
      if (input === FX_URL) return fxGate.promise;
      throw new TypeError("unexpected");
    };
    const pending = buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
    });
    await oembedCalled.promise;
    await flushMicrotasks();
    fxGate.resolve(new Response(JSON.stringify(fxBody(null)), { status: 200 }));
    expect(await pending).toBe(
      `Kaelig (@kaelig): decision fatigue hit me hard last week\n\n${POST_URL}`,
    );
  });

  it("oEmbed側がDeepLへ送信中にFxTwitterも訳なしで返ってもDeepLを2回呼ばない", async () => {
    const deeplGate = Promise.withResolvers<Response>();
    const deeplCalled = Promise.withResolvers<void>();
    const fxGate = Promise.withResolvers<Response>();
    let deeplCount = 0;
    const fetch: FetchLike = async (input) => {
      if (input.startsWith(OEMBED_PREFIX)) {
        return new Response(JSON.stringify(oembedBody), { status: 200 });
      }
      if (input === FREE_URL) {
        deeplCount += 1;
        deeplCalled.resolve();
        return deeplGate.promise;
      }
      if (input === FX_URL) return fxGate.promise;
      throw new TypeError("unexpected");
    };
    const pending = buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: FREE_KEY,
    });
    await deeplCalled.promise;
    fxGate.resolve(new Response(JSON.stringify(fxBody(null)), { status: 200 }));
    await flushMicrotasks();
    expect(deeplCount).toBe(1);

    deeplGate.resolve(
      new Response(JSON.stringify(deeplBody("品質と野心")), { status: 200 }),
    );
    expect(await pending).toBe(`Kaelig (@kaelig): 品質と野心\n\n${POST_URL}`);
    expect(deeplCount).toBe(1);
  });

  it("oEmbed後のDeepL翻訳が失敗しFxTwitterも失敗したときはoEmbedの原文を使う", async () => {
    const fetch = fakeFetch({
      [OEMBED_PREFIX]: { status: 200, body: oembedBody },
      [FREE_URL]: { status: 456, body: { message: "Quota exceeded" } },
      [FX_URL]: "network-error",
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: FREE_KEY,
    });
    expect(text).toBe(
      `Kaelig (@kaelig): quality & ambitions line2 i…\n\n${POST_URL}`,
    );
  });

  it("送る本文を1行にまとめて500文字までに抑える", async () => {
    const fetch = fakeFetch({
      [FX_URL]: {
        status: 200,
        body: {
          code: 200,
          tweet: {
            text: `line1\n\nline2 ${"a".repeat(600)}`,
            author: { name: "Kaelig", screen_name: "kaelig" },
          },
        },
      },
      [FREE_URL]: { status: 200, body: deeplBody("訳") },
    });
    await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: FREE_KEY,
    });
    const deeplCallIndex = fetch.calls.indexOf(FREE_URL);
    const sent = JSON.parse(fetch.inits[deeplCallIndex]?.body ?? "") as {
      text: string[];
    };
    expect(sent.text[0].startsWith("line1 line2 a")).toBe(true);
    expect(Array.from(sent.text[0])).toHaveLength(500);
  });

  it.each([
    ["HTTPエラー", { status: 456, body: { message: "Quota exceeded" } }],
    ["日本語の原文と判定", { status: 200, body: deeplBody("訳", "JA") }],
    ["日本語を含まない訳", { status: 200, body: deeplBody("translated") }],
    ["応答の形の不一致", { status: 200, body: { translations: "x" } }],
    ["通信の失敗", "network-error"],
  ] as const)("DeepLの%sでは原文を使う", async (_label, route) => {
    const logs: string[] = [];
    const fetch = fakeFetch({
      [FX_URL]: { status: 200, body: fxBody(null) },
      [FREE_URL]: route,
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: FREE_KEY,
      log: (message) => logs.push(message),
    });
    expect(text).toBe(
      `Kaelig (@kaelig): decision fatigue hit me hard last week\n\n${POST_URL}`,
    );
    expect(logs.some((log) => log.includes("DeepL API"))).toBe(true);
  });

  it("FxTwitterの日本語訳があればDeepLを呼ばない", async () => {
    const fetch = fakeFetch({
      [FX_URL]: { status: 200, body: fxBody("先週は決断疲れがひどかった") },
    });
    await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: FREE_KEY,
    });
    expect(fetch.calls).not.toContain(FREE_URL);
  });

  it("FxTwitterの訳が無くても日本語の原文ならDeepLを呼ばない", async () => {
    const fetch = fakeFetch({
      [FX_URL]: {
        status: 200,
        body: {
          code: 200,
          tweet: {
            text: "先週は決断疲れがひどかった",
            author: { name: "Kaelig", screen_name: "kaelig" },
          },
        },
      },
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: FREE_KEY,
    });
    expect(text).toBe(
      `Kaelig (@kaelig): 先週は決断疲れがひどかった\n\n${POST_URL}`,
    );
    expect(fetch.calls).not.toContain(FREE_URL);
  });

  it("外部取得に失敗したログにURLや例外の内容を含めない", async () => {
    const logs: string[] = [];
    await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch: async () => {
        throw new Error("模擬の秘密");
      },
      log: (message) => logs.push(message),
    });
    expect(logs).toHaveLength(2);
    expect(logs.join(" ")).not.toMatch(/https:|模擬の秘密/);
  });

  it("DeepLの例外のログにキーを含めない", async () => {
    const logs: string[] = [];
    const base = fakeFetch({ [FX_URL]: { status: 200, body: fxBody(null) } });
    const fetch = (async (input: string, init?: Parameters<FetchLike>[1]) => {
      if (input.startsWith(FREE_URL))
        throw new TypeError(`invalid header: ${FREE_KEY}`);
      return base(input, init);
    }) as FetchLike;
    await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
      deeplApiKey: FREE_KEY,
      log: (message) => logs.push(message),
    });
    expect(logs.some((log) => log.includes("DeepL API"))).toBe(true);
    expect(logs.join(" ")).not.toContain(FREE_KEY);
  });

  it("キーが無ければDeepLを呼ばず、英語投稿はoEmbed先着でもFxTwitterの日本語訳を待って採用する", async () => {
    const oembedCalled = Promise.withResolvers<void>();
    const fxGate = Promise.withResolvers<Response>();
    const calls: string[] = [];
    const fetch: FetchLike = async (input) => {
      calls.push(input);
      if (input.startsWith(OEMBED_PREFIX)) {
        oembedCalled.resolve();
        return new Response(JSON.stringify(oembedBody), { status: 200 });
      }
      if (input === FX_URL) return fxGate.promise;
      throw new TypeError("unexpected");
    };
    const pending = buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
    });
    await oembedCalled.promise;
    await flushMicrotasks();
    fxGate.resolve(
      new Response(JSON.stringify(fxBody("FxTwitterの日本語訳")), {
        status: 200,
      }),
    );
    expect(await pending).toBe(
      `Kaelig (@kaelig): FxTwitterの日本語訳\n\n${POST_URL}`,
    );
    expect(calls).not.toContain(FREE_URL);
  });

  it("キーが無く英語投稿でFxTwitterが失敗したときはoEmbedの原文を採用する", async () => {
    const fetch = fakeFetch({
      [OEMBED_PREFIX]: { status: 200, body: oembedBody },
      [FX_URL]: "network-error",
    });
    const text = await buildShareInitialText(shared({ text: SHARED_URL }), {
      fetch,
    });
    expect(text).toBe(
      `Kaelig (@kaelig): quality & ambitions line2 i…\n\n${POST_URL}`,
    );
    expect(fetch.calls).not.toContain(FREE_URL);
  });
});

describe("normalizeUrl", () => {
  it.each([
    [
      "https://twitter.com/kaelig/status/1/photo/1?s=20#x",
      "https://x.com/kaelig/status/1",
    ],
    ["https://mobile.x.com/kaelig/status/2", "https://x.com/kaelig/status/2"],
    ["https://x.com/kaelig", "https://x.com/kaelig"],
    ["not a url", "not a url"],
  ])("%s を %s にする", (input, expected) => {
    expect(normalizeUrl(input)).toBe(expected);
  });
});
