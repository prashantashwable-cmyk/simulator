import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'in.aiec.motionphysics',
  appName: 'AIEC Motion Physics',
  webDir: 'dist',
  backgroundColor: '#05030a',
  android: {
    // WebGL + WASM (Rapier) run inside the system WebView; keep hardware acceleration on
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
