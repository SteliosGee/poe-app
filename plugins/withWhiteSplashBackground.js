const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

/**
 * Makes the launch/splash background white even when the phone is in dark
 * mode. The androidx splash theme inherits the dark DeviceDefault
 * windowBackground at night, which OEM launchers (MIUI) paint during launch
 * even though windowSplashScreenBackground is white. We point MainActivity at
 * our own splash theme (defined in a separate resource file so the
 * expo-splash-screen plugin does not overwrite it) that extends
 * Theme.App.SplashScreen with an explicit white windowBackground, light
 * status bar icons, and a post-splash app theme with a white window
 * background for the React view.
 */
const SPLASH_THEME = 'Theme.PoeSplash';
const APP_THEME = 'Theme.PoeApp';

const THEME_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <style name="${SPLASH_THEME}" parent="Theme.App.SplashScreen">
    <item name="android:windowBackground">@color/splashscreen_background</item>
    <item name="android:windowLightStatusBar">true</item>
    <item name="postSplashScreenTheme">@style/${APP_THEME}</item>
  </style>
  <style name="${APP_THEME}" parent="AppTheme">
    <item name="android:windowBackground">@color/splashscreen_background</item>
    <item name="android:windowLightStatusBar">true</item>
  </style>
</resources>
`;

function withWhiteSplashBackground(config) {
  config = withAndroidManifest(config, cfg => {
    const manifest = cfg.modResults.manifest;
    const application = manifest.application?.[0];
    const activities = application?.activity ?? [];
    for (const activity of activities) {
      const name = String(activity.$['android:name'] ?? '');
      if (name.endsWith('MainActivity')) {
        activity.$['android:theme'] = `@style/${SPLASH_THEME}`;
      }
    }
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async cfg => {
      const resDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'values'
      );
      await fs.promises.mkdir(resDir, { recursive: true });
      await fs.promises.writeFile(
        path.join(resDir, 'poe_splash_theme.xml'),
        THEME_XML,
        'utf8'
      );
      return cfg;
    },
  ]);

  return config;
}

module.exports = withWhiteSplashBackground;
