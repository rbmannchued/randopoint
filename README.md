# Randopoint

An Android prototype built with Capacitor, Leaflet, and OpenStreetMap. Scores, mode, active destinations, notes, photos, and visit history are stored in the device's local IndexedDB. There is no app backend or account.

## Game modes

- **Hardcore:** one active destination at a time. Reach and log it before revealing another. Changing modes does not clear the active destination.
- **Casual:** arriving unlocks another destination immediately. If a destination is left unfinished, the next one unlocks on the following local day.
- **Separate scores:** 100 points for arrival, up to 100 for route distance, and 50 for completing without skipping.
- **Arrival check-in:** within 50 m, the location marker pulses and prompts the user to tap the destination pin. The app then verifies a fresh GPS fix within 50 m. A note and photo are optional.

The location marker updates while the app is in the foreground. Android updates are throttled to at least one minute; the watcher stops while the app is in the background. A high-accuracy location fix is requested only for arrival verification or when the user taps the locate button.

The **Visits** page shows the local history and can create a 4:5 PNG share card with the visit photo, optional note, map preview, coordinates, date, and score. Location and note can be hidden before export. The image is composed on-device; Android can save it to `Documents/Randopoint` or open the system share sheet. The map preview uses OpenStreetMap tiles when online and falls back to an illustrated map.

## Maps and privacy

Destinations are selected within a 500 m–10 km walking-distance limit on mapped streets and paths. About one in four destinations is offset 10–25 m to the side of a path; these points avoid mapped water but may be on private or inaccessible land. The app downloads nearby OpenStreetMap data from Overpass, rounds the query center to about 100 m, and calculates a path through that graph on the device. Map data can be incomplete. Map tiles and nearby path queries use the internet; the app does not send photos, notes, scores, or visit history to a backend.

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
