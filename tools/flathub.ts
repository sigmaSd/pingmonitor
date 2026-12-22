// Flathub's update to this version: a pull request on the app's repository there, whose manifest is pointed at the
// version's tag, with the list of what its offline build needs (generated-sources.json) made again from pnpm-lock.yaml.
//   node tools/flathub.ts            once v<version> is pushed; needs gh and uv
// The rest of the manifest is edited there by hand (docs/packaging.md).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ID = "io.github.sigmasd.pingmonitor";
const GENERATOR = "git+https://github.com/flatpak/flatpak-builder-tools.git#subdirectory=node";

/** The manifest, building `tag` (at `commit`) instead of the version before. */
export function pointAt(manifest: string, tag: string, commit: string): string {
  const source = /( +tag: )\S+(\n +commit: )\S+/;
  if (!source.test(manifest)) throw new Error("the manifest has no tag and commit to change");
  return manifest.replace(source, `$1${tag}$2${commit}`);
}

function run(command: string, args: string[], cwd?: string): string {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
}

if (import.meta.main) {
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
  const tag = `v${pkg.version}`;
  // what the tag is on GitHub, since that is what Flathub builds (`^{}`: the commit under an annotated tag)
  const refs = run("git", ["ls-remote", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`]).split("\n");
  const commit = refs.at(-1)?.split("\t")[0];
  if (!commit) throw new Error(`${tag} isn't on GitHub yet: push it first`);

  const folder = mkdtempSync(join(tmpdir(), "pingmonitor-flathub-"));
  try {
    const lock = join(folder, "pnpm-lock.yaml");
    writeFileSync(lock, run("git", ["show", `${commit}:pnpm-lock.yaml`]) + "\n");
    const repo = join(folder, "flathub");
    run("git", ["clone", "-q", `git@github.com:flathub/${ID}.git`, repo]);
    run("git", ["switch", "-q", "-c", pkg.version], repo);
    const manifest = join(repo, `${ID}.yml`);
    writeFileSync(manifest, pointAt(readFileSync(manifest, "utf8"), tag, commit));
    const generate = [
      "--from",
      GENERATOR,
      "flatpak-node-generator",
      "pnpm",
      lock,
      "--pnpm-store-version",
      "v11",
    ];
    run("uvx", [...generate, "-o", join(repo, "generated-sources.json")]);
    run("git", ["commit", "-qam", pkg.version], repo);
    run("git", ["push", "-q", "-u", "origin", pkg.version], repo);
    const notes = `https://github.com/sigmaSd/pingmonitor/releases/tag/${tag}`;
    console.log(run("gh", ["pr", "create", "--title", pkg.version, "--body", notes], repo));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
