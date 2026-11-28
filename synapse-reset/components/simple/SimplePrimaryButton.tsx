import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, ViewStyle } from "react-native";
import { useTheme } from "@/contexts/ThemeContext";
import { PREFERRED_TOUCH_TARGET, a11yButton, MAX_FONT_SIZE_MULTIPLIER } from "@/lib/accessibility";

type Props = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: "primary" | "secondary" | "danger";
  style?: ViewStyle;
  accessibilityHint?: string;
};

/** Large, labeled primary action for Simple View and shared flows. */
export default function SimplePrimaryButton({
  label,
  onPress,
  disabled,
  loading,
  variant = "primary",
  style,
  accessibilityHint,
}: Props) {
  const { colors: C } = useTheme();
  const bg =
    variant === "primary" ? C.tint : variant === "danger" ? C.red : C.surfaceElevated;
  const textColor = variant === "secondary" ? C.text : "#FFFFFF";
  const borderColor = variant === "secondary" ? C.border : bg;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.btn,
        {
          backgroundColor: bg,
          borderColor,
          opacity: disabled || loading ? 0.55 : pressed ? 0.88 : 1,
        },
        style,
      ]}
      {...a11yButton(label, { hint: accessibilityHint })}
    >
      {loading ? (
        <ActivityIndicator color={textColor} />
      ) : (
        <Text style={[styles.label, { color: textColor }]} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    minHeight: PREFERRED_TOUCH_TARGET,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontSize: 17,
    fontWeight: "800",
    letterSpacing: -0.2,
  },
});
