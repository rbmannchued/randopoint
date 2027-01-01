# F-Droid build notes

The Android project depends on the Capacitor packages installed from
`package-lock.json`, so the web build and `cap sync` must run before Gradle
configures the Android project. The F-Droid recipe should use its raw `build`
mode rather than the automatic Gradle mode.

## Build command

The raw build command for the F-Droid metadata is:

```yaml
build:
  - npm ci --ignore-scripts
  - FDROID_GRADLE=system npm run android:fdroid
output: android/app/build/outputs/apk/release/app-release-unsigned.apk
```

`npm run android:fdroid` builds the Vite assets, runs `cap sync android`, then
builds the unsigned release APK. `FDROID_GRADLE=system` makes the helper use the
Gradle installation provided by F-Droid instead of downloading the wrapper
distribution.

The current Capacitor 6 CLI expects the older CommonJS default export from
`tar`. Its audited, patched `tar` 8 dependency uses named CommonJS exports, so
`scripts/patch-capacitor-cli.mjs` adjusts the CLI's template extractor before
`cap sync`. The patch is checked into the project as source and fails closed if
the expected CLI code changes.

For local testing with the checked-in Gradle wrapper:

```sh
npm ci --ignore-scripts
npm run android:fdroid
```

The recipe also needs Node.js. Debian Trixie buildservers provide OpenJDK 21
as the default Java, which is compatible with this project. Do not install or
set `JAVA_HOME` to Java 17; it is not available in Trixie.

One pinned Node.js setup for the F-Droid metadata is:

```yaml
sudo:
  - apt-get update
  - apt-get install -y ca-certificates curl xz-utils
  - curl -fsSLo /tmp/node.tar.xz https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz
  - echo 'e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17  /tmp/node.tar.xz' | sha256sum -c -
  - tar -xJf /tmp/node.tar.xz --strip-components=1 -C /usr/local
```

The metadata should remove `android/gradle/wrapper/gradle-wrapper.jar` and put
`/usr/local/bin` on `PATH`. The output path above is the unsigned APK F-Droid
expects to sign.

Android location uses the platform `LocationManager`, not Google Play Services.
This keeps proprietary Google location classes out of the F-Droid APK.

**Pin the metadata build to a published source revision that contains these
changes.** A new source release/tag is required before updating the F-Droid
metadata. This recipe has been tested locally; an F-Droid build-server run and
review are still required.
