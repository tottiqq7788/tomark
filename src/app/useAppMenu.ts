import type { UnlistenFn } from "@tauri-apps/api/event";
import { isWindows } from "@/shared/isWindows";

export const MENU_ACTION_EVENT = "tomark-menu-action";

export type MenuActionId = "file-new" | "file-open" | "file-save-as";

export interface AppMenuHandlers {
  newDocument: () => void | Promise<void>;
  openDocument: () => void | Promise<void>;
  saveAs: () => void | Promise<void>;
  isBlocked?: () => boolean;
}

export interface AppMenuInstallation {
  /** Native app-menu accelerators own file shortcuts on macOS/Linux only. */
  fileOpsViaMenu: boolean;
  /** Windows custom titlebar opens the native File menu at logical coordinates. */
  popupFileMenu: ((x: number, y: number) => Promise<void>) | null;
  dispose: UnlistenFn;
}

async function emitMenuActionToFocused(action: MenuActionId) {
  const [{ getAllWindows, getCurrentWindow }, { emitTo }] = await Promise.all([
    import("@tauri-apps/api/window"),
    import("@tauri-apps/api/event"),
  ]);
  const windows = await getAllWindows();
  for (const window of windows) {
    if (await window.isFocused()) {
      await emitTo(window.label, MENU_ACTION_EVENT, { action });
      return;
    }
  }
  await emitTo(getCurrentWindow().label, MENU_ACTION_EVENT, { action });
}

/**
 * Installs the platform menu surface. macOS/Linux use the native app menu;
 * Windows exposes a native popup for the custom one-line titlebar.
 * Actions are routed to the focused document window.
 */
export async function installAppMenu(
  _handlers: AppMenuHandlers,
): Promise<AppMenuInstallation> {
  const { Menu, MenuItem, PredefinedMenuItem, Submenu } = await import(
    "@tauri-apps/api/menu"
  );
  const isMac = navigator.userAgent.includes("Mac");

  const run = (action: MenuActionId) => {
    void emitMenuActionToFocused(action);
  };

  const createFileItems = async () => [
    await MenuItem.new({
      id: "file-new",
      text: "新建",
      accelerator: "CmdOrCtrl+N",
      action: () => run("file-new"),
    }),
    await MenuItem.new({
      id: "file-open",
      text: "打开…",
      accelerator: "CmdOrCtrl+O",
      action: () => run("file-open"),
    }),
    await PredefinedMenuItem.new({ item: "Separator" }),
    await MenuItem.new({
      id: "file-save-as",
      text: "另存为…",
      accelerator: "CmdOrCtrl+Shift+S",
      action: () => run("file-save-as"),
    }),
  ];

  const createEditItems = async () => [
    await PredefinedMenuItem.new({ item: "Cut" }),
    await PredefinedMenuItem.new({ item: "Copy" }),
    await PredefinedMenuItem.new({ item: "Paste" }),
    await PredefinedMenuItem.new({ item: "SelectAll" }),
  ];

  if (isWindows()) {
    const menu = await Menu.new({ items: await createFileItems() });
    return {
      fileOpsViaMenu: false,
      popupFileMenu: async (x, y) => {
        const [{ LogicalPosition }, { getCurrentWindow }] = await Promise.all([
          import("@tauri-apps/api/dpi"),
          import("@tauri-apps/api/window"),
        ]);
        await menu.popup(new LogicalPosition(x, y), getCurrentWindow());
      },
      dispose: () => {
        // Resource lifetime is tied to the WebView; no attached window menu remains.
      },
    };
  }

  const fileSubmenu = await Submenu.new({
    text: "文件",
    items: await createFileItems(),
  });
  const editSubmenu = await Submenu.new({
    text: "编辑",
    items: await createEditItems(),
  });

  if (isMac) {
    const appSubmenu = await Submenu.new({
      text: "tomark",
      items: [
        await PredefinedMenuItem.new({ item: { About: null } }),
        await PredefinedMenuItem.new({ item: "Separator" }),
        await PredefinedMenuItem.new({ item: "Hide" }),
        await PredefinedMenuItem.new({ item: "HideOthers" }),
        await PredefinedMenuItem.new({ item: "ShowAll" }),
        await PredefinedMenuItem.new({ item: "Separator" }),
        await PredefinedMenuItem.new({ item: "Quit" }),
      ],
    });
    const menu = await Menu.new({
      items: [appSubmenu, fileSubmenu, editSubmenu],
    });
    await menu.setAsAppMenu();
  } else {
    const menu = await Menu.new({ items: [fileSubmenu, editSubmenu] });
    await menu.setAsAppMenu();
  }

  return {
    fileOpsViaMenu: true,
    popupFileMenu: null,
    dispose: () => {
      // Native menu is replaced on next install; nothing to free per-item.
    },
  };
}
