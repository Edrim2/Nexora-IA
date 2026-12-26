// NEXORA AI — MainActivity
// Registra o plugin nativo LocalAI antes de `super.onCreate`.
package br.com.edrim2.nexoraai;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LocalAIPlugin.class);
        registerPlugin(UpdatePlugin.class);
        registerPlugin(MediaPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
