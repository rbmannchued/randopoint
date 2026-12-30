# Randopoint

An Android prototype built with Capacitor, Leaflet, and OpenStreetMap. Scores, mode, active destinations, notes, photos, and visit history are stored in the device's local IndexedDB. There is no app backend or account.

## Game modes

- **Hardcore:** one active destination at a time. Reach and log it before revealing another. Changing modes does not clear the active destination.
- **Casual:** arriving unlocks another destination immediately. If a destination is left unfinished, the next one unlocks on the following local day.
- **Separate scores:** 100 points for arrival, up to 100 for route distance, and 50 for completing without skipping.
- **Arrival check-in:** the app shows the check-in action when the live location is close to the destination, then verifies a fresh GPS fix within 100 m. A note and photo are optional.

The location marker updates while the app is in the foreground. Android updates are throttled to at least one minute; the watcher stops while the app is in the background. A high-accuracy location fix is requested only for arrival verification or when the user taps the locate button.

## Maps and privacy

Destinations are selected on mapped walkable streets or paths. The app downloads nearby OpenStreetMap data from Overpass, rounds the query center to about 100 m, and calculates a path through that graph on the device. It filters mapped water areas and bridges, but map data can be incomplete. Map tiles and nearby path queries use the internet; the app does not send photos, notes, scores, or visit history to a backend.

The Google Maps button opens external walking directions. Its route may differ from the in-app route estimate. The walking-time figure is an estimate.

## Build a debug APK

```sh
npm install
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

The APK is created at `android/app/build/outputs/apk/debug/app-debug.apk`.
