import { isAmplifyBackend } from "@/lib/cloud-backend";
import type { CloudSession } from "@/lib/cloud-session";

type AmplifyCloud = typeof import("@/lib/amplify-cloud");

/**
 * Load Amplify only when the cutover flag is on.
 * A static import would pull aws-amplify into every OTA bundle, and that
 * package requires @aws-amplify/react-native, which current store builds do not have.
 */
export async function loadAmplifyCloud(): Promise<AmplifyCloud | null> {
  if (!isAmplifyBackend()) return null;
  return import("@/lib/amplify-cloud");
}

export async function amplifySessionOrNull(): Promise<CloudSession | null> {
  const cloud = await loadAmplifyCloud();
  if (!cloud) return null;
  return cloud.amplifyGetSession();
}
