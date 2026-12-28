const URL_PATTERN =
  /https?:\/\/[^\s<>"'`{}|\\^。、，．；：！？「」『』【】〈〉《》〔〕（）]+/g;

export function* textUrls(
  text: string,
): Generator<{ url: string; start: number }, undefined> {
  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = match[0];
    let extra = raw.split(")").length - raw.split("(").length;
    let end = raw.length;
    while (end > 0) {
      const last = raw[end - 1];
      if (last === ")" && extra > 0) extra--;
      else if (last !== "," && last !== ";") break;
      end--;
    }
    yield { url: raw.slice(0, end), start: match.index };
  }
}
