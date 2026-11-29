import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Build-time values that differ per environment come from env vars (CI secrets / .env),
 * everything else lives in app.json.
 *  - APPLE_TEAM_ID: signing team for the iOS target
 *  - IOS_BUILD_NUMBER: CFBundleVersion, must increase for every TestFlight upload
 *  - IOS_EXPORT_COMPLIANCE_CODE: optional, skips the per-build encryption question once Apple issues a code
 *  - EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: enables Google Sign-In (its reversed form is the URL scheme)
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const googleClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
  const googleScheme = googleClientId ? `com.googleusercontent.apps.${googleClientId.replace('.apps.googleusercontent.com', '')}` : undefined;
  const complianceCode = process.env.IOS_EXPORT_COMPLIANCE_CODE;

  return {
    ...config,
    name: config.name ?? 'Notes',
    slug: config.slug ?? 'notes',
    ios: {
      ...config.ios,
      appleTeamId: process.env.APPLE_TEAM_ID || config.ios?.appleTeamId,
      buildNumber: process.env.IOS_BUILD_NUMBER || config.ios?.buildNumber || '1',
      infoPlist: { ...config.ios?.infoPlist, ...(complianceCode ? { ITSEncryptionExportComplianceCode: complianceCode } : {}) },
    },
    plugins: (config.plugins ?? []).map((p) =>
      googleScheme && Array.isArray(p) && p[0] === '@react-native-google-signin/google-signin' ? [p[0], { iosUrlScheme: googleScheme }] : p,
    ),
  };
};
