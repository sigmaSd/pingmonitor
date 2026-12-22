# Packaging and releasing

## Building

- `vp run dist`: AppImage, .deb and .rpm, into `dist/packages/`. `vp run appimage` builds the AppImage alone;
  `vp run install-app` also installs it for the current user.
- `vp run apk`: the APK, with [nodeapk](https://github.com/sigmaSd/nodeapk), signed with the debug key.
  `vp run apk-dev` installs a development build beside the released app.

Linux and Android only: the app reads the output of Linux's `ping` and the traffic counters in `/proc/net/dev`
(which Android doesn't let apps read, so the phone shows no traffic).

## Releasing

1. Raise `version` in package.json and write `docs/releases/v<version>.md` (a test fails without it). Check
   `vp outdated` and `vp pm audit`. Screenshots: `tools/screenshots.ts`.
2. Commit, push, and wait for Check to pass.
3. Tag `v<version>` and push the tag. The release workflow builds the Linux packages into a draft release.
4. Build the APK from a fresh clone of the tag, signed with the app's key, and add it to the draft:

   ```bash
   pnpm install && pnpm exec vp build && pnpm exec vp pack
   NODEAPK_KEYSTORE_PASSWORD="$(cat ~/dev/sign-keys/pingmonitor/keystore-password.txt)" pnpm exec nodeapk build \
     --keystore ~/dev/sign-keys/pingmonitor/pingmonitor.keystore --out dist/pingmonitor-android.apk
   gh release upload v<version> dist/pingmonitor-android.apk
   ```

5. Publish: `gh release edit v<version> --draft=false --latest`. Then Flathub, below.

The key is kept outside the repository and off GitHub. Back it up: an APK signed with another key can't update the
installed one. The APKs before 0.10 had a throwaway key: they have to be uninstalled first.

## Flathub

The manifest is in [its own repository](https://github.com/flathub/io.github.sigmasd.pingmonitor). It builds this one
at its tag, without network: `generated-sources.json` there lists what `pnpm-lock.yaml` names, and Electron. It adds
`ping` (iputils) and `ip` (iproute2, to notice a VPN's new routes). The menu entry, icon and store page are in `distro/`.

Before tagging, add the version to `distro/*.metainfo.xml` (a test fails without it), and point its screenshots at the
new tag. Once the tag is pushed, `node tools/flathub.ts` opens the pull request (it needs `uv` and `gh`). When its test
build succeeds, try that build, then merge: Flathub publishes it within a few hours.

The manifest names pnpm's own download: change it there when `packageManager` moves to a new major version.
