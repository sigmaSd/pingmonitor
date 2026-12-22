import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { Store } from "../src/store.ts";
import { scratch } from "./_env.ts";

test("store: the first launch watches 1.1.1.1; hosts all removed stay removed", () => {
  const file = join(scratch(), "state.json");
  const store = new Store(file);
  expect(store.saved).toEqual({ hosts: ["1.1.1.1"], bookmarks: [] });
  store.saved.hosts = [];
  store.save();
  expect(new Store(file).saved.hosts).toEqual([]);
});

test("store: the hosts and bookmarks of a version before 0.10 are taken over, once, its files left alone", () => {
  const old = scratch();
  const file = join(scratch(), "state.json");
  writeFileSync(join(old, "monitors.json"), '["1.1.1.1","8.8.8.8"]');
  writeFileSync(join(old, "bookmarks.json"), '[{"ip":"192.168.1.1","name":"Router"}]');
  const store = new Store(file, old);
  expect(store.saved).toEqual({
    hosts: ["1.1.1.1", "8.8.8.8"],
    bookmarks: [{ host: "192.168.1.1", name: "Router" }],
  });
  store.saved.hosts = ["9.9.9.9"];
  store.save();
  expect(new Store(file, old).saved.hosts).toEqual(["9.9.9.9"]);
  expect(readFileSync(join(old, "monitors.json"), "utf8")).toBe('["1.1.1.1","8.8.8.8"]');
});

test("store: what isn't a host in the file is dropped, and a broken file doesn't stop the app", () => {
  const file = join(scratch(), "state.json");
  writeFileSync(
    file,
    JSON.stringify({
      hosts: ["-f", 3, "1.1.1.1", "1.1.1.1"],
      bookmarks: [{ host: "<b>" }, null, { host: "::1" }],
    }),
  );
  expect(new Store(file).saved).toEqual({ hosts: ["1.1.1.1"], bookmarks: [{ host: "::1", name: "" }] });
  writeFileSync(file, "{");
  expect(new Store(file).saved.hosts).toEqual(["1.1.1.1"]);
});
