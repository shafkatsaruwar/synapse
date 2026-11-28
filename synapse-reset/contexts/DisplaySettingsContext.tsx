import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { PixelRatio } from "react-native";
import { settingsStorage, type UserSettings } from "@/lib/storage";
import { MAX_FONT_SIZE_MULTIPLIER } from "@/lib/accessibility";

export type TextSizeSetting = "normal" | "large" | "extra_large";

interface DisplaySettingsContextValue {
  textSize: TextSizeSetting;
  textScale: number;
  /** System Dynamic Type scale (capped). */
  systemFontScale: number;
  size: (base: number) => number;
  setTextSize: (size: TextSizeSetting) => Promise<void>;
}

const TEXT_SCALE_MAP: Record<TextSizeSetting, number> = {
  normal: 1,
  large: 1.15,
  extra_large: 1.3,
};

function readSystemFontScale() {
  try {
    return Math.min(Math.max(PixelRatio.getFontScale(), 1), MAX_FONT_SIZE_MULTIPLIER);
  } catch {
    return 1;
  }
}

const DisplaySettingsContext = createContext<DisplaySettingsContextValue | null>(null);

export function DisplaySettingsProvider({ children }: { children: React.ReactNode }) {
  const [textSize, setTextSizeState] = useState<TextSizeSetting>("normal");
  const [systemFontScale, setSystemFontScale] = useState(readSystemFontScale);

  useEffect(() => {
    settingsStorage.get().then((settings) => {
      setTextSizeState(settings.textSize ?? "normal");
    }).catch(() => {});
  }, []);

  useEffect(() => {
    // Re-read when returning to foreground-ish; PixelRatio itself is static per session.
    setSystemFontScale(readSystemFontScale());
  }, [textSize]);

  const saveSettingsPatch = useCallback(async (updates: Partial<UserSettings>) => {
    const current = await settingsStorage.get();
    await settingsStorage.save({ ...current, ...updates });
  }, []);

  const setTextSize = useCallback(async (size: TextSizeSetting) => {
    setTextSizeState(size);
    await saveSettingsPatch({ textSize: size });
  }, [saveSettingsPatch]);

  const value = useMemo(() => {
    // Combine in-app preference with system Dynamic Type (blended so layouts stay usable).
    const preference = TEXT_SCALE_MAP[textSize];
    const blended =
      systemFontScale <= 1 ? preference : preference * (1 + (systemFontScale - 1) * 0.65);
    const textScale = Math.min(blended, MAX_FONT_SIZE_MULTIPLIER);
    return {
      textSize,
      textScale,
      systemFontScale,
      size: (base: number) => Math.round(base * textScale * 100) / 100,
      setTextSize,
    };
  }, [setTextSize, systemFontScale, textSize]);

  return (
    <DisplaySettingsContext.Provider value={value}>
      {children}
    </DisplaySettingsContext.Provider>
  );
}

export function useDisplaySettings() {
  const context = useContext(DisplaySettingsContext);
  if (!context) {
    return {
      textSize: "normal" as TextSizeSetting,
      textScale: 1,
      systemFontScale: 1,
      size: (base: number) => base,
      setTextSize: async () => {},
    };
  }
  return context;
}
