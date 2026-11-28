import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  Pressable,
  Platform,
  useWindowDimensions,
  Alert,
  Share,
  Modal,
} from "react-native";
import TextInput from "@/components/DoneTextInput";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import ViewShot from "react-native-view-shot";
import * as MediaLibrary from "expo-media-library";
import * as Haptics from "expo-haptics";
import { useTheme, type Theme } from "@/contexts/ThemeContext";
import {
  getEmergencyCard,
  saveEmergencyCard,
  type EmergencyCardData,
} from "@/lib/emergency-card-storage";
import { usePlusOptional } from "@/contexts/PlusContext";
import PlusBadge from "@/components/plus/PlusBadge";
import {
  allergyStorage,
  doctorsStorage,
  healthProfileStorage,
  medicationStorage,
  primaryDoctorStorage,
  type AllergyInfo,
  type Doctor,
  type HealthProfileInfo,
  type Medication,
  type RecordOwner,
} from "@/lib/storage-self";
import { getMedList, type MedListItem } from "@/lib/med-list-storage";
import ExpandableSection from "@/components/simple/ExpandableSection";
import { PLAIN } from "@/constants/plain-language";

const CARD_BG = "#FFFFFF";
const CARD_TEXT = "#111111";
const CARD_LABEL = "#555555";

interface EmergencyCardScreenProps {
  onBack: () => void;
  onNavigate?: (screen: string) => void;
}

function hasCardBasics(data: EmergencyCardData): boolean {
  return Boolean(
    data.fullName.trim() ||
      data.age.trim() ||
      data.emergencyContactName.trim() ||
      data.emergencyContactPhone.trim() ||
      data.optionalNotes.trim()
  );
}

export default function EmergencyCardScreen({ onNavigate }: EmergencyCardScreenProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { colors: C } = useTheme();
  const styles = useMemo(() => makeStyles(C), [C]);
  const cardRef = useRef<ViewShot>(null);
  const plus = usePlusOptional();
  /** Essential card view/edit stays free. Export / save / share helpers need Plus when monetization is on. */
  const advancedUnlocked = !plus?.monetizationEnabled || Boolean(plus?.hasPlus);

  const [data, setData] = useState<EmergencyCardData>({
    fullName: "",
    age: "",
    allergies: "",
    currentMedications: "",
    epipenAvailable: false,
    emergencyContactName: "",
    emergencyContactPhone: "",
    primaryDoctorName: "",
    doctorPhone: "",
    optionalNotes: "",
  });
  const [allergyInfo, setAllergyInfo] = useState<AllergyInfo | null>(null);
  const [medListItems, setMedListItems] = useState<MedListItem[]>([]);
  const [currentMedications, setCurrentMedications] = useState<Medication[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [profile, setProfile] = useState<HealthProfileInfo>({});
  const [primaryDoctorId, setPrimaryDoctorId] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [isEditing, setIsEditing] = useState(true);

  const load = useCallback(async () => {
    const [stored, allergy, medList, medicationList, doctorList, profileInfo, doctorId] = await Promise.all([
      getEmergencyCard(),
      allergyStorage.get(),
      getMedList("self"),
      medicationStorage.getAll(),
      doctorsStorage.getAll(),
      healthProfileStorage.get(),
      primaryDoctorStorage.getDocId(),
    ]);
    setData(stored);
    setAllergyInfo(allergy);
    setMedListItems(medList);
    setCurrentMedications(medicationList);
    setDoctors(doctorList);
    setProfile(profileInfo);
    setPrimaryDoctorId(doctorId);
    setIsEditing(!hasCardBasics(stored));
    setLoaded(true);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const noAllergyInfoYet = !allergyInfo?.allergyName?.trim() && !allergyInfo?.hasEpiPen;
  const allergiesDisplay = allergyInfo?.hasAllergies && allergyInfo?.allergyName?.trim()
    ? allergyInfo.allergyName.trim()
    : "No allergies found yet";
  const medicationPairs: [string, string][] = [...medListItems.map((item) => item.name), ...currentMedications.filter((med) => med.active).map((med) => med.name)]
    .map((name) => [name.trim().toLowerCase(), name.trim()] as [string, string])
    .filter(([, name]) => Boolean(name));
  const medicationNames = Array.from(new Map(medicationPairs).values());
  const currentMedicationsDisplay = medicationNames.length > 0
    ? medicationNames.join(", ")
    : "No medications found yet";
  const activeDoctorOwner: RecordOwner = profile.userRole === "caregiver" && profile.caredForName?.trim() ? "care_recipient" : "self";
  const ownerDoctors = doctors.filter((doctor) => (doctor.entryOwner ?? "self") === activeDoctorOwner);
  const primaryDoctor = ownerDoctors.find((doc) => doc.isPrimary) ?? doctors.find((doc) => doc.id === primaryDoctorId) ?? ownerDoctors[0] ?? null;
  const primaryDoctorDisplay = primaryDoctor?.name ?? "—";
  const primaryDoctorPhoneDisplay = primaryDoctor?.phone?.trim() || "—";
  const primaryDoctorHospitalDisplay = primaryDoctor?.hospital?.trim() || "—";
  const primaryDoctorAddressDisplay = primaryDoctor?.address?.trim() || "—";
  const epipenDisplay = noAllergyInfoYet ? "No allergies found yet" : allergyInfo?.hasEpiPen ? "Yes" : "No";
  const noTreatmentDisplay = allergyInfo?.noTreatmentConsequence?.trim() || null;
  const hasAllergyInfoFromProfile = Boolean(allergyInfo?.allergyName?.trim());

  const update = useCallback((patch: Partial<EmergencyCardData>) => {
    setData((prev) => ({ ...prev, ...patch }));
    setSaved(false);
  }, []);

  const handleSave = useCallback(async () => {
    const syncedData = {
      ...data,
      currentMedications: medicationNames.join(", "),
      primaryDoctorName: primaryDoctor?.name ?? "",
      doctorPhone: primaryDoctor?.phone ?? "",
    };
    setData(syncedData);
    await saveEmergencyCard(syncedData);
    setSaved(true);
    setIsEditing(false);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [data, medicationNames, primaryDoctor]);

  const captureCard = useCallback(async (): Promise<string | null> => {
    try {
      const ref = cardRef.current as { capture?: () => Promise<string> } | null;
      const uri = ref?.capture ? await ref.capture() : null;
      return uri ?? null;
    } catch {
      return null;
    }
  }, []);

  const handleExport = useCallback(async () => {
    setExporting(true);
    const uri = await captureCard();
    setExporting(false);
    if (!uri) {
      Alert.alert("Export failed", "Could not capture the card. Try again.");
      return;
    }
    try {
      const fileUri = uri.startsWith("file://") ? uri : `file://${uri}`;
      await Share.share({
        url: fileUri,
        message: "My Synapse Emergency Card",
        title: "Emergency Card",
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      // User cancelled
    }
  }, [captureCard]);

  const handleSaveToPhone = useCallback(async () => {
    if (Platform.OS === "web") {
      Alert.alert("Not available", "Saving to your photo library is not supported on web.");
      return;
    }
    const { status } = await MediaLibrary.requestPermissionsAsync();
    if (status !== "granted") {
      Alert.alert("Permission needed", "Allow photo library access so Synapse can save your emergency card to your library.");
      return;
    }
    setSaving(true);
    const uri = await captureCard();
    setSaving(false);
    if (!uri) {
      Alert.alert("Save failed", "Could not capture the card. Try again.");
      return;
    }
    try {
      const fileUri = uri.startsWith("file://") ? uri : `file://${uri}`;
      await MediaLibrary.saveToLibraryAsync(fileUri);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert("Saved", "Emergency card saved to your photo library.");
    } catch {
      Alert.alert("Save failed", "Could not save to your photo library.");
    }
  }, [captureCard]);

  const cardWidth = Math.min(width - 48, 340);
  const previewCard = (
    <ViewShot
      ref={cardRef}
      options={{ format: "png", quality: 1, result: "tmpfile" }}
      style={[styles.cardPreviewWrap, { width: cardWidth }]}
    >
      <View style={[styles.emergencyCard, { width: cardWidth - 32 }]}>
        <View style={styles.cardHeader}>
          <Ionicons name="medkit" size={24} color="#fff" />
          <Text style={styles.cardHeaderTitle}>MEDICAL EMERGENCY CARD</Text>
        </View>
        <View style={styles.cardBody}>
          <Row label="Name" value={data.fullName || "—"} />
          <Row label="Age" value={data.age || "—"} />
          <Row label="Allergies" value={allergiesDisplay} />
          <Row label="Current Medications" value={currentMedicationsDisplay} />
          <Row label="EpiPen" value={epipenDisplay} />
          {noTreatmentDisplay ? (
            <Row label="If untreated" value={noTreatmentDisplay} />
          ) : null}
          <Row label="Emergency Contact" value={data.emergencyContactName || "—"} />
          <Row label="Contact Phone" value={data.emergencyContactPhone || "—"} />
          <Row label="Primary Doctor" value={primaryDoctorDisplay} />
          <Row label="Doctor Phone" value={primaryDoctorPhoneDisplay} />
          <Row label="Doctor Hospital" value={primaryDoctorHospitalDisplay} />
          <Row label="Doctor Address" value={primaryDoctorAddressDisplay} />
          {data.optionalNotes ? (
            <Row label="Notes" value={data.optionalNotes} />
          ) : null}
        </View>
      </View>
    </ViewShot>
  );

  const topPad = Platform.OS === "web" ? 40 : 8;
  const bottomPad = Platform.OS === "web" ? 34 : insets.bottom + 100;

  if (!loaded) {
    return <View style={styles.container} />;
  }

  const showCardView = !isEditing && hasCardBasics(data);

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.content, { paddingTop: topPad, paddingBottom: bottomPad }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={styles.title}>Emergency</Text>
          <Text style={styles.subtitle}>
            {showCardView
              ? "Your card is ready when you need it."
              : "Add your details so first responders have what they need."}
          </Text>
          <Text style={styles.safetyNote}>
            Essential emergency information stays available with or without Synapse Plus.
          </Text>
        </View>

        {showCardView ? (
          <>
            <View style={styles.cardWithEdit}>
              {previewCard}
              <Pressable
                style={({ pressed }) => [styles.pencilBtn, pressed && { opacity: 0.9, transform: [{ scale: 0.96 }] }]}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setIsEditing(true);
                }}
                accessibilityRole="button"
                accessibilityLabel="Edit emergency card"
              >
                <Ionicons name="pencil" size={20} color={C.tint} />
              </Pressable>
            </View>

            <Pressable
              style={styles.fullscreenBtn}
              onPress={() => setFullscreen(true)}
              accessibilityRole="button"
              accessibilityLabel="Show fullscreen emergency card"
            >
              <Ionicons name="expand-outline" size={20} color={C.tint} />
              <Text style={styles.fullscreenBtnText}>Show fullscreen emergency card</Text>
            </Pressable>

            <View style={styles.actions}>
              {advancedUnlocked ? (
                <>
                  <Pressable
                    style={[styles.exportBtn, exporting && styles.exportBtnDisabled]}
                    onPress={handleExport}
                    disabled={exporting}
                    accessibilityRole="button"
                    accessibilityLabel="Export Emergency Card"
                  >
                    <Ionicons name="share-outline" size={20} color="#fff" />
                    <Text style={styles.exportBtnText}>
                      {exporting ? "Preparing…" : "Export Emergency Card"}
                    </Text>
                  </Pressable>
                  {Platform.OS !== "web" && (
                    <Pressable
                      style={[styles.saveToPhoneBtn, saving && styles.exportBtnDisabled]}
                      onPress={handleSaveToPhone}
                      disabled={saving}
                      accessibilityRole="button"
                      accessibilityLabel="Save emergency card to phone"
                    >
                      <Ionicons name="images-outline" size={20} color={C.tint} />
                      <Text style={styles.saveToPhoneBtnText}>
                        {saving ? "Saving…" : "Save to Phone"}
                      </Text>
                    </Pressable>
                  )}
                </>
              ) : (
                <Pressable
                  style={styles.plusUpsell}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    plus?.openPaywall("emergency_advanced");
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Unlock export and save with Synapse Plus"
                >
                  <View style={styles.plusUpsellTop}>
                    <Text style={styles.plusUpsellTitle}>Export & save helpers</Text>
                    <PlusBadge compact />
                  </View>
                  <Text style={styles.plusUpsellBody}>
                    Your essential card stays free. Synapse Plus adds export and Save to Photos.
                  </Text>
                </Pressable>
              )}
            </View>
          </>
        ) : (
          <>
            <Text style={[styles.subtitle, { marginBottom: 12 }]}>
              Fill in one section at a time. Incomplete sections say “{PLAIN.emergency.missing}”.
            </Text>

            <ExpandableSection
              title={PLAIN.emergency.aboutYou}
              summary={data.fullName.trim() || data.age.trim() ? PLAIN.emergency.complete : PLAIN.emergency.missing}
              defaultOpen
            >
              <Field label="Full Name" value={data.fullName} onChange={(v) => update({ fullName: v })} placeholder="Full name" />
              <Field
                label="Age"
                value={data.age}
                onChange={(v) => update({ age: v.replace(/[^\d]/g, "").slice(0, 3) })}
                placeholder="e.g. 34"
                keyboardType="number-pad"
              />
            </ExpandableSection>

            <ExpandableSection
              title={PLAIN.emergency.medications}
              summary={
                medListItems.length > 0 || currentMedications.length > 0
                  ? PLAIN.emergency.complete
                  : PLAIN.emergency.missing
              }
            >
              <Text style={styles.medsPullNote}>
                Your meds are pulled from your Medications list
                {medListItems.length > 0
                  ? ` (${medListItems.length} on file).`
                  : ". Add them in Medications to show them on this card."}
              </Text>
            </ExpandableSection>

            <ExpandableSection
              title={PLAIN.emergency.allergies}
              summary={hasAllergyInfoFromProfile ? PLAIN.emergency.complete : PLAIN.emergency.missing}
            >
              {!hasAllergyInfoFromProfile && onNavigate ? (
                <Pressable
                  style={styles.allergyPrompt}
                  onPress={() => { Haptics.selectionAsync(); onNavigate("allergy"); }}
                  accessibilityRole="button"
                  accessibilityLabel="Add allergy information"
                >
                  <Ionicons name="information-circle-outline" size={18} color={C.tint} />
                  <Text style={styles.allergyPromptText}>Add allergy information so it appears on your Emergency Card.</Text>
                  <Ionicons name="chevron-forward" size={18} color={C.textTertiary} />
                </Pressable>
              ) : (
                <Text style={styles.syncHint}>Allergy details are ready from your profile.</Text>
              )}
            </ExpandableSection>

            <ExpandableSection
              title={PLAIN.emergency.contacts}
              summary={
                data.emergencyContactName.trim() || data.emergencyContactPhone.trim()
                  ? PLAIN.emergency.complete
                  : PLAIN.emergency.missing
              }
              defaultOpen
            >
              <Field label="Name" value={data.emergencyContactName} onChange={(v) => update({ emergencyContactName: v })} placeholder="Contact name" />
              <Field label="Phone" value={data.emergencyContactPhone} onChange={(v) => update({ emergencyContactPhone: v })} placeholder="Phone number" keyboardType="phone-pad" />
            </ExpandableSection>

            <ExpandableSection
              title={PLAIN.emergency.doctor}
              summary={primaryDoctor?.name ? PLAIN.emergency.complete : PLAIN.emergency.missing}
            >
              <Field
                label="Name"
                value={primaryDoctor?.name ?? ""}
                onChange={() => {}}
                placeholder="Add a doctor in Care Team"
                editable={false}
              />
              <Text style={styles.syncHint}>Pulled from your Doctors list. Mark a primary doctor there to fill this in.</Text>
              <Field
                label="Phone"
                value={primaryDoctor?.phone ?? ""}
                onChange={() => {}}
                placeholder="Add a phone number in Doctors"
                keyboardType="phone-pad"
                editable={false}
              />
              <Field
                label="Hospital"
                value={primaryDoctor?.hospital ?? ""}
                onChange={() => {}}
                placeholder="Add a hospital in Doctors"
                editable={false}
              />
              <Field
                label="Address"
                value={primaryDoctor?.address ?? ""}
                onChange={() => {}}
                placeholder="Add an address in Doctors"
                multiline
                editable={false}
              />
            </ExpandableSection>

            <ExpandableSection
              title={PLAIN.emergency.notes}
              summary={data.optionalNotes.trim() ? PLAIN.emergency.complete : PLAIN.emergency.missing}
            >
              <Field label="Optional notes" value={data.optionalNotes} onChange={(v) => update({ optionalNotes: v })} placeholder="Other important info" multiline />
            </ExpandableSection>

            <ExpandableSection title={PLAIN.emergency.preview} summary="See how your card will look">
              {previewCard}
            </ExpandableSection>

            <Pressable
              style={styles.saveBtn}
              onPress={handleSave}
              accessibilityRole="button"
              accessibilityLabel="Save emergency card"
            >
              <Text style={styles.saveBtnText}>{hasCardBasics(data) ? "Save & show card" : "Save details"}</Text>
            </Pressable>

            {hasCardBasics(data) ? (
              <Pressable
                style={styles.cancelEditBtn}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setIsEditing(false);
                  setSaved(true);
                  void load();
                }}
                accessibilityRole="button"
                accessibilityLabel="Cancel editing"
              >
                <Text style={styles.cancelEditText}>Cancel</Text>
              </Pressable>
            ) : null}
          </>
        )}
      </ScrollView>

      <Modal visible={fullscreen} transparent animationType="fade">
        <Pressable style={styles.fullscreenOverlay} onPress={() => setFullscreen(false)}>
          <View style={[styles.fullscreenCard, { width: Math.min(width - 48, 400) }]}>
            <View style={styles.cardHeader}>
              <Ionicons name="medkit" size={28} color="#fff" />
              <Text style={[styles.cardHeaderTitle, { fontSize: 16 }]}>MEDICAL EMERGENCY CARD</Text>
            </View>
            <View style={styles.cardBody}>
              <Row label="Name" value={data.fullName || "—"} large />
              <Row label="Age" value={data.age || "—"} large />
              <Row label="Allergies" value={allergiesDisplay} large />
              <Row label="Current Medications" value={currentMedicationsDisplay} large />
              <Row label="EpiPen" value={epipenDisplay} large />
              {noTreatmentDisplay ? <Row label="If untreated" value={noTreatmentDisplay} large /> : null}
              <Row label="Emergency Contact" value={data.emergencyContactName || "—"} large />
              <Row label="Contact Phone" value={data.emergencyContactPhone || "—"} large />
              <Row label="Primary Doctor" value={primaryDoctorDisplay} large />
              <Row label="Doctor Phone" value={primaryDoctorPhoneDisplay} large />
              <Row label="Doctor Hospital" value={primaryDoctorHospitalDisplay} large />
              <Row label="Doctor Address" value={primaryDoctorAddressDisplay} large />
              {data.optionalNotes ? <Row label="Notes" value={data.optionalNotes} large /> : null}
            </View>
            <Text style={styles.tapToClose}>Tap outside to close</Text>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

function Row({
  label,
  value,
  large,
}: { label: string; value: string; large?: boolean }) {
  return (
    <View style={large ? cardRowStyles.largeRow : cardRowStyles.row}>
      <Text style={large ? cardRowStyles.largeLabel : cardRowStyles.label}>{label}</Text>
      <Text style={large ? cardRowStyles.largeValue : cardRowStyles.value}>{value}</Text>
    </View>
  );
}

const cardRowStyles = StyleSheet.create({
  row: { marginBottom: 10 },
  largeRow: { marginBottom: 14 },
  label: { fontSize: 10, fontWeight: "600", color: CARD_LABEL, marginBottom: 2, textTransform: "uppercase" },
  largeLabel: { fontSize: 12, fontWeight: "600", color: CARD_LABEL, marginBottom: 4, textTransform: "uppercase" },
  value: { fontSize: 14, fontWeight: "500", color: CARD_TEXT },
  largeValue: { fontSize: 18, fontWeight: "600", color: CARD_TEXT },
});

function Field({
  label,
  value,
  onChange,
  placeholder,
  multiline,
  keyboardType,
  editable = true,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  keyboardType?: "phone-pad" | "number-pad" | "default";
  editable?: boolean;
}) {
  const { colors: C } = useTheme();
  const styles = useMemo(() => makeStyles(C), [C]);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={[styles.input, multiline && styles.inputMultiline]}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={C.textTertiary}
        multiline={multiline}
        numberOfLines={multiline ? 3 : 1}
        keyboardType={keyboardType}
        editable={editable}
      />
    </View>
  );
}

function makeStyles(C: Theme) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: "transparent" },
    content: { paddingHorizontal: 24 },
    header: { marginBottom: 20 },
    title: { fontWeight: "700", fontSize: 28, color: C.text, letterSpacing: -0.5 },
    subtitle: { fontWeight: "400", fontSize: 14, color: C.textSecondary, marginTop: 4, lineHeight: 20 },
    safetyNote: {
      fontWeight: "500",
      fontSize: 12,
      color: C.textTertiary,
      marginTop: 8,
      lineHeight: 17,
    },
    plusUpsell: {
      backgroundColor: C.surface,
      borderRadius: 14,
      padding: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: C.border,
      gap: 6,
    },
    plusUpsellTop: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
    plusUpsellTitle: { fontSize: 15, fontWeight: "700", color: C.text },
    plusUpsellBody: { fontSize: 13, lineHeight: 18, color: C.textSecondary },
    section: { marginBottom: 24 },
    sectionTitle: { fontWeight: "600", fontSize: 15, color: C.text, marginBottom: 12 },
    field: { marginBottom: 14 },
    label: { fontWeight: "500", fontSize: 12, color: C.textSecondary, marginBottom: 6 },
    syncHint: { fontSize: 12, color: C.textTertiary, marginTop: -8, marginBottom: 10 },
    medsPullNote: { fontSize: 15, color: C.textSecondary, lineHeight: 22 },
    input: {
      backgroundColor: C.surface,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 16,
      color: C.text,
      borderWidth: 1,
      borderColor: C.border,
    },
    inputMultiline: { minHeight: 80, textAlignVertical: "top" },
    allergyPrompt: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginTop: 12,
      paddingVertical: 12,
      paddingHorizontal: 14,
      backgroundColor: C.tintLight,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: C.border,
    },
    allergyPromptText: {
      flex: 1,
      fontSize: 13,
      color: C.textSecondary,
      lineHeight: 20,
    },
    saveBtn: {
      backgroundColor: C.tint,
      borderRadius: 12,
      paddingVertical: 14,
      alignItems: "center",
      marginBottom: 12,
    },
    saveBtnText: { fontWeight: "600", fontSize: 15, color: "#fff" },
    cancelEditBtn: {
      alignItems: "center",
      paddingVertical: 12,
      marginBottom: 24,
    },
    cancelEditText: {
      fontWeight: "600",
      fontSize: 15,
      color: C.textSecondary,
    },
    cardWithEdit: {
      position: "relative",
      alignSelf: "center",
      marginBottom: 4,
    },
    pencilBtn: {
      position: "absolute",
      top: 10,
      right: 10,
      width: 44,
      height: 44,
      borderRadius: 22,
      // Solid white chip + theme-tint pencil so it reads clearly on the card header.
      backgroundColor: "#FFFFFF",
      borderWidth: 0,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: 0.28,
      shadowRadius: 8,
      elevation: 6,
      zIndex: 2,
    },
    cardPreviewWrap: {
      alignSelf: "center",
      padding: 16,
      backgroundColor: C.surface,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: C.border,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.1,
      shadowRadius: 12,
      elevation: 6,
    },
    emergencyCard: {
      backgroundColor: CARD_BG,
      borderRadius: 16,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: "#E5E5E5",
    },
    cardHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor: C.tint,
      paddingVertical: 12,
      paddingHorizontal: 16,
    },
    cardHeaderTitle: {
      fontSize: 12,
      fontWeight: "700",
      color: "#fff",
      letterSpacing: 0.5,
    },
    cardBody: { padding: 16 },
    fullscreenBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 12,
      paddingVertical: 10,
    },
    fullscreenBtnText: { fontWeight: "600", fontSize: 14, color: C.tint },
    actions: { gap: 12, marginTop: 8 },
    exportBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      backgroundColor: C.tint,
      borderRadius: 14,
      paddingVertical: 16,
    },
    exportBtnDisabled: { opacity: 0.7 },
    exportBtnText: { fontWeight: "600", fontSize: 16, color: "#fff" },
    saveToPhoneBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      backgroundColor: C.tintLight,
      borderRadius: 14,
      paddingVertical: 16,
      borderWidth: 1,
      borderColor: C.tint,
    },
    saveToPhoneBtnText: { fontWeight: "600", fontSize: 16, color: C.tint },
    fullscreenOverlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.85)",
      justifyContent: "center",
      alignItems: "center",
      padding: 24,
    },
    fullscreenCard: {
      backgroundColor: CARD_BG,
      borderRadius: 20,
      overflow: "hidden",
      borderWidth: 2,
      borderColor: C.tint,
    },
    tapToClose: {
      fontSize: 12,
      color: CARD_LABEL,
      textAlign: "center",
      paddingVertical: 12,
    },
  });
}
