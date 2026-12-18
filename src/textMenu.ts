import { Menu, type BaseWindow, type MenuItemConstructorOptions, type WebContents } from 'electron';

export function attachTextMenu(window: BaseWindow, contents: WebContents): void {
  contents.on('context-menu', (_event, { selectionText, isEditable, editFlags }) => {
    const items: MenuItemConstructorOptions[] = [];
    if (selectionText && editFlags.canCopy) {
      items.push({ label: 'Copy', click: () => contents.copy() });
    }
    if (isEditable) {
      items.push({ label: 'Paste', enabled: editFlags.canPaste, click: () => contents.paste() });
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window });
  });
}
