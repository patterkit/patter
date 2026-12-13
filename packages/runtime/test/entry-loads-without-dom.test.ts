// The engine and its helpers ship in one package. The engine entry must stay loadable where there is no
// DOM (a Node server, a build script, a worker): the helpers' DOM panels live behind
// `@patterkit/runtime/helpers`, and nothing they need may leak into the main entry.
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const src = resolve(dirname(fileURLToPath(import.meta.url)), "../src");

describe("@patterkit/runtime's main entry", () => {
  it("imports nothing from the helpers", () => {
    const seen = new Set<string>();
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/from\s+"(\.[^"]+)"/g)) {
        const target = resolve(dirname(file), m[1]!.replace(/\.js$/, ".ts"));
        if (existsSync(target)) walk(target);
      }
    };
    walk(resolve(src, "index.ts"));
    expect(seen.size).toBeGreaterThan(1);
    expect([...seen].filter((f) => f.includes("/helpers/"))).toEqual([]);
  });

  it("loads and plays with no document or window", async () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe("undefined");
    const runtime = await import("../src/index.js");
    expect(typeof runtime.Engine).toBe("function");
  });
});
