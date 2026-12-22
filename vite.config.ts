// The whole toolchain, through Vite+ (`vp`):
//   vp build   the page (app/ui/index.html and its scripts) → app/ui/dist/ (served by src/server.ts)
//   vp pack    the desktop app's main process and the Android app's program, one file each, their dependencies
//              in → dist/app/
//   vp check   format (Oxfmt), lint (Oxlint) and type-check (TypeScript 7) — at commit (.vite-hooks/pre-commit)
//   vp lint    lint and type-check, no formatting: while editing
//   vp test    the tests (Vitest), tests/*.test.ts

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

const ui = fileURLToPath(new URL("./app/ui/", import.meta.url));
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

export default defineConfig({
  root: ui,
  base: "/",
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2023", // Electron's Chromium, and the WebView of a phone not updated lately
    modulePreload: false, // one script
  },
  pack: {
    entry: { electron: "shell/electron/main.ts", android: "shell/android/main.ts" },
    outDir: "dist/app",
    format: "esm",
    platform: "node",
    target: "node24",
    clean: true,
    dts: false,
    // dependencies bundled in: the package needs no node_modules (Electron itself is the runtime)
    deps: { alwaysBundle: [/.*/], neverBundle: ["electron"], onlyBundle: false },
  },
  fmt: {
    printWidth: 110,
    ignorePatterns: ["app/ui/dist/**", "dist/**", "distro/**", "pnpm-lock.yaml", "*.md"],
  },
  lint: {
    ignorePatterns: ["app/ui/dist/**", "dist/**"],
    options: { typeAware: true, typeCheck: true },
    rules: {
      // deliberate here: untyped input (JSON) is cleaned with String(x ?? "")
      "typescript/no-base-to-string": "off",
      "typescript/restrict-template-expressions": "off",
    },
    overrides: [{ files: ["tests/**"], rules: { "typescript/require-array-sort-compare": "off" } }],
  },
  // formatted, linted and type-checked when committed (.vite-hooks/pre-commit), not while editing
  staged: { "*": "vp check --fix" },
  test: {
    root: fileURLToPath(new URL(".", import.meta.url)),
    include: ["tests/*.test.ts"],
  },
});
