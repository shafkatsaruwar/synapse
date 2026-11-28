import { useState, useEffect } from "react";
import { AccessibilityInfo, PixelRatio, type AccessibilityRole } from "react-native";

/** Apple HIG minimum; Project Simplicity uses 48 for primary actions. */
export const MIN_TOUCH_TARGET = 44;
export const PREFERRED_TOUCH_TARGET = 48;

/** Cap runaway Dynamic Type so layouts stay usable without clipping essential controls. */
export const MAX_FONT_SIZE_MULTIPLIER = 1.6;
export const MAX_FONT_SIZE_MULTIPLIER_COMPACT = 1.35;

export function shouldReduceMotion(): Promise<boolean> {
  return AccessibilityInfo.isReduceMotionEnabled();
}

export function useAccessibility() {
  const [reduceMotion, setReduceMotion] = useState(false);
  const [screenReaderEnabled, setScreenReaderEnabled] = useState(false);

  useEffect(() => {
    shouldReduceMotion().then(setReduceMotion);
    AccessibilityInfo.isScreenReaderEnabled().then(setScreenReaderEnabled);
    const motionSub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    const readerSub = AccessibilityInfo.addEventListener("screenReaderChanged", setScreenReaderEnabled);
    return () => {
      motionSub?.remove();
      readerSub?.remove();
    };
  }, []);

  return { reduceMotion, screenReaderEnabled };
}

/** Current system font scale (1 = default). */
export function getSystemFontScale(): number {
  try {
    return PixelRatio.getFontScale();
  } catch {
    return 1;
  }
}

export type A11yButtonProps = {
  accessibilityRole: AccessibilityRole;
  accessibilityLabel: string;
  accessibilityHint?: string;
  hitSlop?: { top: number; bottom: number; left: number; right: number };
  maxFontSizeMultiplier?: number;
};

/** Shared props for essential buttons — never icon-only without a label. */
export function a11yButton(
  label: string,
  options?: { hint?: string; compact?: boolean },
): A11yButtonProps {
  return {
    accessibilityRole: "button",
    accessibilityLabel: label,
    ...(options?.hint ? { accessibilityHint: options.hint } : {}),
    hitSlop: { top: 8, bottom: 8, left: 8, right: 8 },
    maxFontSizeMultiplier: options?.compact ? MAX_FONT_SIZE_MULTIPLIER_COMPACT : MAX_FONT_SIZE_MULTIPLIER,
  };
}

export function ensureMinTouchSize(size: number): number {
  return Math.max(size, MIN_TOUCH_TARGET);
}
