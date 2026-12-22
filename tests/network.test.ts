import { expect, test } from "vite-plus/test";
import { parseTrace } from "../src/network.ts";

test("network: the public address in Cloudflare's answer, and only an address", () => {
  expect(parseTrace("fl=1\nh=x\nip=203.0.113.7\nts=1\n")).toBe("203.0.113.7");
  expect(parseTrace("ip=2001:db8::7\n")).toBe("2001:db8::7");
  expect(parseTrace("ip=<script>\n")).toBeNull();
  expect(parseTrace("<html>sign in to the Wi-Fi</html>")).toBeNull();
});
