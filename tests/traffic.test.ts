import { expect, test } from "vite-plus/test";
import { cards, parseNetDev, TrafficMeter, type Counters } from "../src/traffic.ts";

const NET_DEV = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 9499145798 2379729    0    0    0     0          0         0 9499145798 2379729    0    0    0     0       0          0
 wlan0:5000 10 0 0 0 0 0 0 700 8 0 0 0 0 0 0
tailscale0: 4000  9    0    0    0     0          0         0 600  7    0    0    0     0       0          0
docker0: 3 1 0 0 0 0 0 0 4 1 0 0 0 0 0 0
`;

test("traffic: the kernel's counters", () => {
  const all = parseNetDev(NET_DEV);
  expect([...all.keys()]).toEqual(["lo", "wlan0", "tailscale0", "docker0"]);
  expect(all.get("wlan0")).toEqual({ down: 5000, up: 700 });
});

test("traffic: a VPN's and containers' traffic isn't counted twice", () => {
  const all = parseNetDev(NET_DEV);
  expect([...cards(all, (name) => name === "wlan0").keys()]).toEqual(["wlan0"]);
  expect([...cards(all, () => false).keys()]).toEqual(["wlan0"]); // where devices can't be told: by name
});

test("traffic: the total starts at zero when the app opens and adds up", () => {
  let now: Record<string, Counters> = { wlan0: { down: 1_000_000, up: 50_000 } };
  const meter = new TrafficMeter(0, () => new Map(Object.entries(now)));
  expect(meter.tick(1)).toMatchObject({ down: 0, up: 0 });
  now = { wlan0: { down: 1_002_000, up: 50_500 } };
  expect(meter.tick(1001)).toEqual({ downSpeed: 2000, upSpeed: 500, down: 2000, up: 500 });
  now = { wlan0: { down: 1_002_000, up: 50_500 } };
  expect(meter.tick(2001)).toEqual({ downSpeed: 0, upSpeed: 0, down: 2000, up: 500 });
  // opened again: from zero
  expect(new TrafficMeter(0, () => new Map(Object.entries(now))).tick(1)).toMatchObject({ down: 0, up: 0 });
});

test("traffic: a card unplugged, plugged back, or new never takes the total back", () => {
  let now: Record<string, Counters> = { eth0: { down: 1000, up: 0 } };
  const meter = new TrafficMeter(0, () => new Map(Object.entries(now)));
  now = { eth0: { down: 1500, up: 0 } };
  expect(meter.tick(1000)!.down).toBe(500);
  now = {};
  expect(meter.tick(2000)!.down).toBe(500);
  now = { eth0: { down: 200, up: 0 }, usb0: { down: 30, up: 0 } }; // counts from zero again
  expect(meter.tick(3000)!.down).toBe(730);
});

test("traffic: nothing where the system doesn't tell (Android)", () => {
  expect(new TrafficMeter(0, () => null).tick(1000)).toBeNull();
});
