import "./_env.ts";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vite-plus/test";
import { cleanHost, parsePing, pingCommand, pingTrouble, PingSession, type Trouble } from "../src/ping.ts";
import { scratch, until } from "./_env.ts";

test("hosts: addresses and names, and what a pasted web address points to", () => {
  expect(cleanHost(" 1.1.1.1 ")).toBe("1.1.1.1");
  expect(cleanHost("2606:4700::1111")).toBe("2606:4700::1111");
  expect(cleanHost("[::1]")).toBe("::1");
  expect(cleanHost("fe80::1%wlan0")).toBe("fe80::1%wlan0");
  expect(cleanHost("Example.com.")).toBe("example.com");
  expect(cleanHost("my_nas.local")).toBe("my_nas.local");
  expect(cleanHost("bücher.example")).toBe("xn--bcher-kva.example");
  expect(cleanHost("https://example.com/a?b")).toBe("example.com");
});

test("hosts: options, commands, markup and mistyped addresses are refused", () => {
  const bad = [
    "",
    "-f",
    "--help",
    "-I eth0",
    "a b",
    "a;id",
    "$(id)",
    "`id`",
    "a|b",
    "<img src=x>",
    "a/b",
    "1.1.1",
    "300.1.1.1",
    "-x.com",
    "a..b",
  ];
  for (const typed of bad) expect([typed, cleanHost(typed)]).toEqual([typed, null]);
});

test("ping is told the address family (issue #6), and gets nothing but the address", () => {
  expect(pingCommand("1.1.1.1", "linux")).toEqual(["ping", ["-n", "-O", "-4", "1.1.1.1"]]);
  expect(pingCommand("::1", "linux")).toEqual(["ping", ["-n", "-O", "-6", "::1"]]);
});

test("Android's ping has no -4 or -6, and IPv6 is ping6", () => {
  expect(pingCommand("1.1.1.1", "android")).toEqual(["ping", ["-n", "-O", "1.1.1.1"]]);
  expect(pingCommand("::1", "android")).toEqual(["ping6", ["-n", "-O", "::1"]]);
});

test("ping's lines: answers, missing answers, and the rest left out", () => {
  expect(parsePing("64 bytes from 1.1.1.1: icmp_seq=2 ttl=54 time=29.9 ms")).toEqual({
    type: "reply",
    seq: 2,
    ms: 29.9,
  });
  expect(parsePing("64 bytes from ::1: icmp_seq=1 ttl=64 time<1 ms")).toEqual({
    type: "reply",
    seq: 1,
    ms: 1,
  });
  expect(parsePing("no answer yet for icmp_seq=3")).toEqual({ type: "lost", seq: 3 });
  expect(parsePing("From 192.168.1.38 icmp_seq=1 Destination Host Unreachable")).toBeNull();
  expect(parsePing("PING 1.1.1.1 (1.1.1.1) 56(84) bytes of data.")).toBeNull();
});

test("ping's errors: not permitted is told from no network", () => {
  // as said by iputils 20250605 without the right to ping, and by older ones
  expect(pingTrouble("ping: socktype: SOCK_RAW\nping: socket: Operation not permitted\n")).toBe(
    "not-allowed",
  );
  expect(pingTrouble("ping: => missing cap_net_raw+p capability or setuid?")).toBe("not-allowed");
  expect(pingTrouble("ping: connect: Network is unreachable")).toBe("unreachable");
  expect(pingTrouble("")).toBeNull();
});

const sessions: PingSession[] = [];
afterEach(() => sessions.splice(0).forEach((s) => s.stop()));

/** A session whose `ping` is the script `sh`, and what it said. */
function run(sh: string | null, host = "192.0.2.1") {
  const command = join(scratch(), "ping");
  if (sh !== null) {
    writeFileSync(command, `#!/bin/sh\n${sh}\n`);
    chmodSync(command, 0o755);
  }
  const heard: { lost: string[]; answers: [number, string][]; trouble: (Trouble | null)[] } = {
    lost: [],
    answers: [],
    trouble: [],
  };
  const session = new PingSession(
    host,
    {
      lost: (_at, key) => heard.lost.push(key),
      answer: (_at, ms, key) => heard.answers.push([ms, key]),
      trouble: (t) => heard.trouble.push(t),
    },
    command,
  );
  sessions.push(session);
  session.start();
  return heard;
}

test("a session: a late answer has the key of the ping counted as lost", async () => {
  const heard = run(`echo "no answer yet for icmp_seq=1"
echo "64 bytes from x: icmp_seq=1 ttl=1 time=1200 ms"
echo "64 bytes from x: icmp_seq=2 ttl=1 time=20.5 ms"
exec sleep 60`);
  await until(() => heard.answers.length === 2);
  expect(heard.answers.map(([ms]) => ms)).toEqual([1200, 20.5]);
  expect(heard.lost).toEqual([heard.answers[0][1]]);
  expect(heard.answers[1][1]).not.toBe(heard.answers[0][1]);
});

test("a session: started again (after a pause), its pings aren't taken for the earlier ones", async () => {
  const answer = `echo "64 bytes from x: icmp_seq=1 ttl=1 time=20 ms"; exec sleep 60`;
  const [first, second] = [run(answer), run(answer)];
  await until(() => first.answers.length > 0 && second.answers.length > 0);
  expect(first.answers[0][1]).not.toBe(second.answers[0][1]);
});

test("a session: not being allowed to ping isn't a lost connection", async () => {
  const heard = run(`echo "ping: socket: Operation not permitted" >&2; exit 2`);
  await until(() => heard.trouble.length > 0);
  expect(heard.trouble).toEqual(["not-allowed"]);
  expect(heard.lost).toEqual([]);
});

test("a session: no ping command", async () => {
  const heard = run(null);
  await until(() => heard.trouble.length > 0);
  expect(heard.trouble).toEqual(["no-ping"]);
  expect(heard.lost).toEqual([]);
});

test("a session: without a network it keeps trying, and each try counts as lost", async () => {
  const heard = run(`echo "ping: connect: Network is unreachable" >&2; exit 2`);
  await until(() => heard.lost.length >= 2);
  expect(heard.trouble[0]).toBe("unreachable");
});

test("a session: silence is no answer either (the network left while ping was running)", async () => {
  const heard = run(`exec sleep 60`);
  await until(() => heard.lost.length >= 2, 7000);
}, 10_000);
