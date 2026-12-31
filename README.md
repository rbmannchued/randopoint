<p align="center">
  <img src="public/randopoint-owl.svg" alt="Randopoint owl logo" width="120">
</p>

<h1 align="center">Randopoint</h1>

<p align="center">An Android walking-exploration app built with Capacitor, Leaflet, and OpenStreetMap. Discover destinations along mapped paths and record the places you visit.</p>

## Features

- Choose a walking-distance limit from 500 m to 10 km.
- Explore in Hardcore or Casual mode, with separate scores.
- Check in near a destination using a fresh, accurate location fix.
- Keep visit history, optional notes, photos, and scores in local IndexedDB on the device.
- Create and share a visit card on the device; choose whether to include the location and note.

## Screenshots

<p>
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/1.png" width="180" alt="Randopoint Casual mode and nearby map">
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/2.png" width="180" alt="Randopoint Hardcore mode with an active destination">
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/3.png" width="180" alt="Randopoint arrival celebration">
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/4.png" width="180" alt="Randopoint visit sharing screen">
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/5.png" width="180" alt="Randopoint visit sharing screen">
</p>

## Location, network, and safety

Location access is used to find nearby destinations and verify arrivals. Location updates stop when the app is in the background. A high-accuracy fix is requested for arrival verification or when you tap the locate button.

The app downloads nearby path data from OpenStreetMap's Overpass services. It rounds the query center to about 100 m and calculates a route on the device. Map tiles are also loaded from OpenStreetMap. The app does not send visit photos, notes, scores, or visit history to an app backend; it has no account or app backend.

Google Fonts are currently requested from Google's font service. The walking-directions button opens Google Maps externally only when tapped and includes the destination coordinates. Its route may differ from the in-app estimate.

Map data can be incomplete. Some destinations may be offset from a path and may be on private or inaccessible land. Do not trespass, enter unsafe areas, or rely on the app as a navigation or safety tool. Check access and local conditions before walking.

## Build a debug APK

Requirements: Node.js/npm and the Android SDK/JDK versions supported by the Gradle wrapper.

```sh
npm ci
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

The APK is created at `android/app/build/outputs/apk/debug/app-debug.apk`.

## F-Droid listing metadata

Store listing text is maintained under `fastlane/metadata/android/`. The English (`en-US`) listing is the primary listing; a Brazilian Portuguese (`pt-BR`) translation is also included. The F-Droid build recipe still needs to be validated against the published source and release revision before submission.

## License

The project is licensed under the GNU General Public License, version 3 only (GPL-3.0-only). See [LICENSE](LICENSE). Third-party components and resources retain their own licenses and notices.
