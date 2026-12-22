// Before `vp run dist` packages anything: what the .rpm needs on this machine, said plainly — electron-builder
// would otherwise fail a minute in, on a line from deep inside its packaging tool (fpm, which brings its own
// Ruby). The AppImage needs none of it (`vp run install-app` builds only that).

import { spawn } from "node:child_process";

/** Run `cmd args`: whether it succeeded, and its output (false also when it isn't installed). */
const run = (cmd: string, args: string[]) =>
  new Promise<{ ok: boolean; out: string }>((resolve) => {
    let out = "";
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"] });
    child.stdout.on("data", (b: Buffer) => (out += b));
    child.on("error", () => resolve({ ok: false, out }));
    child.on("close", (code) => resolve({ ok: code === 0, out }));
  });

/** The shared library `soname` is known to the system's loader; null when that can't be told. */
async function hasLibrary(soname: string): Promise<boolean | null> {
  const r = await run("ldconfig", ["-p"]);
  if (!r.ok) return null;
  return r.out.split("\n").some((line) => line.trim().startsWith(`${soname} `));
}

if (process.platform === "linux") {
  const missing: string[] = [];
  if (!(await run("rpmbuild", ["--version"])).ok) missing.push("rpm-build");
  // fpm's Ruby is linked against the old libcrypt.so.1, which Fedora keeps in libxcrypt-compat
  if ((await hasLibrary("libcrypt.so.1")) === false) missing.push("libxcrypt-compat");
  if (missing.length) {
    console.error(`The .rpm can't be built here: ${missing.join(" and ")} missing.
  sudo dnf install ${missing.join(" ")}
then run \`vp run dist\` again. (To install the app on this machine, \`vp run install-app\` is enough: the AppImage doesn't need them.)`);
    process.exit(1);
  }
}
