import type { ViewMode } from "./useViewMode";
import {
  clampEditorRatio,
  DEFAULT_EDITOR_RATIO,
} from "./usePaneSplit";

export const DOCUMENT_LAYOUT_STORAGE_KEY = "tomark.documentLayout.v1";

export type DocumentLayoutPrefs = {
  viewMode: ViewMode;
  editorRatio: number;
};

const VIEW_MODES = new Set<ViewMode>(["source", "split", "preview"]);

export function isViewMode(value: unknown): value is ViewMode {
  return typeof value === "string" && VIEW_MODES.has(value as ViewMode);
}

export function normalizeDocumentLayout(
  raw: unknown,
): DocumentLayoutPrefs | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (!isViewMode(record.viewMode)) {
    return null;
  }
  const ratio =
    typeof record.editorRatio === "number"
      ? clampEditorRatio(record.editorRatio)
      : DEFAULT_EDITOR_RATIO;
  return {
    viewMode: record.viewMode,
    editorRatio: ratio,
  };
}

function readAll(
  storage: Storage | null | undefined,
): Record<string, DocumentLayoutPrefs> {
  if (!storage) {
    return {};
  }
  try {
    const raw = storage.getItem(DOCUMENT_LAYOUT_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, DocumentLayoutPrefs> = {};
    for (const [path, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!path) {
        continue;
      }
      const layout = normalizeDocumentLayout(value);
      if (layout) {
        out[path] = layout;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(
  storage: Storage | null | undefined,
  all: Record<string, DocumentLayoutPrefs>,
) {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(DOCUMENT_LAYOUT_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore quota / private mode failures.
  }
}

export function loadDocumentLayout(
  path: string | null | undefined,
  storage?: Storage | null,
): DocumentLayoutPrefs | null {
  if (!path) {
    return null;
  }
  return readAll(storage ?? defaultStorage())[path] ?? null;
}

export function saveDocumentLayout(
  path: string | null | undefined,
  layout: DocumentLayoutPrefs,
  storage?: Storage | null,
) {
  if (!path) {
    return;
  }
  const store = storage ?? defaultStorage();
  const all = readAll(store);
  all[path] = {
    viewMode: layout.viewMode,
    editorRatio: clampEditorRatio(layout.editorRatio),
  };
  writeAll(store, all);
}

function defaultStorage(): Storage | null {
  return typeof localStorage === "undefined" ? null : localStorage;
}
