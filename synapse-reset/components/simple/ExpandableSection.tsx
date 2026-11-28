import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/contexts/ThemeContext";
import { PREFERRED_TOUCH_TARGET, a11yButton, MAX_FONT_SIZE_MULTIPLIER } from "@/lib/accessibility";

type Props = {
  title: string;
  summary?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
};

/** Collapses secondary information so the first viewport stays focused. */
export default function ExpandableSection({ title, summary, children, defaultOpen = false }: Props) {
  const { colors: C } = useTheme();
  const [open, setOpen] = useState(defaultOpen);

  return (
    <View style={[styles.wrap, { borderColor: C.border, backgroundColor: C.surfaceElevated }]}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        style={styles.header}
        {...a11yButton(open ? `Hide ${title}` : `Show ${title}`)}
        accessibilityState={{ expanded: open }}
      >
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: C.text }]} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
            {title}
          </Text>
          {!open && summary ? (
            <Text
              style={[styles.summary, { color: C.textSecondary }]}
              numberOfLines={2}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
            >
              {summary}
            </Text>
          ) : null}
        </View>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={22} color={C.textSecondary} />
      </Pressable>
      {open ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
    marginBottom: 12,
  },
  header: {
    minHeight: PREFERRED_TOUCH_TARGET,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  title: { fontSize: 16, fontWeight: "800" },
  summary: { fontSize: 13, fontWeight: "600", marginTop: 4, lineHeight: 18 },
  body: { paddingHorizontal: 16, paddingBottom: 14, gap: 8 },
});
