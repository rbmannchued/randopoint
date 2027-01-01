package io.github.rbmannchued.randopoint;

import android.Manifest;
import android.content.Context;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.HashMap;
import java.util.Map;

@CapacitorPlugin(
    name = "Geolocation",
    permissions = {
        @Permission(strings = { Manifest.permission.ACCESS_COARSE_LOCATION }, alias = "coarseLocation"),
        @Permission(
            strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION },
            alias = "location"
        )
    }
)
public class GeolocationPlugin extends Plugin {

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, PluginCall> watchingCalls = new HashMap<>();
    private final Map<String, LocationListener> watchListeners = new HashMap<>();

    @PluginMethod
    public void getCurrentPosition(PluginCall call) {
        if (hasLocationPermission(call)) {
            getPosition(call);
        } else {
            requestLocationPermission(call);
        }
    }

    @PluginMethod(returnType = PluginMethod.RETURN_CALLBACK)
    public void watchPosition(PluginCall call) {
        call.setKeepAlive(true);
        if (hasLocationPermission(call)) {
            startWatch(call);
        } else {
            requestLocationPermission(call);
        }
    }

    @PluginMethod
    public void clearWatch(PluginCall call) {
        String id = call.getString("id");
        if (id == null) {
            call.reject("Watch call id must be provided");
            return;
        }
        stopWatch(id);
        call.resolve();
    }

    @PermissionCallback
    private void locationPermissionCallback(PluginCall call) {
        if (!hasCoarseLocationPermission()) {
            call.reject("Location permission was denied");
        } else if ("watchPosition".equals(call.getMethodName())) {
            startWatch(call);
        } else {
            getPosition(call);
        }
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        LocationManager manager = getLocationManager();
        for (LocationListener listener : watchListeners.values()) {
            manager.removeUpdates(listener);
        }
        watchListeners.clear();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        for (PluginCall call : watchingCalls.values()) {
            startWatch(call);
        }
    }

    private void requestLocationPermission(PluginCall call) {
        String alias = call.getBoolean("enableHighAccuracy", false) ? "location" : "coarseLocation";
        requestPermissionForAlias(alias, call, "locationPermissionCallback");
    }

    private boolean hasLocationPermission(PluginCall call) {
        String alias = call.getBoolean("enableHighAccuracy", false) ? "location" : "coarseLocation";
        return getPermissionState(alias) == PermissionState.GRANTED;
    }

    private boolean hasCoarseLocationPermission() {
        return getPermissionState("coarseLocation") == PermissionState.GRANTED
            || getPermissionState("location") == PermissionState.GRANTED;
    }

    @SuppressWarnings("MissingPermission")
    private void getPosition(PluginCall call) {
        int maximumAge = call.getInt("maximumAge", 0);
        Location lastLocation = getLastLocation(maximumAge);
        if (lastLocation != null) {
            call.resolve(toJSObject(lastLocation));
            return;
        }

        LocationManager manager = getLocationManager();
        String provider = chooseProvider(manager, call.getBoolean("enableHighAccuracy", false));
        if (provider == null) {
            call.reject("Location services are not enabled");
            return;
        }

        final LocationListener[] listenerRef = new LocationListener[1];
        Runnable timeout = () -> {
            if (listenerRef[0] != null) {
                manager.removeUpdates(listenerRef[0]);
            }
            if (!call.isSaved()) {
                call.reject("Location request timed out");
            }
        };
        listenerRef[0] = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                handler.removeCallbacks(timeout);
                manager.removeUpdates(this);
                call.resolve(toJSObject(location));
            }

            @Override
            public void onProviderDisabled(String disabledProvider) {
                if (provider.equals(disabledProvider)) {
                    handler.removeCallbacks(timeout);
                    manager.removeUpdates(this);
                    call.reject("Location provider is disabled");
                }
            }

            @Override
            public void onProviderEnabled(String enabledProvider) {}

            @Override
            public void onStatusChanged(String changedProvider, int status, Bundle extras) {}
        };

        try {
            manager.requestLocationUpdates(provider, 0L, 0f, listenerRef[0], Looper.getMainLooper());
            handler.postDelayed(timeout, call.getInt("timeout", 15000));
        } catch (SecurityException | IllegalArgumentException exception) {
            call.reject("Unable to start location updates", exception);
        }
    }

    @SuppressWarnings("MissingPermission")
    private void startWatch(PluginCall call) {
        String id = call.getCallbackId();
        stopWatch(id);

        LocationManager manager = getLocationManager();
        String provider = chooseProvider(manager, call.getBoolean("enableHighAccuracy", false));
        if (provider == null) {
            call.reject("Location services are not enabled");
            return;
        }

        LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                call.resolve(toJSObject(location));
            }

            @Override
            public void onProviderDisabled(String disabledProvider) {}

            @Override
            public void onProviderEnabled(String enabledProvider) {}

            @Override
            public void onStatusChanged(String changedProvider, int status, Bundle extras) {}
        };

        try {
            long interval = Math.max(1000L, call.getInt("minimumUpdateInterval", 60000));
            manager.requestLocationUpdates(provider, interval, 0f, listener, Looper.getMainLooper());
            watchingCalls.put(id, call);
            watchListeners.put(id, listener);
        } catch (SecurityException | IllegalArgumentException exception) {
            call.reject("Unable to start location updates", exception);
        }
    }

    private void stopWatch(String id) {
        watchingCalls.remove(id);
        LocationListener listener = watchListeners.remove(id);
        if (listener != null) {
            getLocationManager().removeUpdates(listener);
        }
    }

    @SuppressWarnings("MissingPermission")
    private Location getLastLocation(int maximumAgeMillis) {
        if (maximumAgeMillis <= 0) {
            return null;
        }
        LocationManager manager = getLocationManager();
        Location best = null;
        for (String provider : manager.getProviders(true)) {
            try {
                Location candidate = manager.getLastKnownLocation(provider);
                if (candidate == null) {
                    continue;
                }
                long ageNanos = SystemClock.elapsedRealtimeNanos() - candidate.getElapsedRealtimeNanos();
                if (
                    ageNanos <= maximumAgeMillis * 1_000_000L
                        && (best == null || candidate.getElapsedRealtimeNanos() > best.getElapsedRealtimeNanos())
                ) {
                    best = candidate;
                }
            } catch (SecurityException | IllegalArgumentException ignored) {}
        }
        return best;
    }

    private String chooseProvider(LocationManager manager, boolean highAccuracy) {
        boolean hasFinePermission = getPermissionState("location") == PermissionState.GRANTED;
        String[] providers;
        if (highAccuracy && hasFinePermission) {
            providers = new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER };
        } else if (hasFinePermission) {
            providers = new String[] { LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER };
        } else {
            providers = new String[] { LocationManager.NETWORK_PROVIDER };
        }
        for (String provider : providers) {
            try {
                if (manager.isProviderEnabled(provider)) {
                    return provider;
                }
            } catch (IllegalArgumentException ignored) {}
        }
        return null;
    }

    private LocationManager getLocationManager() {
        return (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
    }

    private JSObject toJSObject(Location location) {
        JSObject coords = new JSObject();
        coords.put("latitude", location.getLatitude());
        coords.put("longitude", location.getLongitude());
        coords.put("accuracy", location.getAccuracy());
        coords.put("altitude", location.getAltitude());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            coords.put("altitudeAccuracy", location.getVerticalAccuracyMeters());
        }
        coords.put("speed", location.getSpeed());
        coords.put("heading", location.getBearing());

        JSObject result = new JSObject();
        result.put("coords", coords);
        result.put("timestamp", location.getTime());
        return result;
    }
}
