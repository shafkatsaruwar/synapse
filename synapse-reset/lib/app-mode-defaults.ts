import type { AppMode, UserSettings } from "@/lib/storage";

/**
 * Resolve which view a settings record should use.
 *
 * - Explicit `appMode` always wins.
 * - Brand-new installs (no onboardingCompleted) default to Simple View.
 * - Existing users who finished onboarding before appMode existed keep Full/Standard.
 */
export function resolveAppMode(settings: Partial<UserSettings> | null | undefined): AppMode {
  if (settings?.appMode === "simple" || settings?.appMode === "full") {
    return settings.appMode;
  }
  if (settings?.onboardingCompleted) return "full";
  return "simple";
}

/** Defaults applied when AsyncStorage has no settings row yet. */
export const NEW_INSTALL_SETTINGS_DEFAULTS: Pick<UserSettings, "appMode" | "name" | "conditions"> = {
  name: "",
  conditions: [],
  appMode: "simple",
};
