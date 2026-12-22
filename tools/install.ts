// Install the built app for the current user, on Linux (`vp run install-app` builds the AppImage, then runs
// this):
//   ~/.local/share/pingmonitor/app/PingMonitor.AppImage           the app (it updates itself in place, once a source is set)
//   ~/.local/bin/pingmonitor                                symlink to it
//   ~/.local/share/applications/pingmonitor.desktop         the menu entry (its windows belong to it)
//   ~/.local/share/icons/hicolor/scalable/apps/pingmonitor.svg
// The app's own files (settings, data) are elsewhere (~/.config/Ping Monitor) and are not touched.

import { spawn } from "node:child_process";
import { chmod, copyFile, mkdir, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Does this program run? (false when it is missing) */
const works = (cmd: string, args: string[]) =>
  new Promise<boolean>((resolve) => {
    const child = spawn(cmd, args, { stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });

const home = process.env.HOME!;
const packages = fileURLToPath(new URL("../dist/packages/", import.meta.url));
const dest = `${process.env.XDG_DATA_HOME ?? `${home}/.local/share`}/pingmonitor/app`;
const appImage = `${dest}/PingMonitor.AppImage`;
const bin = `${home}/.local/bin/pingmonitor`;
const desktop = `${home}/.local/share/applications/pingmonitor.desktop`;
const iconDir = `${home}/.local/share/icons/hicolor/scalable/apps`;

const built = (await readdir(packages).catch(() => []))
  .filter((f) => /^PingMonitor-.+\.AppImage$/.test(f))
  .sort();
if (!built.length) {
  console.error("No AppImage in dist/packages: run `vp run install-app`, which builds it first.");
  process.exit(1);
}
const source = join(packages, built.at(-1)!);

await rm(dest, { recursive: true }).catch(() => {}); // the previous build
await mkdir(dest, { recursive: true });
await copyFile(source, appImage);
await chmod(appImage, 0o755);

await mkdir(`${home}/.local/bin`, { recursive: true });
await rm(bin).catch(() => {}); // the previous symlink
await symlink(appImage, bin);

await mkdir(iconDir, { recursive: true });
await copyFile(fileURLToPath(new URL("../app/icon.svg", import.meta.url)), `${iconDir}/pingmonitor.svg`);
// only refresh an existing cache: creating one could hide icons other apps install later
const hicolor = `${home}/.local/share/icons/hicolor`;
if (
  await stat(`${hicolor}/icon-theme.cache`).then(
    () => true,
    () => false,
  )
) {
  await works("gtk-update-icon-cache", ["-f", "-t", hicolor]);
}

await mkdir(`${home}/.local/share/applications`, { recursive: true });
await writeFile(
  desktop,
  `[Desktop Entry]
Type=Application
Name=Ping Monitor
Comment=Live ping, charted
Exec=${appImage} %U
Icon=pingmonitor
Terminal=false
StartupWMClass=pingmonitor
Categories=Network;Monitor;
`,
);
console.log(
  `Installed (${built.at(-1)}):\n  ${appImage}\n  ${bin}\n  ${desktop}\n  ${iconDir}/pingmonitor.svg`,
);
// the AppImage mounts itself with FUSE (its runtime has libfuse 3 inside, but needs the system's fusermount3);
// without it, it quits at once — from the menu, without a word
if (!(await works("fusermount3", ["-V"])))
  console.warn(
    "Ping Monitor will not open yet: the AppImage needs fusermount3, missing here.\n  sudo dnf install fuse3",
  );
