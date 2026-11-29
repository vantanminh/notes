import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Build-time values that differ per environment come from env vars (CI variables / .env),
 * everything else lives in app.json.
 *  - APPLE_TEAM_ID: signing team for the iOS target
 *  - IOS_BUILD_NUMBER: CFBundleVersion, must increase for every TestFlight upload
 *  - EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: enables Google Sign-In (its reversed form is the URL scheme)
 *  - IOS_EXPORT_COMPLIANCE_CODE: only when App Store Connect required and approved encryption documentation
 *    (e.g. distribution in France). Without it the app declares exempt encryption: it only uses standard
 *    algorithms in a mass-market app, which App Store Connect's questionnaire resolves to "no documents needed".
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const googleClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
  const complianceCode = process.env.IOS_EXPORT_COMPLIANCE_CODE;
  const plugins = [...(config.plugins ?? [])];
  // Only add the Google plugin with a real client ID: a placeholder URL scheme is rejected by App Store Connect.
  if (googleClientId) {
    plugins.push(['@react-native-google-signin/google-signin', { iosUrlScheme: `com.googleusercontent.apps.${googleClientId.replace('.apps.googleusercontent.com', '')}` }]);
  }

  return {
    ...config,
    name: config.name ?? 'Notes',
    slug: config.slug ?? 'notes',
    ios: {
      ...config.ios,
      appleTeamId: process.env.APPLE_TEAM_ID || config.ios?.appleTeamId,
      buildNumber: process.env.IOS_BUILD_NUMBER || config.ios?.buildNumber || '1',
      config: { ...config.ios?.config, usesNonExemptEncryption: !!complianceCode },
      infoPlist: { ...config.ios?.infoPlist, ...(complianceCode ? { ITSEncryptionExportComplianceCode: complianceCode } : {}) },
    },
    plugins,
  };
};
