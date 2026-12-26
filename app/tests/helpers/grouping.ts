import { expect, type Page } from "@playwright/test";

interface Pair {
  text: string;
  inner: number;
  outer: number;
  neighbor: string;
}

// pyfltr: allow-comment — 開いたダイアログがあればその中だけを、なければ画面の本文を測る。
export function measureGroups(page: Page): Promise<Pair[]> {
  return page.evaluate(() => {
    interface Atom {
      element: Element;
      rect: DOMRect;
      name: string;
    }
    const root =
      [...document.querySelectorAll("dialog[open]")].at(-1) ??
      document.querySelector("header + *") ??
      document.body;
    const controls = "input, select, textarea, button";

    function isVisible(element: Element): boolean {
      const rect = element.getBoundingClientRect();
      return (
        rect.width > 1 &&
        rect.height > 1 &&
        element.closest(".sr-only") === null &&
        element.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        })
      );
    }
    function textRect(nodes: Node[]): DOMRect | undefined {
      const rects = nodes.flatMap((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].filter((rect) => rect.width > 0);
      });
      if (rects.length === 0) return undefined;
      const left = Math.min(...rects.map((rect) => rect.left));
      const top = Math.min(...rects.map((rect) => rect.top));
      return new DOMRect(
        left,
        top,
        Math.max(...rects.map((rect) => rect.right)) - left,
        Math.max(...rects.map((rect) => rect.bottom)) - top,
      );
    }

    const atoms: Atom[] = [];
    for (const element of root.querySelectorAll("*")) {
      if (!isVisible(element)) continue;
      if (element.matches("img, svg") && !element.closest("button")) {
        atoms.push({
          element,
          rect: element.getBoundingClientRect(),
          name: "[図]",
        });
        continue;
      }
      if (element.matches(controls)) {
        const label =
          element.getAttribute("aria-label") ??
          (element as HTMLInputElement).labels?.[0]?.textContent ??
          element.textContent;
        atoms.push({
          element,
          rect: element.getBoundingClientRect(),
          name: `[${label.trim()}]`,
        });
        continue;
      }
      if (element.parentElement?.closest("button, select, svg")) continue;
      const texts = [...element.childNodes].filter(
        (node) =>
          node.nodeType === Node.TEXT_NODE && node.textContent?.trim() !== "",
      );
      const rect = textRect(texts);
      if (rect)
        atoms.push({
          element,
          rect,
          name: texts.map((node) => node.textContent?.trim()).join(""),
        });
    }

    // pyfltr: allow-comment — 枠の中のものは、文字でなく枠の線が見出しの隣に見えるため、枠の線の位置で測る。
    function outerFrameRect(atom: Atom, caption: Atom): DOMRect {
      let rect = atom.rect;
      for (
        let frame = frameOf(atom.element);
        frame && !frame.contains(caption.element);
        frame = frameOf(frame)
      )
        rect = frame.getBoundingClientRect();
      return rect;
    }

    function frameOf(element: Element): Element | null {
      for (let node = element.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (
          Number.parseFloat(style.borderTopWidth) > 0 &&
          Number.parseFloat(style.borderLeftWidth) > 0
        )
          return node;
      }
      return null;
    }

    function gap(a: DOMRect, b: DOMRect): number {
      const x = Math.max(a.left - b.right, b.left - a.right);
      const y = Math.max(a.top - b.bottom, b.top - a.bottom);
      if (x < 0) return Math.max(y, 0);
      return y < 0 ? x : Number.POSITIVE_INFINITY;
    }

    const pairs: Pair[] = [];
    function compare(
      text: Atom,
      partners: Atom[],
      others: Atom[],
      distanceTo = gap,
    ) {
      const inner = Math.min(
        ...partners.map((partner) => distanceTo(text.rect, partner.rect)),
      );
      let outer = Number.POSITIVE_INFINITY;
      let neighbor = "";
      for (const other of others) {
        const distance = distanceTo(text.rect, other.rect);
        if (distance >= outer) continue;
        outer = distance;
        neighbor = other.name;
      }
      pairs.push({
        text: text.name,
        inner: Math.round(inner * 10) / 10,
        outer:
          outer === Number.POSITIVE_INFINITY
            ? 9999
            : Math.round(outer * 10) / 10,
        neighbor,
      });
    }

    for (const field of atoms) {
      if (
        !field.element.matches(
          "input:not([type=checkbox], [type=radio]), select, textarea",
        )
      )
        continue;
      const related = [
        ...((field.element as HTMLInputElement).labels ?? []),
        ...(field.element.getAttribute("aria-describedby") ?? "")
          .split(" ")
          .flatMap((id) => document.getElementById(id) ?? []),
      ];
      const texts = atoms.filter(
        (atom) =>
          atom !== field &&
          !atom.element.matches(controls) &&
          related.some((element) => element.contains(atom.element)),
      );
      for (const text of texts)
        compare(
          text,
          [field, ...texts.filter((atom) => atom !== text)],
          atoms.filter((atom) => atom !== field && !texts.includes(atom)),
        );
    }

    const captions = new Set<Element>(
      root.querySelectorAll("h1, h2, h3, legend"),
    );
    for (const group of root.querySelectorAll("[role][aria-labelledby]")) {
      const caption = document.getElementById(
        group.getAttribute("aria-labelledby") ?? "",
      );
      if (caption && root.contains(caption)) captions.add(caption);
    }
    for (const caption of atoms) {
      if (!captions.has(caption.element)) continue;
      const rest = atoms.filter((atom) => atom !== caption);
      const below = rest
        .filter((atom) => atom.rect.top >= caption.rect.bottom - 1)
        .map((atom) => ({ ...atom, rect: outerFrameRect(atom, caption) }));
      const above = rest.filter(
        (atom) =>
          atom.rect.bottom <= caption.rect.top + 1 &&
          frameOf(atom.element) === frameOf(caption.element),
      );
      if (below.length === 0) continue;
      compare(caption, below, above, (a, b) =>
        Math.max(a.top - b.bottom, b.top - a.bottom, 0),
      );
    }
    return pairs;
  });
}

export async function expectGroupsReadable(
  page: Page,
  screen: string,
): Promise<void> {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 360, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    const pairs = await measureGroups(page);
    expect(pairs.length, screen).toBeGreaterThan(0);
    expect
      .soft(
        pairs.filter(({ inner, outer }) => inner >= outer),
        `${screen}（幅${viewport.width}px）で、一組の内側が次の組までより狭くない`,
      )
      .toEqual([]);
  }
}
