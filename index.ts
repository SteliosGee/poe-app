import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';

// Keep the native splash (same background + centered seal as the JS launch
// overlay) visible until React has rendered its first frame, so the handoff
// from the native splash to the loading screen is seamless.
SplashScreen.preventAutoHideAsync().catch(() => {});

// TaskManager.defineTask must run at module scope of the entry file so the
// task is defined even when expo-task-manager loads the bundle headlessly in
// the background.
import './src/backgroundTask';
import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
