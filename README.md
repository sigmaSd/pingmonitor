# Ping Monitor

Pings several hosts at once and charts the answers live, for Linux and Android.

![The live chart, the table and the history (sample data)](docs/screenshots/main-dark.png)

<img src="docs/screenshots/phone-dark.png" width="300" alt="On a phone (sample data)">

## Get it

- **Linux**: the AppImage, .deb or .rpm from the [latest release](https://github.com/sigmaSd/pingmonitor/releases/latest), or
  [Flathub](https://flathub.org/en/apps/io.github.sigmasd.pingmonitor)
- **Android**: the APK from the [latest release](https://github.com/sigmaSd/pingmonitor/releases/latest)

## Features

- Several hosts on one chart, with the time without an answer in red
- Average, slowest, loss and downtime of each since the app was opened, and a history that marks the bad moments
- Download and upload speed, and the data used since the app was opened (Linux)
- Public and local IP addresses, updated when the network or VPN changes
- Bookmarks with names

## Build

```bash
pnpm install
pnpm run dev        # the desktop app
pnpm run appimage   # dist/packages/
pnpm run apk        # dist/, with nodeapk (needs a JDK)
```

See [packaging and releasing](docs/packaging.md).

## License

MIT
