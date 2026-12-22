import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import { pointAt } from "../tools/flathub.ts";
import { releaseNotes } from "../tools/release-notes.ts";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};

test("this version has its release notes, written before it is tagged", () => {
  expect(existsSync(new URL(`../docs/releases/v${pkg.version}.md`, import.meta.url))).toBe(true);
});

test("Flathub's store page has this version first, with this version's screenshots", () => {
  const metainfo = readFileSync(
    new URL("../distro/io.github.sigmasd.pingmonitor.metainfo.xml", import.meta.url),
    "utf8",
  );
  expect(/<release version="([^"]+)"/.exec(metainfo)?.[1]).toBe(pkg.version);
  const tags = [...metainfo.matchAll(/<image>[^<]*\/pingmonitor\/([^/]+)\//g)].map((image) => image[1]);
  expect(new Set(tags)).toEqual(new Set([`v${pkg.version}`]));
});

test("release notes: images are linked where GitHub's release page can show them, then where to download", () => {
  const notes = releaseNotes("## New\n\n![A screen](images/x.jpg)\n", "v1.2.3");
  expect(notes).toContain(
    "](https://raw.githubusercontent.com/sigmaSd/pingmonitor/v1.2.3/docs/releases/images/x.jpg)",
  );
  expect(notes).toContain("Download for your system");
});

test("Flathub's manifest is pointed at the new tag and its commit, and nothing else changes", () => {
  const manifest =
    "sources:\n      - type: git\n        tag: v1.0.0\n        commit: aaa\n      - sha256: bbb\n";
  expect(pointAt(manifest, "v1.1.0", "ccc")).toBe(manifest.replace("v1.0.0", "v1.1.0").replace("aaa", "ccc"));
  expect(() => pointAt("sources: []\n", "v1.1.0", "ccc")).toThrow("no tag");
});
