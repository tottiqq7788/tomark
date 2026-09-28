import { describe, expect, it } from "vitest";
import {
  DOCUMENT_LAYOUT_STORAGE_KEY,
  loadDocumentLayout,
  normalizeDocumentLayout,
  saveDocumentLayout,
} from "@/app/documentLayoutStore";
import { DEFAULT_EDITOR_RATIO } from "@/app/usePaneSplit";

function memoryStorage(initial?: Record<string, string>): Storage {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("documentLayoutStore", () => {
  it("normalizes valid prefs and clamps ratio", () => {
    expect(
      normalizeDocumentLayout({ viewMode: "preview", editorRatio: 0.9 }),
    ).toEqual({ viewMode: "preview", editorRatio: expect.any(Number) });
    expect(normalizeDocumentLayout({ viewMode: "nope" })).toBeNull();
    expect(normalizeDocumentLayout(null)).toBeNull();
  });

  it("round-trips layout per absolute path", () => {
    const storage = memoryStorage();
    saveDocumentLayout(
      "/tmp/a.md",
      { viewMode: "source", editorRatio: 0.5 },
      storage,
    );
    saveDocumentLayout(
      "/tmp/b.md",
      { viewMode: "preview", editorRatio: 0.25 },
      storage,
    );

    expect(loadDocumentLayout("/tmp/a.md", storage)).toEqual({
      viewMode: "source",
      editorRatio: 0.5,
    });
    expect(loadDocumentLayout("/tmp/b.md", storage)?.viewMode).toBe("preview");
    expect(loadDocumentLayout(null, storage)).toBeNull();
    expect(storage.getItem(DOCUMENT_LAYOUT_STORAGE_KEY)).toContain("/tmp/a.md");
  });

  it("ignores untitled paths and corrupt storage", () => {
    const storage = memoryStorage({
      [DOCUMENT_LAYOUT_STORAGE_KEY]: "{not-json",
    });
    expect(loadDocumentLayout("/tmp/a.md", storage)).toBeNull();
    saveDocumentLayout(null, {
      viewMode: "split",
      editorRatio: DEFAULT_EDITOR_RATIO,
    }, storage);
    expect(storage.getItem(DOCUMENT_LAYOUT_STORAGE_KEY)).toBe("{not-json");
  });
});
