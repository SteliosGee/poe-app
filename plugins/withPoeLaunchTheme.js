const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  AndroidConfig,
} = require('expo/config-plugins');

/**
 * Launch theme that draws a plain white window with the transparent POE seal
 * centered (no Android 12 SplashScreen attributes). MIUI/HyperOS force-darks
 * the system splash background in dark mode, so the splash is instead rendered
 * as an ordinary window background drawable: full-screen white + centered seal,
 * identical to the JS launch overlay that replaces it.
 */
const THEME_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools">
  <style name="Theme.PoeLaunch" parent="Theme.AppCompat.Light.NoActionBar">
    <item name="android:windowBackground">@drawable/poe_launch_background</item>
    <item name="android:windowDisablePreview">true</item>
    <item name="android:forceDarkAllowed" tools:targetApi="29">false</item>
    <item name="android:windowLightStatusBar" tools:targetApi="23">true</item>
    <item name="android:statusBarColor">#ffffff</item>
    <item name="android:windowLightNavigationBar" tools:targetApi="27">true</item>
    <item name="android:navigationBarColor">#ffffff</item>
    <item name="android:enforceNavigationBarContrast" tools:targetApi="29">false</item>
  </style>
</resources>
`;

const BACKGROUND_XML = `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
  <item>
    <shape android:shape="rectangle">
      <solid android:color="#ffffff" />
    </shape>
  </item>
  <item android:width="200dp" android:height="200dp" android:gravity="center">
    <bitmap android:src="@drawable/poe_launch_seal" android:gravity="fill" />
  </item>
</layer-list>
`;

function withPoeLaunchTheme(config) {
  config = withAndroidManifest(config, cfg => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    const activities = app.activity || [];
    for (const activity of activities) {
      const name = activity.$['android:name'] || '';
      if (name.endsWith('MainActivity')) {
        activity.$['android:theme'] = '@style/Theme.PoeLaunch';
      }
    }
    return cfg;
  });

  return withDangerousMod(config, [
    'android',
    async cfg => {
      const resDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res'
      );
      const valuesDir = path.join(resDir, 'values');
      const drawableDir = path.join(resDir, 'drawable');
      const nodpiDir = path.join(resDir, 'drawable-nodpi');
      await fs.promises.mkdir(valuesDir, { recursive: true });
      await fs.promises.mkdir(drawableDir, { recursive: true });
      await fs.promises.mkdir(nodpiDir, { recursive: true });
      await fs.promises.writeFile(
        path.join(valuesDir, 'poe_launch_theme.xml'),
        THEME_XML,
        'utf8'
      );
      await fs.promises.writeFile(
        path.join(drawableDir, 'poe_launch_background.xml'),
        BACKGROUND_XML,
        'utf8'
      );
      // Transparent 1024px seal (90% of canvas), drawn at 200dp by the layer.
      const seal = path.join(cfg.modRequest.projectRoot, 'assets', 'splash-icon.png');
      await fs.promises.copyFile(
        seal,
        path.join(nodpiDir, 'poe_launch_seal.png')
      );
      return cfg;
    },
  ]);
}

module.exports = withPoeLaunchTheme;
