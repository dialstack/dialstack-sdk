const { withAndroidManifest } = require('expo/config-plugins');

// The SDK's deviceEmergencyDialer asks Android whether anything opens `tel:`
// links before it hands emergency calls to the phone's dialer. On Android 11
// and later that question only gets a true answer for intents the app declares
// in <queries>. Without this, the softphone falls back to asking for an
// emergency address, as it does on a device that cannot dial.
module.exports = function withTelQuery(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.queries ??= [{}];
    const queries = manifest.queries[0];
    queries.intent ??= [];
    const declared = queries.intent.some((intent) =>
      (intent.data ?? []).some((d) => d.$?.['android:scheme'] === 'tel')
    );
    if (!declared) {
      queries.intent.push({
        action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
        data: [{ $: { 'android:scheme': 'tel' } }],
      });
    }
    return cfg;
  });
};
