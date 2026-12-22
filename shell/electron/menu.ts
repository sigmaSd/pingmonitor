// The right-click menu: cut / copy / paste in a text field, copy on a selection. Elsewhere the page shows none
// (app/ui/desktop.ts).

import { Menu, type MenuItemConstructorOptions } from "electron";

export function contextMenu(params: Electron.ContextMenuParams): Menu | null {
  const f = params.editFlags;
  const items: MenuItemConstructorOptions[] = [];
  if (params.isEditable) {
    items.push(
      { label: "Cut", role: "cut", enabled: f.canCut },
      { label: "Copy", role: "copy", enabled: f.canCopy },
      { label: "Paste", role: "paste", enabled: f.canPaste },
      { type: "separator" },
      { label: "Select all", role: "selectAll", enabled: f.canSelectAll },
    );
  } else if (params.selectionText.trim()) items.push({ label: "Copy", role: "copy" });
  return items.length ? Menu.buildFromTemplate(items) : null;
}
