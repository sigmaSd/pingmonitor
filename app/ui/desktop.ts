// Shared by every window: no browser context menu (Reload, Inspect element…) outside text fields, where
// right-click keeps copy/paste and spelling suggestions (shell/electron/menu.ts).
document.addEventListener("contextmenu", (e) => {
  if (!(e.target as Element).closest?.("input, textarea, [contenteditable]")) e.preventDefault();
});

// A file dropped anywhere else must not replace the page (only drop zones take files: they handle their own
// dragover/drop and stop propagation).
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => e.preventDefault());
