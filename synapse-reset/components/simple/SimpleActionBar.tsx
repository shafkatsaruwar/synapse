import React from "react";
import { StyleSheet, View } from "react-native";
import SimplePrimaryButton from "@/components/simple/SimplePrimaryButton";
import { PLAIN } from "@/constants/plain-language";

type Props = {
  onBack?: () => void;
  onCancel?: () => void;
  onContinue?: () => void;
  onSave?: () => void;
  continueLabel?: string;
  saveLabel?: string;
  continueDisabled?: boolean;
  saveDisabled?: boolean;
  saving?: boolean;
};

/** Consistent Back / Cancel / Continue / Save row for guided flows. */
export default function SimpleActionBar({
  onBack,
  onCancel,
  onContinue,
  onSave,
  continueLabel = PLAIN.actions.continue,
  saveLabel = PLAIN.actions.save,
  continueDisabled,
  saveDisabled,
  saving,
}: Props) {
  return (
    <View style={styles.row}>
      {onBack ? (
        <SimplePrimaryButton label={PLAIN.actions.back} onPress={onBack} variant="secondary" style={styles.flex} />
      ) : null}
      {onCancel ? (
        <SimplePrimaryButton label={PLAIN.actions.cancel} onPress={onCancel} variant="secondary" style={styles.flex} />
      ) : null}
      {onContinue ? (
        <SimplePrimaryButton
          label={continueLabel}
          onPress={onContinue}
          disabled={continueDisabled}
          style={styles.flexGrow}
        />
      ) : null}
      {onSave ? (
        <SimplePrimaryButton
          label={saveLabel}
          onPress={onSave}
          disabled={saveDisabled}
          loading={saving}
          style={styles.flexGrow}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 10, marginTop: 8 },
  flex: { flex: 1 },
  flexGrow: { flex: 1.4 },
});
