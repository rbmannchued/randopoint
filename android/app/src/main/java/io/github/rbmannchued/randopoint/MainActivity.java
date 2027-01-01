package io.github.rbmannchued.randopoint;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(GeolocationPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
