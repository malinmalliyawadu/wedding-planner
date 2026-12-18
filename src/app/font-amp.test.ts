import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * EB Garamond is loaded by the public layout, so its variable exists on
 * that layout's wrapper and nowhere above it. A theme token that refers
 * to it has to be resolved where it is *used*, which is what `@theme
 * inline` does. In a plain `@theme` block it is resolved on `:root`,
 * comes out empty, and every formula line and ampersand on the
 * invitation silently falls back to a slanted Figtree - which is what
 * shipped for a while, with nothing on the page to say so.
 */
const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

/** The body of every `@theme` block, tagged with whether it is `inline`. */
function themeBlocks(): { inline: boolean; body: string }[] {
  const blocks: { inline: boolean; body: string }[] = [];
  const opener = /@theme(\s+inline)?\s*\{/g;
  for (let match = opener.exec(css); match; match = opener.exec(css)) {
    let depth = 1;
    let i = opener.lastIndex;
    while (depth > 0 && i < css.length) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") depth--;
      i++;
    }
    blocks.push({ inline: Boolean(match[1]), body: css.slice(opener.lastIndex, i - 1) });
  }
  return blocks;
}

describe("the ampersand font token", () => {
  it("is declared only in an inline theme block", () => {
    const declaring = themeBlocks().filter((block) => /--font-amp\s*:/.test(block.body));
    expect(declaring.length).toBe(1);
    expect(declaring[0].inline).toBe(true);
  });

  it("refers to the variable the public layout loads", () => {
    const layout = readFileSync(join(process.cwd(), "src/app/(public)/layout.tsx"), "utf8");
    const variable = /variable:\s*"(--font-[\w-]+)"/.exec(layout)?.[1];
    expect(variable).toBeDefined();
    expect(css).toMatch(new RegExp(`--font-amp:\\s*var\\(${variable}\\)`));
  });
});
