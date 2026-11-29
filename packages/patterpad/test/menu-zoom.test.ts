// View ▸ Zoom In on a keyboard with its own + key (patterkit/patter#162): Electron's Zoom In listens for Ctrl with
// Shift and =, the "+" of a US keyboard, so a German or Nordic keyboard's + never reached it. Hidden items take that
// key and the keypad's + and -, on Windows and Linux; macOS matches the typed character and needs none.

import { describe, it, expect, vi } from "vitest";
import type { MenuItemConstructorOptions } from "electron";

const state = vi.hoisted(() => ({ template: [] as unknown[] }));

vi.mock("electron", () => ({
  app: { getPath: () => "/home", getVersion: () => "0.0.0", isPackaged: true, name: "Patterpad" },
  shell: { openExternal: vi.fn() },
  Menu: { buildFromTemplate: (t: unknown[]) => { state.template = t; return {}; }, setApplicationMenu: vi.fn() },
  BrowserWindow: { getFocusedWindow: () => null },
}));
vi.mock("@wildwinter/app-shell/updater", () => ({ manualCheckForUpdates: vi.fn() }));

const spelling = { hasProject: true, enabled: true, language: "en-GB", dictionaries: [] };
const realPlatform = process.platform;

async function hiddenZoomOn(platform: NodeJS.Platform): Promise<string[]> {
  Object.defineProperty(process, "platform", { value: platform });
  vi.resetModules();
  try {
    const { applyMenu } = await import("../src/main/menu.js");
    applyMenu({ webContents: { send: vi.fn() } } as never, [], {} as never, {} as never, [], spelling);
  } finally {
    Object.defineProperty(process, "platform", { value: realPlatform });
  }
  const view = (state.template as MenuItemConstructorOptions[]).find((m) => m.label === "View")!;
  return (view.submenu as MenuItemConstructorOptions[])
    .filter((i) => i.visible === false && i.role !== undefined)
    .map((i) => `${i.role} ${i.accelerator}`);
}

describe("View ▸ zoom keys", () => {
  it("take a keyboard's own + key and the keypad's + and - on Windows and Linux, out of sight", async () => {
    const expected = ["zoomIn CommandOrControl+=", "zoomIn CommandOrControl+numadd", "zoomOut CommandOrControl+numsub"];
    expect(await hiddenZoomOn("win32")).toEqual(expected);
    expect(await hiddenZoomOn("linux")).toEqual(expected);
  });

  it("add nothing on macOS", async () => {
    expect(await hiddenZoomOn("darwin")).toEqual([]);
  });
});
