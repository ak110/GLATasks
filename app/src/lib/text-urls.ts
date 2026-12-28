const URL_PATTERN =
  /https?:\/\/[^\s<>"'`{}|\\^。、，．；：！？「」『』【】〈〉《》〔〕（）]+/g;

const TRAILING_PUNCT = /[,;)]+$/;

export function* textUrls(
  text: string,
): Generator<{ url: string; start: number }, undefined> {
  for (const match of text.matchAll(URL_PATTERN)) {
    yield { url: match[0].replace(TRAILING_PUNCT, ""), start: match.index };
  }
}
