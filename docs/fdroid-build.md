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

The recipe also needs Node.js and Java 17 available. One pinned Node.js setup
for the F-Droid metadata is:

```yaml
sudo:
  - apt-get update
  - apt-get install -y ca-certificates curl xz-utils openjdk-17-jdk-headless
  - curl -fsSLo /tmp/node.tar.xz https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz
  - echo 'e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17  /tmp/node.tar.xz' | sha256sum -c -
  - tar -xJf /tmp/node.tar.xz --strip-components=1 -C /usr/local
```

The metadata should remove `android/gradle/wrapper/gradle-wrapper.jar` and run
the build with `JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64` and
`PATH=/usr/local/bin:$JAVA_HOME/bin:$PATH`. The output path above is the
unsigned APK F-Droid expects to sign.

**Pin the metadata build to a published source revision that contains these
changes.** The existing `v1.0.1` tag predates the locally bundled fonts and
build helper, so it must not be used for that build. This recipe has been
tested locally; an F-Droid build-server run and review are still required.
