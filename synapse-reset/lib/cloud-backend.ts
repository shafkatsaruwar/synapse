/**
 * Cloud backend selection.
 * `amplify` is the migration target. `supabase` stays the default until
 * Amplify is deployed and EXPO_PUBLIC_CLOUD_BACKEND=amplify is set, so an
 * OTA cannot strand existing installs.
 */
export type CloudBackend = "supabase" | "amplify";

export function getCloudBackend(): CloudBackend {
  const raw = (process.env.EXPO_PUBLIC_CLOUD_BACKEND || "").trim().toLowerCase();
  return raw === "amplify" ? "amplify" : "supabase";
}

export function isAmplifyBackend(): boolean {
  return getCloudBackend() === "amplify";
}
