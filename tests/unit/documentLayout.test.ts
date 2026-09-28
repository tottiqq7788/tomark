import { describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import { DOCUMENT_LAYOUT_STORAGE_KEY } from "@/app/documentLayoutStore";
import { useDocumentLayout } from "@/app/useDocumentLayout";
import { DEFAULT_EDITOR_RATIO } from "@/app/usePaneSplit";
import type { ViewMode } from "@/app/useViewMode";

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

describe("useDocumentLayout", () => {
  it("restores saved layout when path is set and persists changes", async () => {
    const storage = memoryStorage({
      [DOCUMENT_LAYOUT_STORAGE_KEY]: JSON.stringify({
        "/tmp/note.md": { viewMode: "preview", editorRatio: 0.4 },
      }),
    });
    const path = ref<string | null>(null);
    const viewMode = ref<ViewMode>("split");
    const editorRatio = ref(DEFAULT_EDITOR_RATIO);
    const setViewMode = vi.fn((mode: ViewMode) => {
      viewMode.value = mode;
    });
    const setEditorRatio = vi.fn((ratio: number) => {
      editorRatio.value = ratio;
    });

    useDocumentLayout({
      path,
      viewMode,
      editorRatio,
      setViewMode,
      setEditorRatio,
      storage,
    });

    path.value = "/tmp/note.md";
    await nextTick();
    expect(setViewMode).toHaveBeenCalledWith("preview");
    expect(setEditorRatio).toHaveBeenCalledWith(0.4);

    viewMode.value = "source";
    await nextTick();
    const saved = JSON.parse(
      storage.getItem(DOCUMENT_LAYOUT_STORAGE_KEY) ?? "{}",
    ) as Record<string, { viewMode: string }>;
    expect(saved["/tmp/note.md"].viewMode).toBe("source");
  });

  it("resets to defaults for untitled documents", async () => {
    const storage = memoryStorage();
    const path = ref<string | null>("/tmp/note.md");
    const viewMode = ref<ViewMode>("preview");
    const editorRatio = ref(0.5);
    const setViewMode = (mode: ViewMode) => {
      viewMode.value = mode;
    };
    const setEditorRatio = (ratio: number) => {
      editorRatio.value = ratio;
    };

    useDocumentLayout({
      path,
      viewMode,
      editorRatio,
      setViewMode,
      setEditorRatio,
      storage,
    });

    path.value = null;
    await nextTick();
    expect(viewMode.value).toBe("split");
    expect(editorRatio.value).toBe(DEFAULT_EDITOR_RATIO);
  });
});
