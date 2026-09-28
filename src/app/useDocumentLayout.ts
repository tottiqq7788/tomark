import { watch, type Ref } from "vue";
import {
  loadDocumentLayout,
  saveDocumentLayout,
  type DocumentLayoutPrefs,
} from "./documentLayoutStore";
import { DEFAULT_EDITOR_RATIO } from "./usePaneSplit";
import type { ViewMode } from "./useViewMode";

const DEFAULT_LAYOUT: DocumentLayoutPrefs = {
  viewMode: "split",
  editorRatio: DEFAULT_EDITOR_RATIO,
};

export function useDocumentLayout(options: {
  path: Ref<string | null>;
  viewMode: Ref<ViewMode>;
  editorRatio: Ref<number>;
  setViewMode: (mode: ViewMode) => void;
  setEditorRatio: (ratio: number) => void;
  storage?: Storage | null;
}) {
  const storage =
    options.storage ??
    (typeof localStorage === "undefined" ? null : localStorage);

  let applying = false;
  let trackedPath: string | null = null;

  function persistCurrent() {
    if (!trackedPath || applying) {
      return;
    }
    saveDocumentLayout(
      trackedPath,
      {
        viewMode: options.viewMode.value,
        editorRatio: options.editorRatio.value,
      },
      storage,
    );
  }

  function applyLayout(layout: DocumentLayoutPrefs) {
    applying = true;
    try {
      options.setViewMode(layout.viewMode);
      options.setEditorRatio(layout.editorRatio);
    } finally {
      applying = false;
    }
  }

  function onPathChange(next: string | null) {
    if (trackedPath && trackedPath !== next) {
      persistCurrent();
    }
    trackedPath = next;
    if (!next) {
      applyLayout(DEFAULT_LAYOUT);
      return;
    }
    applyLayout(loadDocumentLayout(next, storage) ?? DEFAULT_LAYOUT);
  }

  watch(
    () => options.path.value,
    (next) => {
      onPathChange(next);
    },
    { immediate: true },
  );

  watch(
    () => [options.viewMode.value, options.editorRatio.value] as const,
    () => {
      persistCurrent();
    },
  );

  return {
    persistCurrent,
  };
}
