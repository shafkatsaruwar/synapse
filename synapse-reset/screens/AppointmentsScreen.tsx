import React, { useState, useCallback, useEffect, useMemo } from "react";
import {
  StyleSheet, Text, View, ScrollView, Pressable, Modal, Platform, Alert, useWindowDimensions, KeyboardAvoidingView, Linking, Share,
} from "react-native";
import TextInput from "@/components/DoneTextInput";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import DateTimePicker from "@react-native-community/datetimepicker";
import { useTheme, type Theme } from "@/contexts/ThemeContext";
import { useModeAwareScreen } from "@/contexts/AppModeContext";
import { useDisplaySettings } from "@/contexts/DisplaySettingsContext";
import {
  appointmentStorage,
  doctorNoteStorage,
  doctorsStorage,
  healthProfileStorage,
  type Appointment,
  type Doctor,
  type DoctorNote,
  type RepeatUnit,
  type HealthProfileInfo,
  type RecordOwner,
} from "@/lib/storage";
import { getToday, formatDate, formatTime12h } from "@/lib/date-utils";
import { syncWidgetSnapshot } from "@/lib/widget-sync";
import { getAppointmentTravelEstimate } from "@/lib/appointment-travel";
import { detectAppointmentOverlaps, type AppointmentOverlapHint } from "@/lib/appointment-overlap";
import AppleCalendarImportModal from "@/screens/AppleCalendarImportModal";
import VisualScanImportModal from "@/screens/VisualScanImportModal";
import AddAppointmentGuidedFlow from "@/components/appointments/AddAppointmentGuidedFlow";
import { featureFlags } from "@/constants/feature-flags";
import {
  draftFromAppointment,
  draftFromImport,
  type AddAppointmentDraft,
  type AppointmentGuidedStepId,
} from "@/lib/appointment-draft";
import { PLAIN } from "@/constants/plain-language";
import ExpandableSection from "@/components/simple/ExpandableSection";
import SimplePrimaryButton from "@/components/simple/SimplePrimaryButton";
import {
  explainAppointment,
  isFoundationModelsAvailable,
  summarizeDoctorNotes,
  type AppointmentExplanation,
  type DoctorNotesSummary,
} from "@/lib/foundation-models";
import { raised } from "@/constants/raised";
import { updateAppIconBadgeCount } from "@/lib/notification-manager";
import { maybePromptForCycleTracking } from "@/lib/cycle-detection";
import { modalOverlay, modalSurface } from "@/lib/modal-colors";

const REPEAT_OPTIONS: { value: "none" | "week" | "2weeks" | "month" | "custom"; label: string; interval?: number; unit?: RepeatUnit }[] = [
  { value: "none", label: "Does not repeat" },
  { value: "week", label: "Every week", interval: 1, unit: "week" },
  { value: "2weeks", label: "Every 2 weeks", interval: 2, unit: "week" },
  { value: "month", label: "Every month", interval: 1, unit: "month" },
  { value: "custom", label: "Custom" },
];

function getRecurrenceLabel(apt: Appointment, allAppointments: Appointment[]): string | null {
  const source = apt.parent_recurring_id
    ? allAppointments.find((a) => a.id === apt.parent_recurring_id) ?? apt
    : apt;
  if (!source.is_recurring && !apt.parent_recurring_id) return null;
  const i = source.repeat_interval;
  const u = source.repeat_unit;
  if (i == null || !u) return apt.parent_recurring_id ? "Part of series" : null;
  if (i === 1 && u === "week") return "Repeats every week";
  if (i === 2 && u === "week") return "Repeats every 2 weeks";
  if (i === 1 && u === "month") return "Repeats every month";
  if (i === 1 && u === "day") return "Repeats daily";
  return `Repeats every ${i} ${u}s`;
}

function dateStringFromParts(year: number, month: number, day: number) {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function dateStringToDate(value: string) {
  const fallback = new Date();
  fallback.setHours(12, 0, 0, 0);
  if (!value) return fallback;
  const parsed = new Date(`${value}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

function reminderTimeToDate(value: string) {
  const [hours, minutes] = (value || "09:00").split(":").map((part) => parseInt(part, 10));
  const date = new Date();
  date.setHours(Number.isFinite(hours) ? hours : 9, Number.isFinite(minutes) ? minutes : 0, 0, 0);
  return date;
}

function dateToReminderTime(date: Date) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function parseAppointmentDateTime(appointment: Pick<Appointment, "date" | "time">) {
  const parsed = new Date(`${appointment.date}T${appointment.time || "09:00"}:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isUpcomingAppointment(appointment: Appointment) {
  if (appointment.status) return false;
  const startsAt = parseAppointmentDateTime(appointment);
  return !!startsAt && startsAt.getTime() >= Date.now();
}

function formatSimpleAppointmentWhen(appointment: Pick<Appointment, "date" | "time">, today: string) {
  if (appointment.date === today) {
    return `Today • ${formatTime12h(appointment.time || "09:00")}`;
  }
  const tomorrow = new Date(`${today}T00:00:00`);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowString = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
  if (appointment.date === tomorrowString) {
    return `Tomorrow • ${formatTime12h(appointment.time || "09:00")}`;
  }
  return `${formatDate(appointment.date)} • ${formatTime12h(appointment.time || "09:00")}`;
}

type CalendarCell = {
  key: string;
  date: string;
  day: number;
  isCurrentMonth: boolean;
};

function CalendarView({
  appointments,
  selectedDate,
  onSelectDate,
  onJumpToToday,
  calStyles,
  colors: C,
}: {
  appointments: Appointment[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
  onJumpToToday: () => void;
  calStyles: ReturnType<typeof makeCalStyles>;
  colors: Theme;
}) {
  const [viewMonth, setViewMonth] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  useEffect(() => {
    const selected = new Date(`${selectedDate}T00:00:00`);
    if (!Number.isNaN(selected.getTime())) {
      setViewMonth((prev) => {
        if (prev.year === selected.getFullYear() && prev.month === selected.getMonth()) return prev;
        return { year: selected.getFullYear(), month: selected.getMonth() };
      });
    }
  }, [selectedDate]);

  const daysInMonth = new Date(viewMonth.year, viewMonth.month + 1, 0).getDate();
  const firstDayOfWeek = new Date(viewMonth.year, viewMonth.month, 1).getDay();
  const monthName = new Date(viewMonth.year, viewMonth.month).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const today = getToday();
  const isViewingTodayMonth = today.startsWith(`${viewMonth.year}-${String(viewMonth.month + 1).padStart(2, "0")}`);

  const aptDates = new Set(appointments.map((a) => a.date));
  const prevMonthDate = viewMonth.month === 0
    ? { year: viewMonth.year - 1, month: 11 }
    : { year: viewMonth.year, month: viewMonth.month - 1 };
  const nextMonthDate = viewMonth.month === 11
    ? { year: viewMonth.year + 1, month: 0 }
    : { year: viewMonth.year, month: viewMonth.month + 1 };
  const prevMonthDays = new Date(prevMonthDate.year, prevMonthDate.month + 1, 0).getDate();
  const cells: CalendarCell[] = [];

  for (let i = firstDayOfWeek - 1; i >= 0; i -= 1) {
    const day = prevMonthDays - i;
    cells.push({
      key: `prev-${day}`,
      day,
      date: dateStringFromParts(prevMonthDate.year, prevMonthDate.month, day),
      isCurrentMonth: false,
    });
  }
  for (let i = 1; i <= daysInMonth; i += 1) {
    cells.push({
      key: `current-${i}`,
      day: i,
      date: dateStringFromParts(viewMonth.year, viewMonth.month, i),
      isCurrentMonth: true,
    });
  }
  const trailingCells = Math.ceil(cells.length / 7) * 7 - cells.length;
  for (let i = 1; i <= trailingCells; i += 1) {
    cells.push({
      key: `next-${i}`,
      day: i,
      date: dateStringFromParts(nextMonthDate.year, nextMonthDate.month, i),
      isCurrentMonth: false,
    });
  }

  const prevMonth = () => setViewMonth((v) => v.month === 0 ? { year: v.year - 1, month: 11 } : { ...v, month: v.month - 1 });
  const nextMonth = () => setViewMonth((v) => v.month === 11 ? { year: v.year + 1, month: 0 } : { ...v, month: v.month + 1 });

  return (
    <View style={calStyles.cal}>
      <View style={calStyles.calHeader}>
        <Pressable onPress={prevMonth} hitSlop={12} accessibilityRole="button" accessibilityLabel="Previous month"><Ionicons name="chevron-back" size={18} color={C.textSecondary} /></Pressable>
        <Text style={calStyles.calMonth} accessibilityRole="header">{monthName}</Text>
        <View style={calStyles.calHeaderActions}>
          {!isViewingTodayMonth && (
            <Pressable
              onPress={onJumpToToday}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Jump back to today"
              style={calStyles.todayBtn}
            >
              <Text style={calStyles.todayBtnText}>Today</Text>
            </Pressable>
          )}
          <Pressable onPress={nextMonth} hitSlop={12} accessibilityRole="button" accessibilityLabel="Next month"><Ionicons name="chevron-forward" size={18} color={C.textSecondary} /></Pressable>
        </View>
      </View>
      <View style={calStyles.calWeekRow}>
        {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
          <Text key={d} style={calStyles.calWeekDay}>{d}</Text>
        ))}
      </View>
      <View style={calStyles.calGrid}>
        {cells.map((cell) => {
          const dateStr = cell.date;
          const isToday = dateStr === today;
          const hasApt = aptDates.has(dateStr);
          const isSelected = dateStr === selectedDate;
          return (
            <Pressable
              key={cell.key}
              style={[
                calStyles.calCell,
                !cell.isCurrentMonth && calStyles.calCellOutsideMonth,
                isSelected && calStyles.calCellSelected,
                isToday && !isSelected && calStyles.calCellToday,
              ]}
              onPress={() => onSelectDate(dateStr)}
              accessibilityRole="button"
              accessibilityLabel={`${new Date(dateStr + "T00:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" })}${!cell.isCurrentMonth ? ", other month" : ""}${hasApt ? ", has appointment" : ""}${isToday ? ", today" : ""}`}
              accessibilityState={{ selected: isSelected }}
            >
              <Text
                style={[
                  calStyles.calDay,
                  !cell.isCurrentMonth && calStyles.calDayOutsideMonth,
                  isSelected && { color: "#fff" },
                  isToday && !isSelected && { color: C.tint },
                ]}
              >
                {cell.day}
              </Text>
              {hasApt && <View style={[calStyles.calDot, isSelected && { backgroundColor: "#fff" }]} />}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function AppointmentDetailModal({
  visible,
  appointment,
  doctor,
  colors: C,
  styles,
  ownerLabel,
  travelText,
  overlapHint,
  onClose,
  onEdit,
  onReschedule,
  onCancel,
  onDeleteSeries,
  onMarkDone,
}: {
  visible: boolean;
  appointment: Appointment | null;
  doctor: Doctor | null;
  colors: Theme;
  styles: ReturnType<typeof makeStyles>;
  today: string;
  ownerLabel: string;
  travelText?: string | null;
  overlapHint?: AppointmentOverlapHint | null;
  onClose: () => void;
  onEdit: (appointment: Appointment) => void;
  onReschedule: (appointment: Appointment) => void;
  onCancel: (appointment: Appointment) => void;
  onDeleteSeries?: (appointment: Appointment) => void;
  onMarkDone: (appointment: Appointment) => void | Promise<void>;
}) {
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [explanation, setExplanation] = useState<AppointmentExplanation | null>(null);
  const [explanationLoading, setExplanationLoading] = useState(false);
  const [explanationError, setExplanationError] = useState("");
  const [showActionsMenu, setShowActionsMenu] = useState(false);

  useEffect(() => {
    setNotesExpanded(false);
    setExplanation(null);
    setExplanationError("");
    setExplanationLoading(false);
    setShowActionsMenu(false);
  }, [appointment?.id]);

  if (!appointment) return null;

  const title = appointment.doctorName || "Appointment";
  const subtitle = [appointment.specialty, appointment.location].filter((part) => !!part?.trim()).join(" • ");
  const facility = appointment.location || doctor?.hospital || "";
  const address = doctor?.address || appointment.location || "";
  const phone = doctor?.phone?.trim();
  const notes = appointment.notes?.trim() || "";
  const shouldCollapseNotes = notes.length > 180;
  const displayedNotes = shouldCollapseNotes && !notesExpanded ? `${notes.slice(0, 180).trim()}...` : notes;

  const buildFallbackExplanation = (): AppointmentExplanation => {
    const appointmentName = appointment.specialty?.trim() || appointment.doctorName?.trim() || "this appointment";
    const when = `${formatDate(appointment.date)} at ${formatTime12h(appointment.time || "09:00")}`;
    const place = address || facility;
    const locationText = place ? ` at ${place}` : "";
    const notesText = notes ? " Your saved notes may help you remember what to ask about." : "";

    return {
      explanation: `This is an appointment for ${appointmentName} on ${when}${locationText}.${notesText}`,
      likelyPurpose: "Use this as a quick prep summary. Synapse is not guessing a diagnosis or medical reason beyond the details you saved.",
      bringOrExpect: [
        "Bring a photo ID and insurance card if you use one.",
        "Bring your current medication list.",
        "Write down symptoms, questions, or changes you want to mention.",
        ...(notes ? ["Review your saved notes before you go."] : []),
        ...(place ? ["Leave extra time for travel, parking, and check-in."] : []),
      ],
    };
  };

  const openDirections = async () => {
    if (!address.trim()) return;
    const query = encodeURIComponent(address.trim());
    // Prefer turn-by-turn directions; fall back to place search.
    const url = Platform.OS === "ios"
      ? `http://maps.apple.com/?daddr=${query}&dirflg=d`
      : `https://www.google.com/maps/dir/?api=1&destination=${query}`;
    await Linking.openURL(url).catch(async () => {
      await Linking.openURL(`https://maps.apple.com/?q=${query}`).catch(() => {
        Alert.alert("Directions", address.trim());
      });
    });
  };

  const copyAddress = async () => {
    if (!address.trim()) return;
    if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(address.trim()).catch(() => {});
      Alert.alert("Copied", "Address copied.");
      return;
    }
    await Share.share({ message: address.trim() }).catch(() => {
      Alert.alert("Address", address.trim());
    });
  };

  const callDoctor = async () => {
    if (!phone) return;
    await Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`).catch(() => {
      Alert.alert("Call", phone);
    });
  };

  const handleExplainAppointment = async () => {
    setExplanationLoading(true);
    setExplanationError("");
    try {
      const available = await isFoundationModelsAvailable();
      if (!available) {
        setExplanation(buildFallbackExplanation());
        setExplanationError("Appointment explanation is not available on this device yet. Here’s a quick prep summary instead.");
        return;
      }

      const result = await explainAppointment({
        title: appointment.specialty || appointment.doctorName || "Appointment",
        doctorName: appointment.doctorName,
        location: appointment.location || doctor?.hospital || doctor?.address || "",
        notes: appointment.notes || "",
      });
      setExplanation(result);
    } catch {
      setExplanation(buildFallbackExplanation());
      setExplanationError("Appointment explanation is not available on this device yet. Here’s a quick prep summary instead.");
    } finally {
      setExplanationLoading(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade">
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close appointment details" />
        <View style={styles.detailSheet}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.detailContent}>
            <View style={styles.detailHeader}>
              <View style={styles.detailHeaderText}>
                <Text style={styles.detailEyebrow}>Appointment</Text>
                <Text style={styles.detailTitle}>{title}</Text>
                {!!subtitle && <Text style={styles.detailSubtitle}>{subtitle}</Text>}
                <Text style={styles.detailOwner}>For {ownerLabel}</Text>
              </View>
              <Pressable onPress={onClose} style={styles.detailCloseButton} accessibilityRole="button" accessibilityLabel="Close">
                <Ionicons name="close" size={20} color={C.text} />
              </Pressable>
            </View>

            <View style={styles.detailActionRow}>
              {!!phone && <DetailActionButton icon="call-outline" label="Call" onPress={callDoctor} styles={styles} colors={C} />}
              {!!address && <DetailActionButton icon="navigate-outline" label="Directions" onPress={openDirections} styles={styles} colors={C} />}
              {!!address && <DetailActionButton icon="copy-outline" label="Copy Address" onPress={copyAddress} styles={styles} colors={C} />}
            </View>

            <Pressable
              style={[styles.aiButton, explanationLoading && styles.aiButtonDisabled]}
              onPress={handleExplainAppointment}
              disabled={explanationLoading}
              accessibilityRole="button"
              accessibilityLabel="Explain this appointment"
            >
              <Ionicons name="sparkles-outline" size={18} color={C.purple} />
              <Text style={styles.aiButtonText}>{explanationLoading ? "Explaining..." : "✨ Explain this appointment"}</Text>
            </Pressable>

            {!!explanationError && <Text style={styles.aiErrorText}>{explanationError}</Text>}
            {explanation ? (
              <View style={styles.aiResultCard}>
                <Text style={styles.aiResultTitle}>Appointment prep</Text>
                <Text style={styles.aiResultText}>{explanation.explanation}</Text>
                {!!explanation.likelyPurpose && <Text style={styles.aiResultText}>{explanation.likelyPurpose}</Text>}
                {explanation.bringOrExpect.length > 0 ? (
                  <View style={styles.aiBulletList}>
                    {explanation.bringOrExpect.map((item) => (
                      <View key={item} style={styles.aiBulletRow}>
                        <Text style={styles.aiBullet}>•</Text>
                        <Text style={styles.aiResultText}>{item}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            <View style={styles.detailSection}>
              <Text style={styles.detailSectionLabel}>Time</Text>
              <View style={styles.detailInfoRow}>
                <Ionicons name="calendar-outline" size={18} color={C.textSecondary} />
                <Text style={styles.detailInfoText}>{formatDate(appointment.date)}</Text>
              </View>
              <View style={styles.detailInfoRow}>
                <Ionicons name="time-outline" size={18} color={C.textSecondary} />
                <Text style={styles.detailInfoText}>
                  {appointment.time?.trim()
                    ? `${formatTime12h(appointment.time)}${appointment.endTime?.trim() ? ` – ${formatTime12h(appointment.endTime)}` : ""}`
                    : "Time not set"}
                </Text>
              </View>
              {!!travelText && (
                <Pressable style={styles.detailInfoRow} onPress={openDirections} accessibilityRole="button" accessibilityLabel="Open directions">
                  <Ionicons name="car-outline" size={18} color={C.tint} />
                  <Text style={[styles.detailInfoText, { color: C.tint }]}>{travelText}</Text>
                </Pressable>
              )}
              {!!overlapHint && (
                <View style={styles.detailInfoRow}>
                  <Ionicons name="alert-circle-outline" size={18} color={C.orange} />
                  <Text style={[styles.detailInfoText, { color: C.orange }]}>{overlapHint.message}</Text>
                </View>
              )}
              {!!appointment.arrivalInstructions?.trim() && (
                <View style={styles.detailInfoRow}>
                  <Ionicons name="walk-outline" size={18} color={C.textSecondary} />
                  <Text style={styles.detailInfoText}>{appointment.arrivalInstructions.trim()}</Text>
                </View>
              )}
              {!!appointment.status && (
                <View style={styles.detailInfoRow}>
                  <Ionicons name="flag-outline" size={18} color={C.textSecondary} />
                  <Text style={styles.detailInfoText}>
                    {appointment.status === "completed" ? "Completed" : appointment.status === "cancelled" ? "Cancelled" : "Rescheduled"}
                  </Text>
                </View>
              )}
            </View>

            <View style={styles.detailSection}>
              <Text style={styles.detailSectionLabel}>Location</Text>
              <Text style={styles.detailPrimaryText}>{facility || "No facility added"}</Text>
              {!!address && address !== facility && <Text style={styles.detailSecondaryText}>{address}</Text>}
            </View>

            <View style={styles.detailSection}>
              <Text style={styles.detailSectionLabel}>Notes</Text>
              {notes ? (
                <>
                  <Text style={styles.detailNotes}>{displayedNotes}</Text>
                  {shouldCollapseNotes && (
                    <Pressable onPress={() => setNotesExpanded((value) => !value)} style={styles.detailInlineButton}>
                      <Text style={styles.detailInlineButtonText}>{notesExpanded ? "Show Less" : "Show More"}</Text>
                    </Pressable>
                  )}
                </>
              ) : (
                <Text style={styles.detailSecondaryText}>No notes added.</Text>
              )}
            </View>

            <View style={styles.detailFooterActions}>
              <Pressable
                style={styles.simpleAppointmentsPrimaryButton}
                onPress={() => setShowActionsMenu(true)}
                accessibilityRole="button"
                accessibilityLabel="Open appointment actions"
              >
                <Text style={styles.simpleAppointmentsPrimaryButtonText}>Actions</Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>

        <Modal visible={showActionsMenu} transparent animationType="fade" onRequestClose={() => setShowActionsMenu(false)}>
          <Pressable style={styles.overlay} onPress={() => setShowActionsMenu(false)}>
            <Pressable style={styles.appointmentActionSheet} onPress={() => {}}>
              <View style={styles.appointmentActionHeader}>
                <Text style={styles.appointmentActionEyebrow}>Appointment options</Text>
                <Text style={styles.appointmentActionTitle} numberOfLines={2}>{title}</Text>
              </View>
              <View style={styles.appointmentActionList}>
                <Pressable
                  style={styles.appointmentActionRow}
                  onPress={() => {
                    setShowActionsMenu(false);
                    void onMarkDone(appointment);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Mark appointment as done"
                >
                  <Ionicons name="checkmark-circle-outline" size={20} color={C.text} />
                  <Text style={styles.appointmentActionRowText}>Mark as done</Text>
                </Pressable>
                <Pressable
                  style={styles.appointmentActionRow}
                  onPress={() => {
                    setShowActionsMenu(false);
                    onEdit(appointment);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Edit appointment"
                >
                  <Ionicons name="pencil-outline" size={20} color={C.text} />
                  <Text style={styles.appointmentActionRowText}>Edit</Text>
                </Pressable>
                <Pressable
                  style={styles.appointmentActionRow}
                  onPress={() => {
                    setShowActionsMenu(false);
                    onReschedule(appointment);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Reschedule appointment"
                >
                  <Ionicons name="calendar-outline" size={20} color={C.text} />
                  <Text style={styles.appointmentActionRowText}>Reschedule</Text>
                </Pressable>
                <Pressable
                  style={[styles.appointmentActionRow, styles.appointmentActionRowDestructive]}
                  onPress={() => {
                    setShowActionsMenu(false);
                    onCancel(appointment);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel appointment"
                >
                  <Ionicons name="close-circle-outline" size={20} color={C.red} />
                  <Text style={styles.appointmentActionRowDestructiveText}>Cancel</Text>
                </Pressable>
                {!!onDeleteSeries && (
                  <Pressable
                    style={[styles.appointmentActionRow, styles.appointmentActionRowDestructive]}
                    onPress={() => {
                      setShowActionsMenu(false);
                      onDeleteSeries(appointment);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Delete repeating appointment series"
                  >
                    <Ionicons name="trash-outline" size={20} color={C.red} />
                    <Text style={styles.appointmentActionRowDestructiveText}>Delete series</Text>
                  </Pressable>
                )}
              </View>
              <Pressable
                style={styles.appointmentActionClose}
                onPress={() => setShowActionsMenu(false)}
                accessibilityRole="button"
                accessibilityLabel="Close appointment options"
              >
                <Text style={styles.appointmentActionCloseText}>Close</Text>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>
      </View>
    </Modal>
  );
}

function DetailActionButton({
  icon,
  label,
  onPress,
  styles,
  colors: C,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
  colors: Theme;
}) {
  return (
    <Pressable style={styles.detailActionButton} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={18} color={C.text} />
      <Text style={styles.detailActionText}>{label}</Text>
    </Pressable>
  );
}

function AppointmentListCard({
  appointment,
  colors: C,
  styles,
  isCaregiver,
  ownerLabel,
  travelText,
  recurrenceLabel,
  overlapHint,
  showCompleteButton = false,
  showMonthInBadge = false,
  showTimeMeta = false,
  onPress,
  onLongPress,
  onComplete,
  onOptions,
}: {
  appointment: Appointment;
  colors: Theme;
  styles: ReturnType<typeof makeStyles>;
  isCaregiver: boolean;
  ownerLabel: string;
  travelText?: string;
  recurrenceLabel?: string | null;
  overlapHint?: AppointmentOverlapHint | null;
  showCompleteButton?: boolean;
  showMonthInBadge?: boolean;
  showTimeMeta?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  onComplete?: () => void;
  onOptions: () => void;
}) {
  const appointmentDay = new Date(`${appointment.date}T00:00:00`);
  const isCompleted = appointment.status === "completed";
  const title = appointment.doctorName || "Appointment";
  const timeLabel = appointment.time?.trim() ? formatTime12h(appointment.time) : null;
  const statusLabel =
    appointment.status === "completed"
      ? "Completed"
      : appointment.status === "cancelled"
        ? "Cancelled"
        : appointment.status === "rescheduled"
          ? "Rescheduled"
          : null;

  return (
    <Pressable
      style={({ pressed }) => [
        styles.aptCard,
        isCompleted && styles.aptCardCompleted,
        pressed && styles.aptCardPressed,
      ]}
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}${timeLabel ? `, ${timeLabel}` : ""}${appointment.location ? `, ${appointment.location}` : ""}, ${formatDate(appointment.date)}`}
      accessibilityHint={onLongPress ? "Tap to view details, long press for appointment options" : undefined}
    >
      {showCompleteButton ? (
        <Pressable
          onPress={() => {
            if (!isCompleted) onComplete?.();
          }}
          style={styles.aptCompleteBtn}
          accessibilityRole="button"
          accessibilityLabel={isCompleted ? "Completed" : "Mark as completed"}
        >
          {isCompleted ? (
            <Ionicons name="checkmark-circle" size={24} color={C.green} />
          ) : (
            <Ionicons name="ellipse-outline" size={24} color={C.textTertiary} />
          )}
        </Pressable>
      ) : null}
      <View style={styles.aptDateBadge}>
        <Text style={styles.aptDateDay}>{appointmentDay.getDate()}</Text>
        {showMonthInBadge ? (
          <Text style={styles.aptDateMonth}>
            {appointmentDay.toLocaleDateString("en-US", { month: "short" })}
          </Text>
        ) : null}
      </View>
      <View style={styles.aptCardContent}>
        <Text style={styles.aptDoctor} numberOfLines={1} ellipsizeMode="tail">{title}</Text>
        {isCaregiver ? <Text style={styles.ownerMeta}>{ownerLabel}</Text> : null}
        <View style={styles.aptMeta}>
          {timeLabel ? (
            <>
              <Ionicons name="time-outline" size={12} color={C.textSecondary} />
              <Text style={styles.aptMetaText}>{timeLabel}</Text>
            </>
          ) : null}
          {!!appointment.location && (
            <>
              <Ionicons name="location-outline" size={12} color={C.textSecondary} />
              <Text style={styles.aptMetaLocation} numberOfLines={1} ellipsizeMode="tail">{appointment.location}</Text>
            </>
          )}
          {!appointment.location && !!appointment.specialty ? (
            <Text style={styles.aptSpec} numberOfLines={1} ellipsizeMode="tail">{appointment.specialty}</Text>
          ) : null}
        </View>
        {!!recurrenceLabel && <Text style={styles.aptRecurrence}>{recurrenceLabel}</Text>}
        {!!statusLabel && <Text style={styles.aptStatusLabel}>{statusLabel}</Text>}
        {!!travelText && (
          <View style={styles.aptTravelRow}>
            <Ionicons name="car-outline" size={12} color={C.textSecondary} />
            <Text style={styles.aptTravelText} numberOfLines={1} ellipsizeMode="tail">{travelText}</Text>
          </View>
        )}
        {!!overlapHint && (
          <View style={styles.aptOverlapRow}>
            <Ionicons name="alert-circle-outline" size={12} color={C.orange} />
            <Text style={styles.aptOverlapText} numberOfLines={2}>{overlapHint.message}</Text>
          </View>
        )}
      </View>
      <Pressable onPress={onOptions} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Appointment options for ${title}`}>
        <Ionicons name="ellipsis-horizontal" size={20} color={C.textSecondary} />
      </Pressable>
    </Pressable>
  );
}

function makeCalStyles(C: Theme) {
  return StyleSheet.create({
    cal: { backgroundColor: C.surface, borderRadius: 20, padding: 16, borderWidth: 1, borderColor: C.border, marginBottom: 16, ...raised("md") },
    calHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 },
    calHeaderActions: { flexDirection: "row", alignItems: "center", gap: 10 },
    calMonth: { fontWeight: "600", fontSize: 15, color: C.text },
    todayBtn: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: C.tintLight, borderWidth: 1, borderColor: C.border },
    todayBtnText: { fontWeight: "600", fontSize: 11, color: C.tint, textTransform: "uppercase", letterSpacing: 0.4 },
    calWeekRow: { flexDirection: "row", marginBottom: 6 },
    calWeekDay: { flex: 1, textAlign: "center", fontWeight: "500", fontSize: 11, color: C.textTertiary },
    calGrid: { flexDirection: "row", flexWrap: "wrap" },
    calCell: { width: "14.28%", alignItems: "center", paddingVertical: 6 },
    calCellOutsideMonth: { opacity: 0.5 },
    calCellSelected: { backgroundColor: C.tint, borderRadius: 8 },
    calCellToday: { backgroundColor: C.tintLight, borderRadius: 8 },
    calDay: { fontWeight: "500", fontSize: 13, color: C.text },
    calDayOutsideMonth: { color: C.textSecondary },
    calDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: C.purple, marginTop: 2 },
  });
}

interface AppointmentsScreenProps {
  simpleOpenAddToken?: number;
  openCalendarImportToken?: number;
  focusedAppointmentId?: string | null;
  onFocusedAppointmentHandled?: () => void;
  onSimpleSaveComplete?: () => void;
}

export default function AppointmentsScreen({ simpleOpenAddToken, openCalendarImportToken, focusedAppointmentId, onFocusedAppointmentHandled, onSimpleSaveComplete }: AppointmentsScreenProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const modeUI = useModeAwareScreen("appointments");
  const { colors: C, themeId } = useTheme();
  const { textScale } = useDisplaySettings();
  const calStyles = useMemo(() => makeCalStyles(C), [C]);
  const styles = useMemo(() => makeStyles(C, textScale), [C, textScale]);
  const isWide = width >= 768;
  const isDarkTheme = themeId === "dark";
  const today = getToday();

  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [profile, setProfile] = useState<HealthProfileInfo>({ userRole: "self", backupCriticalMedications: [] });
  const [notes, setNotes] = useState<DoctorNote[]>([]);
  const [showAptModal, setShowAptModal] = useState(false);
  const [showGuidedAdd, setShowGuidedAdd] = useState(false);
  const [guidedInitialDraft, setGuidedInitialDraft] = useState<AddAppointmentDraft | null>(null);
  const [guidedInitialStep, setGuidedInitialStep] = useState<AppointmentGuidedStepId | undefined>(undefined);
  const [guidedInitialOwner, setGuidedInitialOwner] = useState<RecordOwner | undefined>(undefined);
  const [guidedEditingId, setGuidedEditingId] = useState<string | null>(null);
  const [showCalendarImportModal, setShowCalendarImportModal] = useState(false);
  const [showVisualScanModal, setShowVisualScanModal] = useState(false);
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [editingApt, setEditingApt] = useState<Appointment | null>(null);
  const [editMode, setEditMode] = useState<"one" | "all">("one");
  const [selectedDate, setSelectedDate] = useState(today);
  const [tab, setTab] = useState<"calendar" | "upcoming" | "notes">("calendar");
  const [showPastAppointments, setShowPastAppointments] = useState(false);

  const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(null);
  const [showDoctorPicker, setShowDoctorPicker] = useState(false);
  const [showInlineDoctorForm, setShowInlineDoctorForm] = useState(false);
  const [newDoctorName, setNewDoctorName] = useState("");
  const [newDoctorSpecialty, setNewDoctorSpecialty] = useState("");
  const [newDoctorHospital, setNewDoctorHospital] = useState("");
  const [newDoctorPhone, setNewDoctorPhone] = useState("");
  const [newDoctorAddress, setNewDoctorAddress] = useState("");
  const [aptDate, setAptDate] = useState("");
  const [aptTime, setAptTime] = useState("");
  const [aptNotes, setAptNotes] = useState("");
  const [aptEntryOwner, setAptEntryOwner] = useState<RecordOwner>("self");
  const [repeatOption, setRepeatOption] = useState<typeof REPEAT_OPTIONS[0]["value"]>("none");
  const [customInterval, setCustomInterval] = useState("1");
  const [customUnit, setCustomUnit] = useState<RepeatUnit>("week");
  const [noteText, setNoteText] = useState("");
  const [selectedNoteAppointmentId, setSelectedNoteAppointmentId] = useState<string | null>(null);
  const [selectedNoteDoctorId, setSelectedNoteDoctorId] = useState<string | null>(null);
  const [showNoteTargetPicker, setShowNoteTargetPicker] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteSummaryLoadingId, setNoteSummaryLoadingId] = useState<string | null>(null);
  const [noteSummaries, setNoteSummaries] = useState<Record<string, DoctorNotesSummary>>({});
  const [noteSummaryErrors, setNoteSummaryErrors] = useState<Record<string, string>>({});
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [rescheduleApt, setRescheduleApt] = useState<Appointment | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleTime, setRescheduleTime] = useState("");
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showRescheduleDatePicker, setShowRescheduleDatePicker] = useState(false);
  const [showRescheduleTimePicker, setShowRescheduleTimePicker] = useState(false);
  const [showSimpleAptModal, setShowSimpleAptModal] = useState(false);
  const [simpleStep, setSimpleStep] = useState<1 | 2 | 3 | 4>(1);
  const [simpleEntryOwner, setSimpleEntryOwner] = useState<RecordOwner>("self");
  const [simpleDoctorName, setSimpleDoctorName] = useState("");
  const [simpleDate, setSimpleDate] = useState(today);
  const [simpleTime, setSimpleTime] = useState("09:00");
  const [showSimpleDatePicker, setShowSimpleDatePicker] = useState(false);
  const [showSimpleTimePicker, setShowSimpleTimePicker] = useState(false);
  const [simpleViewingApt, setSimpleViewingApt] = useState<Appointment | null>(null);
  const [actionAppointment, setActionAppointment] = useState<Appointment | null>(null);
  const [appointmentTravelText, setAppointmentTravelText] = useState<Record<string, string>>({});

  const loadData = useCallback(async () => {
    const apts = await appointmentStorage.getAll();
    const [docs, n, profileInfo] = await Promise.all([doctorsStorage.getAll(), doctorNoteStorage.getAll(), healthProfileStorage.get()]);
    setAppointments(apts.sort((a, b) => a.date.localeCompare(b.date)));
    setDoctors(docs);
    setProfile(profileInfo);
    setNotes((n ?? []).filter((note): note is DoctorNote => !!note && typeof note.text === "string").sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }, []);

  useEffect(() => {
    loadData();
    syncWidgetSnapshot().catch(() => {});
  }, [loadData]);

  useEffect(() => {
    if (!focusedAppointmentId || appointments.length === 0) return;
    const appointment = appointments.find((item) => item.id === focusedAppointmentId);
    if (!appointment) {
      onFocusedAppointmentHandled?.();
      return;
    }

    setTab("calendar");
    setSelectedDate(appointment.date || today);
    setSimpleViewingApt(appointment);
    onFocusedAppointmentHandled?.();
  }, [appointments, focusedAppointmentId, onFocusedAppointmentHandled, today]);

  const isCaregiver = profile.userRole === "caregiver" && !!profile.caredForName?.trim();
  const ownerOptions: { value: RecordOwner; label: string }[] = [
    { value: "self", label: "You" },
    ...(isCaregiver ? [{ value: "care_recipient" as const, label: profile.caredForName!.trim() }] : []),
  ];
  const getOwnerLabel = (owner?: RecordOwner) => owner === "care_recipient" && isCaregiver ? profile.caredForName!.trim() : "You";
  const appointmentDoctors = useMemo(
    () => doctors.filter((doctor) => (doctor.entryOwner ?? "self") === aptEntryOwner),
    [aptEntryOwner, doctors]
  );

  const resetSimpleAppointmentForm = useCallback(() => {
    setSimpleStep(1);
    setSimpleEntryOwner("self");
    setSimpleDoctorName("");
    setSimpleDate(today);
    setSimpleTime("09:00");
    setShowSimpleDatePicker(false);
    setShowSimpleTimePicker(false);
    setEditingApt(null);
  }, [today]);

  const openGuidedAddAppointment = useCallback((ownerOverride?: RecordOwner) => {
    setGuidedEditingId(null);
    setEditingApt(null);
    setShowAptModal(false);
    setShowSimpleAptModal(false);
    setGuidedInitialDraft(null);
    setGuidedInitialStep(undefined);
    setGuidedInitialOwner(ownerOverride);
    setShowGuidedAdd(true);
  }, []);

  const openSimpleAddAppointment = useCallback(() => {
    openGuidedAddAppointment();
  }, [openGuidedAddAppointment]);

  const handleCalendarImported = useCallback(async (appointmentDate?: string) => {
    setShowCalendarImportModal(false);
    setSelectedDate(appointmentDate || today);
    await loadData();
  }, [loadData, today]);

  useEffect(() => {
    if (!simpleOpenAddToken) return;
    openGuidedAddAppointment();
  }, [openGuidedAddAppointment, simpleOpenAddToken]);

  useEffect(() => {
    if (!openCalendarImportToken) return;
    setTab("calendar");
    setShowCalendarImportModal(true);
  }, [openCalendarImportToken]);

  useEffect(() => {
    if (!selectedDoctorId) return;
    const selected = doctors.find((doctor) => doctor.id === selectedDoctorId);
    if (selected && (selected.entryOwner ?? "self") !== aptEntryOwner) {
      setSelectedDoctorId(null);
    }
  }, [aptEntryOwner, doctors, selectedDoctorId]);

  const selectedDoctor = selectedDoctorId ? appointmentDoctors.find((d) => d.id === selectedDoctorId) : null;
  const detailDoctor = simpleViewingApt
    ? doctors.find((doctor) => (doctor.entryOwner ?? "self") === (simpleViewingApt.entryOwner ?? "self") && (doctor.id === simpleViewingApt.doctor_id || doctor.name.trim().toLowerCase() === simpleViewingApt.doctorName.trim().toLowerCase())) ?? null
    : null;
  const findDoctorForAppointment = useCallback((appointment: Appointment) => {
    return doctors.find((doctor) =>
      (doctor.entryOwner ?? "self") === (appointment.entryOwner ?? "self")
      && (doctor.id === appointment.doctor_id || doctor.name.trim().toLowerCase() === appointment.doctorName.trim().toLowerCase())
    ) ?? null;
  }, [doctors]);
  const openAppointmentDetail = useCallback((appointment: Appointment) => {
    setSelectedDate(appointment.date || today);
    setSimpleViewingApt(appointment);
  }, [today]);
  const openAppointmentActions = useCallback((appointment: Appointment) => {
    setActionAppointment(appointment);
  }, []);
  const noteAppointmentOptions = useMemo(
    () => appointments
      .filter((appointment) => !appointment.status)
      .sort((a, b) => {
        const aTime = parseAppointmentDateTime(a)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const bTime = parseAppointmentDateTime(b)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return aTime - bTime;
      }),
    [appointments]
  );
  const noteDoctorOptions = useMemo(() => doctors, [doctors]);
  const selectedNoteAppointment = selectedNoteAppointmentId
    ? appointments.find((appointment) => appointment.id === selectedNoteAppointmentId) ?? null
    : null;
  const selectedNoteDoctor = selectedNoteDoctorId
    ? doctors.find((doctor) => doctor.id === selectedNoteDoctorId) ?? null
    : null;

  const handleSummarizeNote = useCallback(async (note: DoctorNote) => {
    setNoteSummaryLoadingId(note.id);
    setNoteSummaryErrors((current) => ({ ...current, [note.id]: "" }));
    try {
      const summary = await summarizeDoctorNotes({
        notes: note.text,
        doctorName: note.doctorName,
        appointmentDate: note.appointmentDate,
      });
      setNoteSummaries((current) => ({ ...current, [note.id]: summary }));
    } catch (error: any) {
      setNoteSummaryErrors((current) => ({
        ...current,
        [note.id]: error?.message || "Could not summarize this note on this device.",
      }));
    } finally {
      setNoteSummaryLoadingId(null);
    }
  }, []);

  const simpleUpcomingAppointments = useMemo(
    () => appointments
      .filter(isUpcomingAppointment)
      .sort((a, b) => {
        const aTime = parseAppointmentDateTime(a)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const bTime = parseAppointmentDateTime(b)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return aTime - bTime;
      }),
    [appointments]
  );
  const simpleNextAppointment = simpleUpcomingAppointments[0] ?? null;
  const simpleMoreUpcomingAppointments = simpleUpcomingAppointments.slice(1, 4);
  const canAdvanceSimpleStepOne = !!simpleEntryOwner;
  const canAdvanceSimpleStepTwo = simpleDoctorName.trim().length > 0;
  const canAdvanceSimpleStepThree = !!simpleDate.trim() && !!simpleTime.trim();

  const handleSimpleSaveAppointment = useCallback(async () => {
    if (!simpleDoctorName.trim() || !simpleDate.trim() || !simpleTime.trim()) return;
    const payload: Omit<Appointment, "id"> = {
      doctorName: simpleDoctorName.trim(),
      doctor_id: undefined,
      specialty: "",
      date: simpleDate.trim(),
      time: simpleTime.trim(),
      location: "",
      notes: "",
      entryOwner: simpleEntryOwner,
    };
    if (editingApt) {
      await appointmentStorage.update(editingApt.id, payload);
    } else {
      await appointmentStorage.save(payload);
      try {
        const { recordMilestone } = await import("@/lib/product-milestones");
        await recordMilestone("first_appointment_added");
        await recordMilestone("first_useful_action");
      } catch {}
    }
    await syncWidgetSnapshot().catch(() => {});
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setShowSimpleAptModal(false);
    resetSimpleAppointmentForm();
    await loadData();
    if (!editingApt) {
      onSimpleSaveComplete?.();
    }
  }, [editingApt, loadData, onSimpleSaveComplete, resetSimpleAppointmentForm, simpleDate, simpleDoctorName, simpleEntryOwner, simpleTime]);

  const handleSimpleMarkDone = useCallback(async (appointment: Appointment) => {
    await appointmentStorage.update(appointment.id, { status: "completed" });
    await syncWidgetSnapshot().catch(() => {});
    setSimpleViewingApt(null);
    await loadData();
    Alert.alert("Appointment marked done", "You're all set.");
  }, [loadData]);

  const resetInlineDoctorForm = () => {
    setNewDoctorName("");
    setNewDoctorSpecialty("");
    setNewDoctorHospital("");
    setNewDoctorPhone("");
    setNewDoctorAddress("");
    setShowInlineDoctorForm(false);
  };

  const handleAddApt = async () => {
    if (!selectedDoctorId || !aptDate.trim()) return;
    const doc = appointmentDoctors.find((d) => d.id === selectedDoctorId);
    const doctorName = doc?.name ?? "";
    const specialty = doc?.specialty ?? "";
    const location = doc?.hospital ?? "";

    const base: Omit<Appointment, "id"> = {
      doctor_id: selectedDoctorId,
      doctorName,
      specialty,
      date: aptDate.trim(),
      time: aptTime.trim() || "09:00",
      location,
      notes: aptNotes.trim(),
      entryOwner: aptEntryOwner,
    };

    const opt = REPEAT_OPTIONS.find((o) => o.value === repeatOption);
    if (opt && opt.value !== "none" && opt.interval != null && opt.unit) {
      base.is_recurring = true;
      base.repeat_interval = opt.interval;
      base.repeat_unit = opt.unit;
      const end = new Date(aptDate + "T12:00:00");
      end.setMonth(end.getMonth() + 6);
      base.repeat_end_date = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, "0")}-${String(end.getDate()).padStart(2, "0")}`;
    } else if (repeatOption === "custom" && customInterval && customUnit) {
      const n = parseInt(customInterval, 10);
      if (!isNaN(n) && n > 0) {
        base.is_recurring = true;
        base.repeat_interval = n;
        base.repeat_unit = customUnit;
        const end = new Date(aptDate + "T12:00:00");
        end.setMonth(end.getMonth() + 6);
        base.repeat_end_date = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, "0")}-${String(end.getDate()).padStart(2, "0")}`;
      }
    }

    await appointmentStorage.save(base);
    try {
      const { recordMilestone } = await import("@/lib/product-milestones");
      await recordMilestone("first_appointment_added");
      await recordMilestone("first_useful_action");
    } catch {}
    await syncWidgetSnapshot().catch(() => {});
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    resetAptForm();
    setShowAptModal(false);
    loadData();
  };

  const resetAptForm = () => {
    setSelectedDoctorId(null);
    setShowDoctorPicker(false);
    resetInlineDoctorForm();
    setAptDate("");
    setAptTime("09:00");
    setAptNotes("");
    setAptEntryOwner("self");
    setRepeatOption("none");
    setCustomInterval("1");
    setCustomUnit("week");
    setEditingApt(null);
    setShowTimePicker(false);
    setShowDatePicker(false);
    setShowRescheduleDatePicker(false);
    setShowRescheduleTimePicker(false);
  };

  const selectCalendarDate = useCallback((date: string) => {
    setSelectedDate(date);
  }, []);

  const handleAddDoctorInline = async () => {
    if (!newDoctorName.trim()) return;
    const doctor = await doctorsStorage.save({
      name: newDoctorName.trim(),
      specialty: newDoctorSpecialty.trim() || undefined,
      hospital: newDoctorHospital.trim() || undefined,
      phone: newDoctorPhone.trim() || undefined,
      address: newDoctorAddress.trim() || undefined,
      entryOwner: aptEntryOwner,
    }, aptEntryOwner);
    const refreshed = [...doctors.filter((d) => d.id !== doctor.id), doctor].sort((a, b) => a.name.localeCompare(b.name));
    setDoctors(refreshed);
    setSelectedDoctorId(doctor.id);
    setShowDoctorPicker(false);
    resetInlineDoctorForm();
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const handleEditApt = useCallback(async (apt: Appointment) => {
    setEditingApt(apt);
    const owner = apt.entryOwner ?? "self";
    setAptEntryOwner(owner);
    let doctorId: string | null = apt.doctor_id ?? null;
    // Match an existing doctor when possible; never invent a new doctor profile from free text.
    if (!doctorId && apt.doctorName) {
      const match = doctors.find(
        (d) => d.name.trim().toLowerCase() === apt.doctorName.trim().toLowerCase() && (d.entryOwner ?? "self") === owner,
      );
      doctorId = match?.id ?? null;
    }
    setSelectedDoctorId(doctorId);
    setShowDoctorPicker(false);
    resetInlineDoctorForm();
    setNewDoctorName(doctorId ? "" : (apt.doctorName || ""));
    setAptDate(apt.date);
    setAptTime(apt.time?.trim() ? apt.time : "");
    setAptNotes(apt.notes ?? "");
    setRepeatOption("none");
    setShowTimePicker(false);
    setShowDatePicker(false);
    setShowAptModal(true);
  }, [doctors]);

  const openDetailEdit = useCallback((appointment: Appointment) => {
    setSimpleViewingApt(null);
    setActionAppointment(null);
    // Simple View: reuse the guided flow for edit (review-first). Full Mode keeps the detailed form.
    if (modeUI.isSimpleMode) {
      setGuidedEditingId(appointment.id);
      setGuidedInitialDraft(draftFromAppointment(appointment, doctors));
      setGuidedInitialStep("review");
      setGuidedInitialOwner(appointment.entryOwner ?? "self");
      setShowGuidedAdd(true);
      return;
    }
    void handleEditApt(appointment);
  }, [doctors, handleEditApt, modeUI.isSimpleMode]);

  const handleUpdateApt = async () => {
    if (!editingApt) return;
    const doc = selectedDoctorId ? appointmentDoctors.find((d) => d.id === selectedDoctorId) : null;
    const freeTextName = newDoctorName.trim() || editingApt.doctorName;
    if ((!doc && !freeTextName) || !aptDate.trim() || !aptTime.trim()) return;
    const updates: Partial<Appointment> = {
      doctor_id: doc?.id,
      doctorName: doc?.name ?? freeTextName,
      specialty: doc?.specialty ?? editingApt.specialty ?? "",
      date: aptDate.trim(),
      time: aptTime.trim(),
      // Keep appointment-specific location; only fall back to doctor hospital when empty.
      location: editingApt.location?.trim() || doc?.hospital || "",
      notes: aptNotes.trim(),
      entryOwner: aptEntryOwner,
      arrivalInstructions: editingApt.arrivalInstructions,
      endTime: editingApt.endTime,
      source: editingApt.source,
      is_recurring: editingApt.is_recurring,
      repeat_interval: editingApt.repeat_interval,
      repeat_unit: editingApt.repeat_unit,
      repeat_end_date: editingApt.repeat_end_date,
      parent_recurring_id: editingApt.parent_recurring_id,
      status: editingApt.status,
      monthlyReviewOccurred: editingApt.monthlyReviewOccurred,
      monthlyReviewOccurredAt: editingApt.monthlyReviewOccurredAt,
    };
    if (editMode === "one") {
      await appointmentStorage.update(editingApt.id, updates);
    } else {
      const parentId = editingApt.parent_recurring_id ?? editingApt.id;
      const toUpdate = appointments.filter((a) => a.id === editingApt.id || (a.parent_recurring_id === parentId && a.date >= editingApt.date));
      for (const a of toUpdate) {
        await appointmentStorage.update(a.id, { ...updates, date: a.date });
      }
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    resetAptForm();
    setShowAptModal(false);
    await syncWidgetSnapshot().catch(() => {});
    loadData();
  };

  const resetNoteForm = useCallback(() => {
    setNoteText("");
    setSelectedNoteAppointmentId(null);
    setSelectedNoteDoctorId(null);
    setShowNoteTargetPicker(false);
    setEditingNoteId(null);
  }, []);

  const openNoteModal = useCallback(() => {
    resetNoteForm();
    setShowNoteModal(true);
  }, [resetNoteForm]);

  const openEditNoteModal = useCallback((note: DoctorNote) => {
    setEditingNoteId(note.id);
    setNoteText(note.text);
    setSelectedNoteAppointmentId(note.appointmentId ?? null);
    setSelectedNoteDoctorId(note.appointmentId ? null : (note.doctorId ?? null));
    setShowNoteTargetPicker(false);
    setShowNoteModal(true);
  }, []);

  const handleAddNote = async () => {
    if (!noteText.trim()) return;
    if (!selectedNoteAppointment && !selectedNoteDoctor) return;
    const payload = {
      text: noteText.trim(),
      appointmentId: selectedNoteAppointment?.id,
      doctorId: selectedNoteAppointment?.doctor_id ?? selectedNoteDoctor?.id,
      doctorName: selectedNoteAppointment?.doctorName || selectedNoteDoctor?.name,
      appointmentDate: selectedNoteAppointment?.date,
      appointmentTime: selectedNoteAppointment?.time,
    };
    const savedNote = editingNoteId
      ? await doctorNoteStorage.update(editingNoteId, payload)
      : await doctorNoteStorage.save(payload);
    if (!savedNote) return;
    await updateAppIconBadgeCount();
    await maybePromptForCycleTracking({ text: savedNote.text, source: "doctor-note" });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setNotes((prev) => {
      if (editingNoteId) {
        return prev.map((note) => note.id === savedNote.id ? savedNote : note);
      }
      return [savedNote, ...prev];
    });
    resetNoteForm();
    setShowNoteModal(false);
  };

  const handleToggleTalkedAbout = async (note: DoctorNote) => {
    const talkedAbout = !note.talkedAbout;
    const updatedNote = await doctorNoteStorage.update(note.id, {
      talkedAbout,
      talkedAboutAt: talkedAbout ? new Date().toISOString() : undefined,
    });
    if (!updatedNote) return;
    await updateAppIconBadgeCount();
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setNotes((prev) => prev.map((item) => item.id === note.id ? updatedNote : item));
  };

  const handleDeleteNote = async (note: DoctorNote) => {
    if (Platform.OS === "web") {
      await doctorNoteStorage.delete(note.id);
      await updateAppIconBadgeCount();
      setNotes((prev) => prev.filter((item) => item.id !== note.id));
      return;
    }
    Alert.alert("Delete", "Remove this note?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          await doctorNoteStorage.delete(note.id);
          await updateAppIconBadgeCount();
          setNotes((prev) => prev.filter((item) => item.id !== note.id));
        },
      },
    ]);
  };

  // Isolate badge counting so we can later switch from total notes to unread notes
  // or appointment-specific notes without touching the tab UI.
  const getDoctorNotesBadgeCount = useCallback(() => notes.filter((note) => !note.talkedAbout).length, [notes]);
  const doctorNotesBadgeCount = getDoctorNotesBadgeCount();
  const doctorNotesBadgeLabel = doctorNotesBadgeCount > 9 ? "9+" : String(doctorNotesBadgeCount);
  const selectedNoteTargetLabel = selectedNoteAppointment
    ? `${selectedNoteAppointment.doctorName} • ${formatSimpleAppointmentWhen(selectedNoteAppointment, today)}`
    : selectedNoteDoctor
      ? `${selectedNoteDoctor.name}${selectedNoteDoctor.specialty ? ` • ${selectedNoteDoctor.specialty}` : ""}`
      : "Choose appointment or doctor";
  const canSaveDoctorNote = !!noteText.trim() && (!!selectedNoteAppointment || !!selectedNoteDoctor);

  const selectedApts = useMemo(() => appointments.filter((a) => a.date === selectedDate), [appointments, selectedDate]);
  const todayApts = useMemo(() => appointments.filter((a) => a.date === today && (a.status === undefined || a.status === "completed")), [appointments, today]);
  const currentMonthPrefix = today.slice(0, 7);
  const upcoming = useMemo(() => {
    // Active appointments from today forward stay in Upcoming through end of day
    // (including later-than-now starts and earlier-today visits not yet completed/cancelled).
    return appointments
      .filter((a) => a.status === undefined)
      .filter((a) => a.date >= today)
      .sort((a, b) => {
        const aT = new Date(`${a.date}T${(a.time || "00:00").trim()}:00`).getTime();
        const bT = new Date(`${b.date}T${(b.time || "00:00").trim()}:00`).getTime();
        return (Number.isFinite(aT) ? aT : 0) - (Number.isFinite(bT) ? bT : 0);
      });
  }, [appointments, today]);
  const pastAppointments = useMemo(() => {
    const upcomingIds = new Set(upcoming.map((a) => a.id));
    return appointments
      .filter((a) => !upcomingIds.has(a.id))
      .filter((a) => a.date < today || a.status === "completed" || a.status === "cancelled" || a.status === "rescheduled")
      .sort((a, b) => {
        const aT = new Date(`${a.date}T${(a.time || "00:00").trim()}:00`).getTime();
        const bT = new Date(`${b.date}T${(b.time || "00:00").trim()}:00`).getTime();
        return (Number.isFinite(bT) ? bT : 0) - (Number.isFinite(aT) ? aT : 0);
      });
  }, [appointments, today, upcoming]);
  const overlapHints = useMemo(() => detectAppointmentOverlaps(appointments), [appointments]);
  const getRecurringParentId = useCallback((appointment: Appointment) => {
    return appointment.parent_recurring_id ?? (appointment.is_recurring ? appointment.id : null);
  }, []);
  const isRecurringApt = useCallback((appointment: Appointment) => !!getRecurringParentId(appointment), [getRecurringParentId]);

  const handleDeleteRecurringSeries = useCallback((appointment: Appointment) => {
    const parentId = getRecurringParentId(appointment);
    if (!parentId) return;
    const seriesCount = appointments.filter((a) => a.id === parentId || a.parent_recurring_id === parentId).length;
    const doDelete = async () => {
      setSimpleViewingApt(null);
      setActionAppointment(null);
      await appointmentStorage.deleteRecurringSeries(parentId);
      await syncWidgetSnapshot().catch(() => {});
      await updateAppIconBadgeCount();
      await loadData();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    };
    if (Platform.OS === "web") {
      void doDelete();
      return;
    }
    Alert.alert(
      "Delete repeating appointments?",
      `This removes ${seriesCount} appointment${seriesCount === 1 ? "" : "s"} in this series.`,
      [
        { text: "Keep", style: "cancel" },
        { text: "Delete series", style: "destructive", onPress: () => { void doDelete(); } },
      ]
    );
  }, [appointments, getRecurringParentId, loadData]);

  useEffect(() => {
    let cancelled = false;
    const travelSource = tab === "upcoming" ? upcoming : [...todayApts, ...selectedApts, ...upcoming.slice(0, 3)];
    const visibleAppointments = travelSource
      .filter((appointment, index, list) => list.findIndex((item) => item.id === appointment.id) === index)
      .filter((appointment) => !!(appointment.location?.trim() || findDoctorForAppointment(appointment)?.address?.trim() || findDoctorForAppointment(appointment)?.hospital?.trim()));

    if (!visibleAppointments.length) return () => { cancelled = true; };

    const loadTravelEstimates = async () => {
      const next: Record<string, string> = {};
      for (const appointment of visibleAppointments) {
        const estimate = await getAppointmentTravelEstimate(appointment, findDoctorForAppointment(appointment));
        if (estimate) next[appointment.id] = estimate;
        if (cancelled) return;
      }
      setAppointmentTravelText((current) => ({ ...current, ...next }));
    };

    void loadTravelEstimates();
    return () => {
      cancelled = true;
    };
  }, [findDoctorForAppointment, selectedApts, tab, todayApts, upcoming]);

  const markAppointmentStatus = useCallback(async (apt: Appointment, status: "completed" | "rescheduled" | "cancelled") => {
    await appointmentStorage.update(apt.id, { status });
    await syncWidgetSnapshot().catch(() => {});
    await updateAppIconBadgeCount();
    loadData();
  }, [loadData]);

  const handleCompleteToday = useCallback(async (apt: Appointment) => {
    await markAppointmentStatus(apt, "completed");
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [markAppointmentStatus]);

  const openRescheduleFor = useCallback((apt: Appointment) => {
    setSimpleViewingApt(null);
    setActionAppointment(null);
    setRescheduleApt(apt);
    setRescheduleDate(apt.date || today);
    setRescheduleTime(apt.time || "09:00");
    setShowRescheduleDatePicker(false);
    setShowRescheduleTimePicker(false);
    setShowRescheduleModal(true);
  }, [today]);

  const handleCancelAppointment = useCallback((apt: Appointment) => {
    const doCancel = async () => {
      setSimpleViewingApt(null);
      setActionAppointment(null);
      await markAppointmentStatus(apt, "cancelled");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    };
    if (Platform.OS === "web") {
      void doCancel();
      return;
    }
    Alert.alert("Cancel appointment?", `${apt.doctorName} will be marked as cancelled.`, [
      { text: "Keep", style: "cancel" },
      { text: "Cancel appointment", style: "destructive", onPress: () => { void doCancel(); } },
    ]);
  }, [markAppointmentStatus]);

  const handleRescheduleConfirm = useCallback(async () => {
    if (!rescheduleApt || !rescheduleDate.trim()) return;
    const newDate = rescheduleDate.trim();
    const newTime = rescheduleTime.trim() || "09:00";
    const base: Omit<Appointment, "id"> = {
      doctor_id: rescheduleApt.doctor_id,
      doctorName: rescheduleApt.doctorName,
      specialty: rescheduleApt.specialty,
      date: newDate,
      time: newTime,
      location: rescheduleApt.location ?? "",
      notes: rescheduleApt.notes ?? "",
      entryOwner: rescheduleApt.entryOwner ?? "self",
    };
    await appointmentStorage.save(base);
    await markAppointmentStatus(rescheduleApt, "rescheduled");
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setShowRescheduleModal(false);
    setRescheduleApt(null);
    setRescheduleDate("");
    setRescheduleTime("");
    setShowRescheduleDatePicker(false);
    setShowRescheduleTimePicker(false);
    await syncWidgetSnapshot().catch(() => {});
    loadData();
  }, [rescheduleApt, rescheduleDate, rescheduleTime, markAppointmentStatus, loadData]);

  const overdueApts = useMemo(
    () => appointments.filter((a) => a.date < today && a.status === undefined),
    [appointments, today]
  );
  const firstOverdueApt = overdueApts[0] ?? null;
  useEffect(() => {
    if (!firstOverdueApt || showRescheduleModal) return;
    const apt = firstOverdueApt;
    const title = "Past appointment";
    const message = `${apt.doctorName}${apt.specialty ? ` (${apt.specialty})` : ""} on ${formatDate(apt.date)} was not marked.`;
    Alert.alert(title, message, [
      { text: "Completed", onPress: () => { markAppointmentStatus(apt, "completed"); } },
      { text: "Rescheduled", onPress: () => { openRescheduleFor(apt); } },
      { text: "Cancelled", onPress: () => { markAppointmentStatus(apt, "cancelled"); } },
    ]);
  }, [firstOverdueApt, showRescheduleModal, markAppointmentStatus, openRescheduleFor]);

  if (modeUI.isSimpleMode) {
    return (
      <View style={styles.container}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={[styles.content, styles.simpleAppointmentsContent, {
            paddingTop: isWide ? 28 : (Platform.OS === "web" ? 40 : insets.top + 24),
            paddingBottom: isWide ? 40 : (Platform.OS === "web" ? 118 : insets.bottom + 100),
          }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.simpleAppointmentsHeader}>
            <Text style={styles.title} accessibilityRole="header">Visits</Text>
            <Pressable
              style={({ pressed }) => [styles.addBtn, { opacity: pressed ? 0.8 : 1, minWidth: 44, minHeight: 44, paddingHorizontal: 12, flexDirection: "row", gap: 4, alignItems: "center" }]}
              onPress={() => openGuidedAddAppointment()}
              accessibilityRole="button"
              accessibilityLabel={PLAIN.actions.addAppointment}
            >
              <Ionicons name="add" size={20} color="#fff" />
              <Text style={{ color: "#fff", fontWeight: "800", fontSize: 14 }}>Add</Text>
            </Pressable>
          </View>

          <View style={[styles.simpleAppointmentsCard, simpleNextAppointment?.date === today && styles.simpleAppointmentsCardToday]}>
            <Text style={styles.simpleAppointmentsCardLabel}>Next visit</Text>
            {simpleNextAppointment ? (
              <>
                {simpleNextAppointment.date === today ? (
                  <View style={styles.simpleAppointmentsTodayBadge}>
                    <Text style={styles.simpleAppointmentsTodayBadgeText}>Today</Text>
                  </View>
                ) : null}
                <Text style={styles.simpleAppointmentsDoctor}>{simpleNextAppointment.doctorName}</Text>
                <Text style={styles.simpleAppointmentsWhen}>{formatSimpleAppointmentWhen(simpleNextAppointment, today)}</Text>
                <Text style={styles.simpleAppointmentsPerson}>For {getOwnerLabel(simpleNextAppointment.entryOwner)}</Text>
                <View style={{ flexDirection: "row", gap: 10, marginTop: 4 }}>
                  <Pressable
                    style={({ pressed }) => [styles.simpleAppointmentsSecondaryButton, { flex: 1 }, pressed && styles.simpleAppointmentsSecondaryButtonPressed]}
                    onPress={() => setSimpleViewingApt(simpleNextAppointment)}
                    accessibilityRole="button"
                    accessibilityLabel="View next visit"
                  >
                    <Text style={styles.simpleAppointmentsSecondaryButtonText}>View</Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [styles.simpleAppointmentsSecondaryButton, { flex: 1 }, pressed && styles.simpleAppointmentsSecondaryButtonPressed]}
                    onPress={() => openDetailEdit(simpleNextAppointment)}
                    accessibilityRole="button"
                    accessibilityLabel="Edit next visit"
                  >
                    <Text style={styles.simpleAppointmentsSecondaryButtonText}>Edit</Text>
                  </Pressable>
                </View>
              </>
            ) : (
              <>
                <Text style={styles.simpleAppointmentsEmptyTitle}>No visits scheduled</Text>
                <Text style={styles.simpleAppointmentsPerson}>Tap Add to schedule your next visit.</Text>
              </>
            )}
          </View>

          {simpleMoreUpcomingAppointments.length > 0 ? (
            <View style={styles.simpleAppointmentsListSection}>
              <Text style={styles.simpleAppointmentsSectionTitle}>Upcoming visits</Text>
              {simpleMoreUpcomingAppointments.map((appointment) => (
                <View key={appointment.id} style={styles.simpleAppointmentsListCard}>
                  <Pressable
                    style={({ pressed }) => [
                      { flex: 1, flexDirection: "row", alignItems: "center", minHeight: 44 },
                      pressed && styles.simpleAppointmentsSecondaryButtonPressed,
                    ]}
                    onPress={() => setSimpleViewingApt(appointment)}
                    accessibilityRole="button"
                    accessibilityLabel={`View visit with ${appointment.doctorName}`}
                    accessibilityHint="Opens details so you can edit or manage this visit"
                  >
                    <View style={styles.simpleAppointmentsListTextWrap}>
                      <Text style={styles.simpleAppointmentsListDoctor}>{appointment.doctorName}</Text>
                      <Text style={styles.simpleAppointmentsListWhen}>{formatSimpleAppointmentWhen(appointment, today)}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={C.textTertiary} />
                  </Pressable>
                  <Pressable
                    style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 }}
                    onPress={() => openDetailEdit(appointment)}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit visit with ${appointment.doctorName}`}
                  >
                    <Text style={{ color: C.tint, fontWeight: "800", fontSize: 14 }}>Edit</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}

          <ExpandableSection title="Other ways to add" summary="Calendar import and scanning">
            <SimplePrimaryButton
              label="Import from Apple Calendar"
              onPress={() => setShowCalendarImportModal(true)}
              variant="secondary"
            />
            {featureFlags.documentScannerEnabled ? (
              <SimplePrimaryButton
                label="Scan an appointment card"
                onPress={() => setShowVisualScanModal(true)}
                variant="secondary"
              />
            ) : null}
          </ExpandableSection>
        </ScrollView>

        <Modal visible={showSimpleAptModal} transparent animationType="fade">
          <View style={styles.overlay}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => { setShowSimpleAptModal(false); resetSimpleAppointmentForm(); }} accessibilityLabel="Close appointment form" />
            <View style={styles.modal}>
              <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <Text style={styles.modalTitle}>{editingApt ? "Edit Appointment" : "Add Appointment"}</Text>
                <View style={styles.simpleStepDots}>
                  {[1, 2, 3, 4].map((step) => (
                    <View key={step} style={[styles.simpleStepDot, simpleStep === step && styles.simpleStepDotActive]} />
                  ))}
                </View>

                {simpleStep === 1 ? (
                  <>
                    <Text style={styles.simpleStepTitle}>Who is this for?</Text>
                    <View style={styles.simpleOwnerStack}>
                      {ownerOptions.map((option) => (
                        <Pressable
                          key={option.value}
                          style={[styles.simpleOwnerButton, simpleEntryOwner === option.value && styles.simpleOwnerButtonActive]}
                          onPress={() => {
                            setSimpleEntryOwner(option.value);
                            void Haptics.selectionAsync().catch(() => {});
                          }}
                        >
                          <Text style={[styles.simpleOwnerButtonText, simpleEntryOwner === option.value && styles.simpleOwnerButtonTextActive]}>
                            {option.label}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </>
                ) : simpleStep === 2 ? (
                  <>
                    <Text style={styles.simpleStepTitle}>Who is the appointment with?</Text>
                    <TextInput
                      style={[styles.input, styles.simpleAppointmentsInput]}
                      placeholder="Doctor name"
                      placeholderTextColor={C.textTertiary}
                      value={simpleDoctorName}
                      onChangeText={setSimpleDoctorName}
                      autoCorrect={false}
                    />
                  </>
                ) : simpleStep === 3 ? (
                  <>
                    <Text style={styles.simpleStepTitle}>When is it?</Text>
                    <Pressable
                      style={styles.simplePickerButton}
                      onPress={() => {
                        setShowSimpleDatePicker((current) => !current);
                        setShowSimpleTimePicker(false);
                      }}
                    >
                      <Text style={styles.simplePickerLabel}>Pick Date</Text>
                      <Text style={styles.simplePickerValue}>{formatDate(simpleDate)}</Text>
                    </Pressable>
                    {showSimpleDatePicker ? (
                      <View style={styles.simpleInlinePicker}>
                        <DateTimePicker
                          value={dateStringToDate(simpleDate)}
                          mode="date"
                          display={Platform.OS === "ios" ? "inline" : "default"}
                          onChange={(_, selected) => {
                            if (selected) setSimpleDate(dateStringFromParts(selected.getFullYear(), selected.getMonth(), selected.getDate()));
                            if (Platform.OS !== "ios") setShowSimpleDatePicker(false);
                          }}
                        />
                      </View>
                    ) : null}
                    <Pressable
                      style={styles.simplePickerButton}
                      onPress={() => {
                        setShowSimpleTimePicker((current) => !current);
                        setShowSimpleDatePicker(false);
                      }}
                    >
                      <Text style={styles.simplePickerLabel}>Pick Time</Text>
                      <Text style={styles.simplePickerValue}>{formatTime12h(simpleTime)}</Text>
                    </Pressable>
                    {showSimpleTimePicker ? (
                      <View style={styles.simpleInlinePicker}>
                        <DateTimePicker
                          value={reminderTimeToDate(simpleTime)}
                          mode="time"
                          display={Platform.OS === "ios" ? "spinner" : "default"}
                          onChange={(_, selected) => {
                            if (selected) setSimpleTime(dateToReminderTime(selected));
                            if (Platform.OS !== "ios") setShowSimpleTimePicker(false);
                          }}
                        />
                      </View>
                    ) : null}
                  </>
                ) : (
                  <>
                    <Text style={styles.simpleStepTitle}>You&apos;re all set</Text>
                    <View style={styles.simpleAppointmentsReviewCard}>
                      <Text style={styles.simpleAppointmentsReviewDoctor}>{simpleDoctorName.trim() || "Doctor name"}</Text>
                      <Text style={styles.simpleAppointmentsReviewWhen}>
                        {formatSimpleAppointmentWhen({ date: simpleDate, time: simpleTime }, today)}
                      </Text>
                      <Text style={styles.simpleAppointmentsReviewPerson}>For {getOwnerLabel(simpleEntryOwner)}</Text>
                    </View>
                  </>
                )}

                <View style={styles.modalActions}>
                  <Pressable
                    style={styles.cancelBtn}
                    onPress={() => {
                      if (simpleStep === 1) {
                        setShowSimpleAptModal(false);
                        resetSimpleAppointmentForm();
                      } else {
                        setSimpleStep((prev) => (prev - 1) as 1 | 2 | 3 | 4);
                      }
                    }}
                  >
                    <Text style={styles.cancelText}>{simpleStep === 1 ? PLAIN.actions.cancel : PLAIN.actions.back}</Text>
                  </Pressable>
                  {simpleStep < 4 ? (
                    <Pressable
                      style={[
                        styles.confirmBtn,
                        ((simpleStep === 1 && !canAdvanceSimpleStepOne) ||
                          (simpleStep === 2 && !canAdvanceSimpleStepTwo) ||
                          (simpleStep === 3 && !canAdvanceSimpleStepThree)) && { opacity: 0.5 },
                      ]}
                      disabled={
                        (simpleStep === 1 && !canAdvanceSimpleStepOne) ||
                        (simpleStep === 2 && !canAdvanceSimpleStepTwo) ||
                        (simpleStep === 3 && !canAdvanceSimpleStepThree)
                      }
                      onPress={() => setSimpleStep((prev) => (prev + 1) as 1 | 2 | 3 | 4)}
                    >
                      <Text style={styles.confirmText}>{PLAIN.actions.continue}</Text>
                    </Pressable>
                  ) : (
                    <Pressable style={styles.confirmBtn} onPress={handleSimpleSaveAppointment}>
                      <Text style={styles.confirmText}>{PLAIN.actions.save}</Text>
                    </Pressable>
                  )}
                </View>
              </ScrollView>
            </View>
          </View>
        </Modal>

        <AppointmentDetailModal
          visible={!!simpleViewingApt}
          appointment={simpleViewingApt}
          doctor={detailDoctor}
          colors={C}
          styles={styles}
          today={today}
          ownerLabel={simpleViewingApt ? getOwnerLabel(simpleViewingApt.entryOwner) : "You"}
          travelText={simpleViewingApt ? appointmentTravelText[simpleViewingApt.id] : null}
          overlapHint={simpleViewingApt ? overlapHints.get(simpleViewingApt.id) : null}
          onClose={() => setSimpleViewingApt(null)}
          onEdit={openDetailEdit}
          onReschedule={openRescheduleFor}
          onCancel={handleCancelAppointment}
          onDeleteSeries={simpleViewingApt && isRecurringApt(simpleViewingApt) ? handleDeleteRecurringSeries : undefined}
          onMarkDone={handleSimpleMarkDone}
        />

        <AddAppointmentGuidedFlow
          visible={showGuidedAdd}
          initialOwner={guidedInitialOwner}
          initialDraft={guidedInitialDraft}
          initialStep={guidedInitialStep}
          editingAppointmentId={guidedEditingId}
          isCaregiver={isCaregiver}
          caredForName={profile.caredForName?.trim()}
          doctors={doctors}
          scanEnabled={featureFlags.documentScannerEnabled}
          calendarImportEnabled
          onRequestScan={() => {
            setShowGuidedAdd(false);
            setShowVisualScanModal(true);
          }}
          onRequestCalendarImport={() => {
            setShowGuidedAdd(false);
            setShowCalendarImportModal(true);
          }}
          onClose={() => {
            setShowGuidedAdd(false);
            setGuidedInitialDraft(null);
            setGuidedInitialStep(undefined);
            setGuidedEditingId(null);
          }}
          onSaved={(apt, options) => {
            void loadData();
            if (apt.date) setSelectedDate(apt.date);
            if (options.addAnother) {
              setGuidedEditingId(null);
              setGuidedInitialDraft(null);
              setGuidedInitialStep(undefined);
              setShowGuidedAdd(true);
              return;
            }
            setShowGuidedAdd(false);
            setGuidedInitialDraft(null);
            setGuidedInitialStep(undefined);
            setGuidedEditingId(null);
            if (options.openDetails && !modeUI.isSimpleMode) {
              void handleEditApt(apt);
              return;
            }
            onSimpleSaveComplete?.();
          }}
          onDoctorsChanged={setDoctors}
        />

        <AppleCalendarImportModal
          visible={showCalendarImportModal}
          onClose={() => setShowCalendarImportModal(false)}
          onImported={handleCalendarImported}
        />

        <VisualScanImportModal
          visible={showVisualScanModal}
          initialType="appointment"
          onClose={() => setShowVisualScanModal(false)}
          onAppointmentDraft={(fields) => {
            setShowVisualScanModal(false);
            setGuidedInitialDraft(
              draftFromImport({
                doctorName: fields.doctorName,
                date: fields.date,
                time: fields.time,
                location: fields.location,
                notes: fields.notes,
                entryOwner: guidedInitialOwner ?? "self",
                source: "scan",
              }),
            );
            setGuidedInitialStep("review");
            setShowGuidedAdd(true);
          }}
          onSaved={(_, id) => {
            setShowVisualScanModal(false);
            void loadData();
            if (id) {
              setTimeout(() => {
                const saved = appointments.find((appointment) => appointment.id === id);
                if (saved) setSimpleViewingApt(saved);
              }, 250);
            }
          }}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.content, {
        paddingTop: isWide ? 28 : (Platform.OS === "web" ? 40 : 14),
        paddingBottom: isWide ? 40 : (Platform.OS === "web" ? 118 : insets.bottom + 100),
      }]} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Text style={styles.title}>Appointments</Text>
          <View style={styles.headerActions}>
            {tab === "notes" || featureFlags.documentScannerEnabled ? (
              <Pressable
                style={({ pressed }) => [styles.importBtn, { opacity: pressed ? 0.8 : 1 }]}
                onPress={() => setShowVisualScanModal(true)}
                accessibilityRole="button"
                accessibilityLabel={tab === "notes" ? "Scan lab results" : "Scan appointment card"}
                hitSlop={{ top: 2, bottom: 2, left: 2, right: 2 }}
              >
                <Ionicons name="scan-outline" size={19} color={C.text} />
              </Pressable>
            ) : null}
            {tab === "calendar" || tab === "upcoming" ? (
              <Pressable
                style={({ pressed }) => [styles.importBtn, { opacity: pressed ? 0.8 : 1 }]}
                onPress={() => setShowCalendarImportModal(true)}
                accessibilityRole="button"
                accessibilityLabel="Import from Apple Calendar"
                hitSlop={{ top: 2, bottom: 2, left: 2, right: 2 }}
              >
                <Ionicons name="download-outline" size={19} color={C.text} />
              </Pressable>
            ) : null}
            <Pressable
              style={({ pressed }) => [styles.addBtn, { opacity: pressed ? 0.8 : 1 }]}
              onPress={() => {
                if (tab === "notes") {
                  openNoteModal();
                } else {
                  openGuidedAddAppointment();
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={tab === "notes" ? "Add doctor note" : "Add appointment"}
              hitSlop={{ top: 2, bottom: 2, left: 2, right: 2 }}
            >
              <Ionicons name="add" size={20} color="#fff" />
            </Pressable>
          </View>
        </View>

        <View style={styles.tabRow}>
          <Pressable style={[styles.tabBtn, tab === "calendar" && styles.tabBtnActive]} onPress={() => setTab("calendar")} accessibilityRole="button" accessibilityLabel="Calendar" accessibilityState={{ selected: tab === "calendar" }}>
            <Text style={[styles.tabText, tab === "calendar" && styles.tabTextActive]}>Calendar</Text>
          </Pressable>
          <Pressable style={[styles.tabBtn, tab === "upcoming" && styles.tabBtnActive]} onPress={() => setTab("upcoming")} accessibilityRole="button" accessibilityLabel="Upcoming" accessibilityState={{ selected: tab === "upcoming" }}>
            <Text style={[styles.tabText, tab === "upcoming" && styles.tabTextActive]}>Upcoming</Text>
          </Pressable>
          <Pressable style={[styles.tabBtn, tab === "notes" && styles.tabBtnActive]} onPress={() => setTab("notes")} accessibilityRole="button" accessibilityLabel="Doctor Notes" accessibilityState={{ selected: tab === "notes" }}>
            <Text style={[styles.tabText, tab === "notes" && styles.tabTextActive]}>Notes</Text>
            {doctorNotesBadgeCount > 0 ? (
              <View style={styles.tabBadge}>
                <Text style={styles.tabBadgeText}>{doctorNotesBadgeLabel}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>

        {tab === "calendar" ? (
          <View style={isWide ? styles.calLayout : undefined}>
            <View style={isWide ? { flex: 1, marginRight: 16 } : undefined}>
              <CalendarView
                appointments={appointments}
                selectedDate={selectedDate}
                onSelectDate={selectCalendarDate}
                onJumpToToday={() => setSelectedDate(today)}
                calStyles={calStyles}
                colors={C}
              />
              {appointments.length === 0 && (
                <View style={styles.empty}>
                  <Ionicons name="calendar-outline" size={40} color={C.textTertiary} />
                  <Text style={styles.emptyTitle}>No appointments scheduled</Text>
                  <Text style={styles.emptyDesc}>Tap + to add an appointment</Text>
                </View>
              )}
              {todayApts.length > 0 && (
                <View style={{ marginTop: 16 }}>
                  <Text style={styles.sectionLabel}>Today</Text>
                  {todayApts.map((apt) => (
                    <AppointmentListCard
                      key={apt.id}
                      appointment={apt}
                      colors={C}
                      styles={styles}
                      isCaregiver={isCaregiver}
                      ownerLabel={getOwnerLabel(apt.entryOwner)}
                      travelText={appointmentTravelText[apt.id]}
                      overlapHint={overlapHints.get(apt.id)}
                      showCompleteButton
                      showTimeMeta
                      onPress={() => openAppointmentDetail(apt)}
                      onComplete={() => handleCompleteToday(apt)}
                      onOptions={() => openAppointmentActions(apt)}
                    />
                  ))}
                </View>
              )}
            </View>
            <View style={isWide ? { flex: 1 } : undefined}>
              {selectedDate !== today && selectedApts.length > 0 ? (
                <View>
                  <Text style={styles.sectionLabel}>{formatDate(selectedDate)}</Text>
                  {selectedApts.map((apt) => (
                    <AppointmentListCard
                      key={apt.id}
                      appointment={apt}
                      colors={C}
                      styles={styles}
                      isCaregiver={isCaregiver}
                      ownerLabel={getOwnerLabel(apt.entryOwner)}
                      travelText={appointmentTravelText[apt.id]}
                      overlapHint={overlapHints.get(apt.id)}
                      recurrenceLabel={getRecurrenceLabel(apt, appointments)}
                      showTimeMeta
                      onPress={() => openAppointmentDetail(apt)}
                      onOptions={() => openAppointmentActions(apt)}
                    />
                  ))}
                </View>
              ) : selectedDate !== today ? (
                <View style={styles.noAptForDate}>
                  <Text style={styles.noAptText}>No appointments on {formatDate(selectedDate)}</Text>
                </View>
              ) : null}

              {upcoming.length > 0 && (
                <Pressable
                  style={styles.upcomingTeaser}
                  onPress={() => setTab("upcoming")}
                  accessibilityRole="button"
                  accessibilityLabel={`See all ${upcoming.length} upcoming appointments`}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.upcomingTeaserTitle}>Upcoming</Text>
                    <Text style={styles.upcomingTeaserMeta} numberOfLines={1}>
                      {upcoming[0].doctorName || "Appointment"}
                      {upcoming[0].time?.trim() ? ` · ${formatTime12h(upcoming[0].time)}` : ""}
                      {upcoming.length > 1 ? ` · +${upcoming.length - 1} more` : ""}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={C.textSecondary} />
                </Pressable>
              )}
            </View>
          </View>
        ) : tab === "upcoming" ? (
          <>
            {upcoming.length === 0 ? (
              <View style={styles.empty}>
                <Ionicons name="calendar-outline" size={40} color={C.textTertiary} />
                <Text style={styles.emptyTitle}>No upcoming appointments</Text>
                <Text style={styles.emptyDesc}>Tap + to schedule your next visit</Text>
              </View>
            ) : (
              <View>
                <Text style={styles.sectionLabel}>
                  {upcoming.length} upcoming
                </Text>
                {upcoming.map((apt) => (
                  <AppointmentListCard
                    key={apt.id}
                    appointment={apt}
                    colors={C}
                    styles={styles}
                    isCaregiver={isCaregiver}
                    ownerLabel={getOwnerLabel(apt.entryOwner)}
                    travelText={appointmentTravelText[apt.id]}
                    overlapHint={overlapHints.get(apt.id)}
                    recurrenceLabel={getRecurrenceLabel(apt, appointments)}
                    showMonthInBadge
                    onPress={() => openAppointmentDetail(apt)}
                    onLongPress={() => openAppointmentActions(apt)}
                    onOptions={() => openAppointmentActions(apt)}
                  />
                ))}
              </View>
            )}

            {pastAppointments.length > 0 && (
              <View style={{ marginTop: 20 }}>
                <Pressable
                  style={styles.pastToggle}
                  onPress={() => setShowPastAppointments((prev) => !prev)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showPastAppointments }}
                  accessibilityLabel={showPastAppointments ? "Hide past appointments" : "Show past appointments"}
                >
                  <Text style={styles.sectionLabel}>
                    Past & cancelled ({pastAppointments.length})
                  </Text>
                  <Ionicons
                    name={showPastAppointments ? "chevron-up" : "chevron-down"}
                    size={16}
                    color={C.textSecondary}
                  />
                </Pressable>
                {showPastAppointments
                  ? pastAppointments.slice(0, 20).map((apt) => (
                      <AppointmentListCard
                        key={apt.id}
                        appointment={apt}
                        colors={C}
                        styles={styles}
                        isCaregiver={isCaregiver}
                        ownerLabel={getOwnerLabel(apt.entryOwner)}
                        recurrenceLabel={getRecurrenceLabel(apt, appointments)}
                        showMonthInBadge
                        onPress={() => openAppointmentDetail(apt)}
                        onLongPress={() => openAppointmentActions(apt)}
                        onOptions={() => openAppointmentActions(apt)}
                      />
                    ))
                  : null}
              </View>
            )}
          </>
        ) : (
          <>
            {notes.length === 0 && (
              <View style={styles.empty}>
                <Ionicons name="document-text-outline" size={40} color={C.textTertiary} />
                <Text style={styles.emptyTitle}>No doctor notes</Text>
                <Text style={styles.emptyDesc}>Write questions for your next visit</Text>
              </View>
            )}
            {notes.filter((note): note is DoctorNote => !!note && typeof note.text === "string").map((note, i) => (
              <View key={note.id} style={styles.noteCard}>
                <View style={styles.noteBullet}><Text style={styles.noteBulletNum}>{i + 1}</Text></View>
                <View style={styles.noteContent}>
                  <Text style={styles.noteTargetText}>
                    {note.doctorName || "Doctor note"}
                    {note.appointmentDate ? ` • ${formatDate(note.appointmentDate)}` : ""}
                    {note.appointmentTime ? ` • ${formatTime12h(note.appointmentTime)}` : ""}
                  </Text>
                  {note.talkedAbout ? <Text style={styles.noteStatus}>Discussed</Text> : null}
                  <Text style={[styles.noteText, note.talkedAbout && styles.noteTextDone]}>{note.text}</Text>
                  <Pressable
                    style={[styles.noteAiButton, noteSummaryLoadingId === note.id && styles.aiButtonDisabled]}
                    onPress={() => handleSummarizeNote(note)}
                    disabled={noteSummaryLoadingId === note.id}
                    accessibilityRole="button"
                    accessibilityLabel="Summarize doctor note"
                  >
                    <Ionicons name="sparkles-outline" size={14} color={C.purple} />
                    <Text style={styles.noteAiButtonText}>{noteSummaryLoadingId === note.id ? "Summarizing..." : "Summarize note"}</Text>
                  </Pressable>
                  {!!noteSummaryErrors[note.id] && <Text style={styles.aiErrorText}>{noteSummaryErrors[note.id]}</Text>}
                  {noteSummaries[note.id] ? (
                    <View style={styles.noteSummaryCard}>
                      {[
                        ["Key Findings", noteSummaries[note.id].keyFindings],
                        ["Next Steps", noteSummaries[note.id].nextSteps],
                        ["Medications Mentioned", noteSummaries[note.id].medicationsMentioned],
                        ["Follow-ups", noteSummaries[note.id].followUps],
                      ].map(([label, items]) => (
                        <View key={label as string} style={styles.noteSummarySection}>
                          <Text style={styles.noteSummaryTitle}>{label as string}</Text>
                          {(items as string[]).length > 0 ? (items as string[]).map((item) => (
                            <View key={item} style={styles.aiBulletRow}>
                              <Text style={styles.aiBullet}>•</Text>
                              <Text style={styles.noteSummaryText}>{item}</Text>
                            </View>
                          )) : <Text style={styles.noteSummaryEmpty}>Nothing specific found.</Text>}
                        </View>
                      ))}
                    </View>
                  ) : null}
                  <Pressable
                    style={[styles.noteActionButton, note.talkedAbout && styles.noteActionButtonDone]}
                    onPress={() => handleToggleTalkedAbout(note)}
                    accessibilityRole="button"
                    accessibilityLabel={note.talkedAbout ? "Mark note as not discussed" : "Mark note as talked about"}
                  >
                    <Text style={[styles.noteActionButtonText, note.talkedAbout && styles.noteActionButtonTextDone]}>
                      {note.talkedAbout ? "Talked About" : "Talked About This"}
                    </Text>
                  </Pressable>
                </View>
                <Pressable onPress={() => openEditNoteModal(note)} hitSlop={12} accessibilityRole="button" accessibilityLabel="Edit note">
                  <Ionicons name="pencil-outline" size={16} color={C.textSecondary} />
                </Pressable>
                <Pressable onPress={() => handleDeleteNote(note)} hitSlop={12} accessibilityRole="button" accessibilityLabel="Delete note"><Ionicons name="close-circle-outline" size={16} color={C.textTertiary} /></Pressable>
              </View>
            ))}
          </>
        )}
      </ScrollView>

      <Modal visible={showAptModal} transparent animationType="fade">
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 12 : 0}>
          <Pressable style={styles.overlay} onPress={() => { setShowAptModal(false); resetAptForm(); }} accessibilityLabel="Close">
            <Pressable style={styles.modal} onPress={() => {}}>
              <ScrollView
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
                contentContainerStyle={styles.modalScrollContent}
              >
              <Text style={styles.modalTitle}>{editingApt ? "Edit Appointment" : "New Appointment"}</Text>
              {isCaregiver && (
                <>
                  <Text style={styles.label}>Who is this appointment for?</Text>
                  <View style={styles.ownerRow}>
                    {ownerOptions.map((option) => (
                      <Pressable
                        key={option.value}
                        style={[styles.ownerChip, aptEntryOwner === option.value && styles.ownerChipActive]}
                        onPress={() => {
                          setAptEntryOwner(option.value);
                          setSelectedDoctorId(null);
                          Haptics.selectionAsync();
                        }}
                      >
                        <Text style={[styles.ownerChipText, aptEntryOwner === option.value && styles.ownerChipTextActive]}>
                          {option.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              )}
              <Text style={styles.label}>Doctor *</Text>
              <Pressable
                style={styles.doctorSelect}
                onPress={() => {
                  setShowDoctorPicker((prev) => !prev);
                  setShowInlineDoctorForm(false);
                }}
                accessibilityRole="button"
                accessibilityLabel={selectedDoctor ? `${selectedDoctor.name}${selectedDoctor.specialty ? `, ${selectedDoctor.specialty}` : ""}` : "Select doctor"}
              >
                <Text style={[styles.doctorSelectText, !selectedDoctor && { color: C.textTertiary }]}>
                  {selectedDoctor ? `${selectedDoctor.name}${selectedDoctor.specialty ? ` · ${selectedDoctor.specialty}` : ""}` : "Select doctor"}
                </Text>
                <Ionicons name="chevron-down" size={18} color={C.textSecondary} />
              </Pressable>
              {showDoctorPicker && (
                <View style={styles.dropdown}>
                  {appointmentDoctors.length > 0 ? (
                    <ScrollView style={styles.pickerScroll} nestedScrollEnabled showsVerticalScrollIndicator={false}>
                      {appointmentDoctors.map((d) => (
                        <Pressable
                          key={d.id}
                          style={[styles.dropdownRow, selectedDoctorId === d.id && styles.dropdownRowSelected]}
                          onPress={() => {
                            setSelectedDoctorId(d.id);
                            setShowDoctorPicker(false);
                            Haptics.selectionAsync();
                          }}
                        >
                          <Text style={styles.dropdownText}>{d.name}</Text>
                          {d.specialty ? <Text style={styles.dropdownSub}>{d.specialty}</Text> : null}
                          {d.hospital ? <Text style={styles.dropdownSub}>{d.hospital}</Text> : null}
                        </Pressable>
                      ))}
                    </ScrollView>
                  ) : (
                    <Text style={styles.emptyPickerText}>No doctors for {getOwnerLabel(aptEntryOwner)} yet. Add one below.</Text>
                  )}
                  <Pressable
                    style={styles.inlineAddDoctorBtn}
                    onPress={() => setShowInlineDoctorForm((prev) => !prev)}
                    accessibilityRole="button"
                    accessibilityLabel="Add doctor here"
                  >
                    <Ionicons name={showInlineDoctorForm ? "remove" : "add"} size={16} color={C.purple} />
                    <Text style={styles.inlineAddDoctorText}>{showInlineDoctorForm ? "Hide add doctor" : "Add doctor here"}</Text>
                  </Pressable>
                  {showInlineDoctorForm && (
                    <ScrollView
                      style={styles.inlineDoctorForm}
                      nestedScrollEnabled
                      showsVerticalScrollIndicator={false}
                      keyboardShouldPersistTaps="handled"
                    >
                      <Text style={styles.label}>Doctor name *</Text>
                      <TextInput style={styles.input} placeholder="e.g. Dr. Smith" placeholderTextColor={C.textTertiary} value={newDoctorName} onChangeText={setNewDoctorName} />
                      <Text style={styles.label}>Specialty</Text>
                      <TextInput style={styles.input} placeholder="e.g. Endocrinologist" placeholderTextColor={C.textTertiary} value={newDoctorSpecialty} onChangeText={setNewDoctorSpecialty} />
                      <Text style={styles.label}>Hospital</Text>
                      <TextInput style={styles.input} placeholder="e.g. Boston Medical Center" placeholderTextColor={C.textTertiary} value={newDoctorHospital} onChangeText={setNewDoctorHospital} />
                      <Text style={styles.label}>Phone</Text>
                      <TextInput style={styles.input} placeholder="e.g. (555) 123-4567" placeholderTextColor={C.textTertiary} value={newDoctorPhone} onChangeText={setNewDoctorPhone} keyboardType="phone-pad" />
                      <Text style={styles.label}>Address</Text>
                      <TextInput style={[styles.input, { minHeight: 60 }]} placeholder="Office address" placeholderTextColor={C.textTertiary} value={newDoctorAddress} onChangeText={setNewDoctorAddress} multiline />
                      <View style={styles.modalActions}>
                        <Pressable style={styles.cancelBtn} onPress={resetInlineDoctorForm}>
                          <Text style={styles.cancelText}>Cancel</Text>
                        </Pressable>
                        <Pressable style={[styles.confirmBtn, !newDoctorName.trim() && { opacity: 0.5 }]} onPress={handleAddDoctorInline} disabled={!newDoctorName.trim()}>
                          <Text style={styles.confirmText}>Save Doctor</Text>
                        </Pressable>
                      </View>
                    </ScrollView>
                  )}
                </View>
              )}
              <Text style={styles.label}>Specialty</Text>
              <View style={styles.readonlyField}>
                <Text style={[styles.readonlyFieldText, !selectedDoctor?.specialty && { color: C.textTertiary }]}>
                  {selectedDoctor?.specialty || "Will fill in after you pick a doctor"}
                </Text>
              </View>
              <View style={styles.fieldRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Date *</Text>
                  <Pressable
                    style={styles.inputButton}
                    onPress={() => {
                      setShowTimePicker(false);
                      setShowDatePicker((prev) => !prev);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Appointment date ${aptDate ? formatDate(aptDate) : "not selected"}`}
                  >
                    <Text style={[styles.inputButtonText, !aptDate && { color: C.textTertiary }]}>
                      {aptDate ? formatDate(aptDate) : "Select date"}
                    </Text>
                    <Ionicons name="calendar-outline" size={18} color={C.textSecondary} />
                  </Pressable>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Time</Text>
                  <Pressable
                    style={styles.inputButton}
                    onPress={() => {
                      setShowDatePicker(false);
                      setShowTimePicker((prev) => !prev);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Appointment time ${formatTime12h(aptTime || "09:00")}`}
                  >
                    <Text style={styles.inputButtonText}>{formatTime12h(aptTime || "09:00")}</Text>
                    <Ionicons name="time-outline" size={18} color={C.textSecondary} />
                  </Pressable>
                </View>
              </View>
              {showDatePicker && (
                <View style={styles.inlinePickerCard}>
                  <Text style={styles.inlinePickerTitle}>Appointment Date</Text>
                  <DateTimePicker
                    value={dateStringToDate(aptDate)}
                    mode="date"
                    display={Platform.OS === "ios" ? "inline" : "default"}
                    themeVariant={Platform.OS === "ios" ? (isDarkTheme ? "dark" : "light") : undefined}
                    onChange={(_, date) => {
                      if (date) {
                        setAptDate(dateStringFromParts(date.getFullYear(), date.getMonth(), date.getDate()));
                      }
                      if (Platform.OS !== "ios") setShowDatePicker(false);
                    }}
                  />
                  {Platform.OS === "ios" && (
                    <Pressable style={styles.inlinePickerDoneBtn} onPress={() => setShowDatePicker(false)}>
                      <Text style={styles.confirmText}>Done</Text>
                    </Pressable>
                  )}
                </View>
              )}
              {showTimePicker && (
                <View style={styles.inlinePickerCard}>
                  <Text style={styles.inlinePickerTitle}>Appointment Time</Text>
                  <DateTimePicker
                    value={reminderTimeToDate(aptTime || "09:00")}
                    mode="time"
                    display={Platform.OS === "ios" ? "spinner" : "default"}
                    minuteInterval={1}
                    themeVariant={Platform.OS === "ios" ? (isDarkTheme ? "dark" : "light") : undefined}
                    textColor={Platform.OS === "ios" && isDarkTheme ? "#FFFFFF" : undefined}
                    onChange={(_, date) => {
                      if (date) {
                        setAptTime(dateToReminderTime(date));
                      }
                      if (Platform.OS !== "ios") setShowTimePicker(false);
                    }}
                    style={styles.timePicker}
                  />
                  {Platform.OS === "ios" && (
                    <Pressable style={styles.inlinePickerDoneBtn} onPress={() => setShowTimePicker(false)}>
                      <Text style={styles.confirmText}>Done</Text>
                    </Pressable>
                  )}
                </View>
              )}
              <Text style={styles.label}>Location</Text>
              <View style={styles.readonlyField}>
                <Text style={[styles.readonlyFieldText, !selectedDoctor?.hospital && { color: C.textTertiary }]}>
                  {selectedDoctor?.hospital || "Will fill in after you pick a doctor"}
                </Text>
              </View>
              <Text style={styles.label}>Notes</Text>
              <TextInput style={[styles.input, { minHeight: 60 }]} placeholder="Optional notes" placeholderTextColor={C.textTertiary} value={aptNotes} onChangeText={setAptNotes} multiline />

              {!editingApt && (
                <>
                  <Text style={styles.label}>Repeat</Text>
                  <View style={styles.repeatRow}>
                    {REPEAT_OPTIONS.map((o) => (
                      <Pressable key={o.value} style={[styles.repeatChip, repeatOption === o.value && styles.repeatChipActive]} onPress={() => setRepeatOption(o.value)}>
                        <Text style={[styles.repeatChipText, repeatOption === o.value && styles.repeatChipTextActive]}>{o.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                  {repeatOption === "custom" && (
                    <View style={styles.customRepeat}>
                      <TextInput style={[styles.input, { width: 56 }]} placeholder="1" value={customInterval} onChangeText={setCustomInterval} keyboardType="number-pad" />
                      <Pressable style={[styles.unitBtn, customUnit === "day" && styles.unitBtnActive]} onPress={() => setCustomUnit("day")}><Text style={styles.unitBtnText}>days</Text></Pressable>
                      <Pressable style={[styles.unitBtn, customUnit === "week" && styles.unitBtnActive]} onPress={() => setCustomUnit("week")}><Text style={styles.unitBtnText}>weeks</Text></Pressable>
                      <Pressable style={[styles.unitBtn, customUnit === "month" && styles.unitBtnActive]} onPress={() => setCustomUnit("month")}><Text style={styles.unitBtnText}>months</Text></Pressable>
                    </View>
                  )}
                </>
              )}

              {editingApt && isRecurringApt(editingApt) && (
                <View style={styles.editModeRow}>
                  <Text style={styles.label}>Edit</Text>
                  <View style={styles.editModeChips}>
                    <Pressable style={[styles.repeatChip, editMode === "one" && styles.repeatChipActive]} onPress={() => setEditMode("one")}>
                      <Text style={[styles.repeatChipText, editMode === "one" && styles.repeatChipTextActive]}>Only this occurrence</Text>
                    </Pressable>
                    <Pressable style={[styles.repeatChip, editMode === "all" && styles.repeatChipActive]} onPress={() => setEditMode("all")}>
                      <Text style={[styles.repeatChipText, editMode === "all" && styles.repeatChipTextActive]}>All future occurrences</Text>
                    </Pressable>
                  </View>
                </View>
              )}

              <View style={styles.modalActions}>
                <Pressable style={styles.cancelBtn} onPress={() => { setShowAptModal(false); resetAptForm(); }}><Text style={styles.cancelText}>Cancel</Text></Pressable>
                <Pressable
                  style={[
                    styles.confirmBtn,
                    ((!selectedDoctorId && !newDoctorName.trim() && !editingApt?.doctorName) || !aptDate.trim() || !aptTime.trim()) && { opacity: 0.5 },
                  ]}
                  onPress={handleUpdateApt}
                  disabled={(!selectedDoctorId && !newDoctorName.trim() && !editingApt?.doctorName) || !aptDate.trim() || !aptTime.trim()}
                >
                  <Text style={styles.confirmText}>Save</Text>
                </Pressable>
              </View>
              </ScrollView>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      <AddAppointmentGuidedFlow
        visible={showGuidedAdd}
        initialOwner={guidedInitialOwner}
        initialDraft={guidedInitialDraft}
        initialStep={guidedInitialStep}
        editingAppointmentId={guidedEditingId}
        isCaregiver={isCaregiver}
        caredForName={profile.caredForName?.trim()}
        doctors={doctors}
        scanEnabled={featureFlags.documentScannerEnabled}
        calendarImportEnabled
        onRequestScan={() => {
          setShowGuidedAdd(false);
          setShowVisualScanModal(true);
        }}
        onRequestCalendarImport={() => {
          setShowGuidedAdd(false);
          setShowCalendarImportModal(true);
        }}
        onClose={() => {
          setShowGuidedAdd(false);
          setGuidedInitialDraft(null);
          setGuidedInitialStep(undefined);
          setGuidedEditingId(null);
        }}
        onSaved={(apt, options) => {
          void loadData();
          if (apt.date) setSelectedDate(apt.date);
          if (options.addAnother) {
            setGuidedEditingId(null);
            setGuidedInitialDraft(null);
            setGuidedInitialStep(undefined);
            setShowGuidedAdd(true);
            return;
          }
          setShowGuidedAdd(false);
          setGuidedInitialDraft(null);
          setGuidedInitialStep(undefined);
          setGuidedEditingId(null);
          if (options.openDetails) {
            void handleEditApt(apt);
          }
        }}
        onDoctorsChanged={setDoctors}
      />

      <AppleCalendarImportModal
        visible={showCalendarImportModal}
        onClose={() => setShowCalendarImportModal(false)}
        onImported={handleCalendarImported}
      />

      <VisualScanImportModal
        visible={showVisualScanModal}
        initialType={tab === "notes" ? "lab" : "appointment"}
        onClose={() => setShowVisualScanModal(false)}
        onAppointmentDraft={(fields) => {
          setShowVisualScanModal(false);
          setGuidedInitialDraft(
            draftFromImport({
              doctorName: fields.doctorName,
              date: fields.date,
              time: fields.time,
              location: fields.location,
              notes: fields.notes,
              entryOwner: guidedInitialOwner ?? "self",
              source: "scan",
            }),
          );
          setGuidedInitialStep("review");
          setShowGuidedAdd(true);
        }}
        onSaved={() => {
          setShowVisualScanModal(false);
          void loadData();
          if (tab !== "calendar") setTab("notes");
        }}
      />

      <Modal visible={!!actionAppointment} transparent animationType="fade">
        <Pressable style={styles.overlay} onPress={() => setActionAppointment(null)}>
          <Pressable style={styles.appointmentActionSheet} onPress={() => {}}>
            <View style={styles.appointmentActionHeader}>
              <Text style={styles.appointmentActionEyebrow}>Appointment options</Text>
              <Text style={styles.appointmentActionTitle} numberOfLines={2}>{actionAppointment?.doctorName || "Appointment"}</Text>
              {!!actionAppointment && (
                <Text style={styles.appointmentActionSubtitle}>
                  {formatDate(actionAppointment.date)} • {formatTime12h(actionAppointment.time || "09:00")}
                </Text>
              )}
            </View>
            <View style={styles.appointmentActionList}>
              <Pressable
                style={styles.appointmentActionRow}
                onPress={() => {
                  if (!actionAppointment) return;
                  openDetailEdit(actionAppointment);
                }}
                accessibilityRole="button"
                accessibilityLabel="Edit appointment"
              >
                <Ionicons name="pencil-outline" size={20} color={C.text} />
                <Text style={styles.appointmentActionRowText}>Edit</Text>
              </Pressable>
              <Pressable
                style={styles.appointmentActionRow}
                onPress={() => {
                  if (!actionAppointment) return;
                  openRescheduleFor(actionAppointment);
                }}
                accessibilityRole="button"
                accessibilityLabel="Reschedule appointment"
              >
                <Ionicons name="calendar-outline" size={20} color={C.text} />
                <Text style={styles.appointmentActionRowText}>Reschedule</Text>
              </Pressable>
              <Pressable
                style={[styles.appointmentActionRow, styles.appointmentActionRowDestructive]}
                onPress={() => {
                  if (!actionAppointment) return;
                  handleCancelAppointment(actionAppointment);
                }}
                accessibilityRole="button"
                accessibilityLabel="Cancel appointment"
              >
                <Ionicons name="close-circle-outline" size={20} color={C.red} />
                <Text style={styles.appointmentActionRowDestructiveText}>Cancel appointment</Text>
              </Pressable>
              {!!actionAppointment && isRecurringApt(actionAppointment) && (
                <Pressable
                  style={[styles.appointmentActionRow, styles.appointmentActionRowDestructive]}
                  onPress={() => {
                    if (!actionAppointment) return;
                    handleDeleteRecurringSeries(actionAppointment);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Delete repeating appointment series"
                >
                  <Ionicons name="trash-outline" size={20} color={C.red} />
                  <Text style={styles.appointmentActionRowDestructiveText}>Delete series</Text>
                </Pressable>
              )}
            </View>
            <Pressable style={styles.appointmentActionClose} onPress={() => setActionAppointment(null)} accessibilityRole="button" accessibilityLabel="Close appointment options">
              <Text style={styles.appointmentActionCloseText}>Close</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <AppointmentDetailModal
        visible={!!simpleViewingApt}
        appointment={simpleViewingApt}
        doctor={detailDoctor}
        colors={C}
        styles={styles}
        today={today}
        ownerLabel={simpleViewingApt ? getOwnerLabel(simpleViewingApt.entryOwner) : "You"}
        travelText={simpleViewingApt ? appointmentTravelText[simpleViewingApt.id] : null}
        overlapHint={simpleViewingApt ? overlapHints.get(simpleViewingApt.id) : null}
        onClose={() => setSimpleViewingApt(null)}
        onEdit={openDetailEdit}
        onReschedule={openRescheduleFor}
        onCancel={handleCancelAppointment}
        onDeleteSeries={simpleViewingApt && isRecurringApt(simpleViewingApt) ? handleDeleteRecurringSeries : undefined}
        onMarkDone={handleSimpleMarkDone}
      />

      <Modal visible={showRescheduleModal} transparent animationType="fade">
        <Pressable style={styles.overlay} onPress={() => { setShowRescheduleModal(false); setRescheduleApt(null); }}>
          <Pressable style={styles.modal} onPress={() => {}}>
            <Text style={styles.modalTitle}>Reschedule</Text>
            {rescheduleApt && (
              <>
                <Text style={styles.label}>New date *</Text>
                <Pressable
                  style={styles.inputButton}
                  onPress={() => {
                    setShowRescheduleTimePicker(false);
                    setShowRescheduleDatePicker((prev) => !prev);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Reschedule date ${rescheduleDate ? formatDate(rescheduleDate) : "not selected"}`}
                >
                  <Text style={[styles.inputButtonText, !rescheduleDate && { color: C.textTertiary }]}>
                    {rescheduleDate ? formatDate(rescheduleDate) : "Select date"}
                  </Text>
                  <Ionicons name="calendar-outline" size={18} color={C.textSecondary} />
                </Pressable>
                <Text style={styles.label}>New time</Text>
                <Pressable
                  style={styles.inputButton}
                  onPress={() => {
                    setShowRescheduleDatePicker(false);
                    setShowRescheduleTimePicker((prev) => !prev);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Reschedule time ${formatTime12h(rescheduleTime || "09:00")}`}
                >
                  <Text style={styles.inputButtonText}>{formatTime12h(rescheduleTime || "09:00")}</Text>
                  <Ionicons name="time-outline" size={18} color={C.textSecondary} />
                </Pressable>
                {showRescheduleDatePicker && (
                  <View style={styles.inlinePickerCard}>
                    <Text style={styles.inlinePickerTitle}>New Appointment Date</Text>
                    <DateTimePicker
                      value={dateStringToDate(rescheduleDate || rescheduleApt?.date || "")}
                      mode="date"
                      display={Platform.OS === "ios" ? "inline" : "default"}
                      themeVariant={Platform.OS === "ios" ? (isDarkTheme ? "dark" : "light") : undefined}
                      onChange={(_, date) => {
                        if (date) {
                          setRescheduleDate(dateStringFromParts(date.getFullYear(), date.getMonth(), date.getDate()));
                        }
                        if (Platform.OS !== "ios") setShowRescheduleDatePicker(false);
                      }}
                    />
                    {Platform.OS === "ios" && (
                      <Pressable style={styles.inlinePickerDoneBtn} onPress={() => setShowRescheduleDatePicker(false)}>
                        <Text style={styles.confirmText}>Done</Text>
                      </Pressable>
                    )}
                  </View>
                )}
                {showRescheduleTimePicker && (
                  <View style={styles.inlinePickerCard}>
                    <Text style={styles.inlinePickerTitle}>New Appointment Time</Text>
                    <DateTimePicker
                      value={reminderTimeToDate(rescheduleTime || "09:00")}
                      mode="time"
                      display={Platform.OS === "ios" ? "spinner" : "default"}
                      minuteInterval={1}
                      themeVariant={Platform.OS === "ios" ? (isDarkTheme ? "dark" : "light") : undefined}
                      textColor={Platform.OS === "ios" && isDarkTheme ? "#FFFFFF" : undefined}
                      onChange={(_, date) => {
                        if (date) {
                          setRescheduleTime(dateToReminderTime(date));
                        }
                        if (Platform.OS !== "ios") setShowRescheduleTimePicker(false);
                      }}
                      style={styles.timePicker}
                    />
                    {Platform.OS === "ios" && (
                      <Pressable style={styles.inlinePickerDoneBtn} onPress={() => setShowRescheduleTimePicker(false)}>
                        <Text style={styles.confirmText}>Done</Text>
                      </Pressable>
                    )}
                  </View>
                )}
                <View style={styles.modalActions}>
                  <Pressable style={styles.cancelBtn} onPress={() => { setShowRescheduleModal(false); setRescheduleApt(null); }}><Text style={styles.cancelText}>Cancel</Text></Pressable>
                  <Pressable style={[styles.confirmBtn, !rescheduleDate.trim() && { opacity: 0.5 }]} onPress={handleRescheduleConfirm} disabled={!rescheduleDate.trim()}><Text style={styles.confirmText}>Confirm</Text></Pressable>
                </View>
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={showNoteModal} transparent animationType="fade">
        <Pressable style={styles.overlay} onPress={() => { setShowNoteModal(false); resetNoteForm(); }}>
          <Pressable style={styles.modal} onPress={() => {}}>
            <Text style={styles.modalTitle}>{editingNoteId ? "Edit Visit Prep Note" : "Visit Prep Note"}</Text>
            <Text style={styles.label}>For appointment or doctor *</Text>
            <Pressable
              style={styles.inputButton}
              onPress={() => setShowNoteTargetPicker((prev) => !prev)}
              accessibilityRole="button"
              accessibilityLabel={selectedNoteTargetLabel}
            >
              <Text style={[styles.inputButtonText, !selectedNoteAppointment && !selectedNoteDoctor && { color: C.textTertiary }]}>
                {selectedNoteTargetLabel}
              </Text>
              <Ionicons name="chevron-down" size={18} color={C.textSecondary} />
            </Pressable>
            {showNoteTargetPicker && (
              <View style={styles.dropdown}>
                <ScrollView style={styles.pickerScroll} nestedScrollEnabled showsVerticalScrollIndicator={false}>
                  {noteAppointmentOptions.length > 0 ? (
                    <>
                      <Text style={styles.dropdownSectionLabel}>Appointments</Text>
                      {noteAppointmentOptions.map((appointment) => {
                        const isSelected = selectedNoteAppointmentId === appointment.id;
                        return (
                          <Pressable
                            key={appointment.id}
                            style={[styles.dropdownRow, isSelected && styles.dropdownRowSelected]}
                            onPress={() => {
                              setSelectedNoteAppointmentId(appointment.id);
                              setSelectedNoteDoctorId(null);
                              setShowNoteTargetPicker(false);
                              Haptics.selectionAsync();
                            }}
                          >
                            <Text style={styles.dropdownText}>{appointment.doctorName}</Text>
                            <Text style={styles.dropdownSub}>{formatSimpleAppointmentWhen(appointment, today)}</Text>
                            {!!appointment.specialty && <Text style={styles.dropdownSub}>{appointment.specialty}</Text>}
                          </Pressable>
                        );
                      })}
                    </>
                  ) : null}
                  {noteDoctorOptions.length > 0 ? (
                    <>
                      <Text style={styles.dropdownSectionLabel}>Doctors</Text>
                      {noteDoctorOptions.map((doctor) => {
                        const isSelected = selectedNoteDoctorId === doctor.id;
                        return (
                          <Pressable
                            key={doctor.id}
                            style={[styles.dropdownRow, isSelected && styles.dropdownRowSelected]}
                            onPress={() => {
                              setSelectedNoteDoctorId(doctor.id);
                              setSelectedNoteAppointmentId(null);
                              setShowNoteTargetPicker(false);
                              Haptics.selectionAsync();
                            }}
                          >
                            <Text style={styles.dropdownText}>{doctor.name}</Text>
                            {doctor.specialty ? <Text style={styles.dropdownSub}>{doctor.specialty}</Text> : null}
                            {doctor.hospital ? <Text style={styles.dropdownSub}>{doctor.hospital}</Text> : null}
                          </Pressable>
                        );
                      })}
                    </>
                  ) : null}
                  {noteAppointmentOptions.length === 0 && noteDoctorOptions.length === 0 ? (
                    <Text style={styles.emptyPickerText}>Add a doctor or appointment first so this note has somewhere real to live.</Text>
                  ) : null}
                </ScrollView>
              </View>
            )}
            <Text style={styles.label}>Prep note *</Text>
            <TextInput
              style={[styles.input, styles.noteEditor]}
              placeholder="Dump everything here: questions, symptoms, meds to mention, follow-ups, literally all of it."
              placeholderTextColor={C.textTertiary}
              value={noteText}
              onChangeText={setNoteText}
              multiline
              textAlignVertical="top"
            />
            <View style={styles.modalActions}>
              <Pressable style={styles.cancelBtn} onPress={() => { setShowNoteModal(false); resetNoteForm(); }}><Text style={styles.cancelText}>Cancel</Text></Pressable>
              <Pressable style={[styles.confirmBtn, !canSaveDoctorNote && { opacity: 0.5 }]} onPress={handleAddNote} disabled={!canSaveDoctorNote}><Text style={styles.confirmText}>{editingNoteId ? "Save Changes" : "Save Note"}</Text></Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

    </View>
  );
}

function makeStyles(C: Theme, textScale: number) {
  const size = (base: number) => Math.round(base * textScale * 100) / 100;
  const solidModalSurface = modalSurface(C);
  return StyleSheet.create({
  container: { flex: 1, backgroundColor: "transparent" },
  content: { paddingHorizontal: 24 },
  simpleAppointmentsContent: { gap: 18 },
  simpleAppointmentsHeader: { marginBottom: 6 },
  simpleAppointmentsCard: { backgroundColor: C.surface, borderRadius: 24, padding: 20, borderWidth: 1, borderColor: C.border, gap: 10, ...raised("md") },
  simpleAppointmentsCardToday: { borderColor: C.tint, backgroundColor: C.tintLight },
  simpleAppointmentsCardLabel: { fontWeight: "700", fontSize: size(18), color: C.textSecondary },
  simpleAppointmentsTodayBadge: { alignSelf: "flex-start", paddingVertical: 6, paddingHorizontal: 10, borderRadius: 999, backgroundColor: C.tint },
  simpleAppointmentsTodayBadgeText: { fontWeight: "800", fontSize: size(12), color: "#fff", textTransform: "uppercase", letterSpacing: 0.4 },
  simpleAppointmentsDoctor: { fontWeight: "800", fontSize: size(28), color: C.text, letterSpacing: -0.6 },
  simpleAppointmentsWhen: { fontWeight: "600", fontSize: size(18), color: C.textSecondary, lineHeight: size(24) },
  simpleAppointmentsPerson: { fontWeight: "600", fontSize: size(15), color: C.textTertiary },
  simpleAppointmentsButtonRow: { flexDirection: "row", gap: 10, marginTop: 6 },
  simpleAppointmentsPrimaryButton: { minHeight: 54, paddingHorizontal: 18, borderRadius: 18, backgroundColor: C.tint, alignItems: "center", justifyContent: "center", flex: 1 },
  simpleAppointmentsPrimaryButtonPressed: { opacity: 0.94, transform: [{ scale: 0.99 }] },
  simpleAppointmentsPrimaryButtonText: { fontWeight: "800", fontSize: size(18), color: "#fff", letterSpacing: -0.2 },
  simpleAppointmentsActionDivider: { height: 1, backgroundColor: C.border, opacity: 0.9, marginVertical: 2 },
  simpleAppointmentsSecondaryRow: { flexDirection: "row", gap: 10 },
  simpleAppointmentsActionLabel: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  appointmentOptionsList: { gap: 10 },
  appointmentOptionButton: { minHeight: 52, paddingHorizontal: 18, borderRadius: 18, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border, alignItems: "center", justifyContent: "center" },
  appointmentOptionText: { fontWeight: "800", fontSize: size(17), color: C.text },
  appointmentCancelOptionButton: { backgroundColor: C.redLight, borderColor: C.red },
  appointmentCancelOptionText: { fontWeight: "800", fontSize: size(17), color: C.red },
  simpleAppointmentsSecondaryButton: { minHeight: 54, paddingHorizontal: 18, borderRadius: 18, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border, alignItems: "center", justifyContent: "center", flex: 1 },
  simpleAppointmentsSecondaryButtonPressed: { opacity: 0.95, transform: [{ scale: 0.99 }] },
  simpleAppointmentsSecondaryButtonText: { fontWeight: "700", fontSize: size(17), color: C.text },
  simpleAppointmentsDeleteButton: { minHeight: 54, paddingHorizontal: 18, borderRadius: 18, backgroundColor: C.redLight, borderWidth: 1, borderColor: C.red, alignItems: "center", justifyContent: "center", flex: 1 },
  simpleAppointmentsDeleteButtonText: { fontWeight: "800", fontSize: size(17), color: C.red },
  simpleAppointmentsEmptyTitle: { fontWeight: "700", fontSize: size(24), color: C.text, marginBottom: 2 },
  simpleAppointmentsAddCard: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, minHeight: 58, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, ...raised("sm") },
  simpleAppointmentsAddCardText: { fontWeight: "700", fontSize: size(18), color: C.text },
  simpleAppointmentsListSection: { gap: 10 },
  simpleAppointmentsSectionTitle: { fontWeight: "700", fontSize: size(18), color: C.textSecondary, marginLeft: 4 },
  simpleAppointmentsListCard: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: C.surface, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 16, borderWidth: 1, borderColor: C.border, gap: 10, ...raised("sm") },
  simpleAppointmentsListTextWrap: { flex: 1, gap: 3 },
  simpleAppointmentsListDoctor: { fontWeight: "700", fontSize: size(18), color: C.text },
  simpleAppointmentsListWhen: { fontWeight: "500", fontSize: size(15), color: C.textSecondary },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 16 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { fontWeight: "700", fontSize: size(28), color: C.text, letterSpacing: -0.5 },
  importBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, alignItems: "center", justifyContent: "center", ...raised("sm") },
  addBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.purple, alignItems: "center", justifyContent: "center", ...raised("sm", C.purple) },
  tabRow: { flexDirection: "row", backgroundColor: C.surface, borderRadius: 10, padding: 3, marginBottom: 16, borderWidth: 1, borderColor: C.border, ...raised("sm") },
  tabBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center", position: "relative" },
  tabBtnActive: { backgroundColor: C.surfaceElevated },
  tabText: { fontWeight: "500", fontSize: 13, color: C.textSecondary },
  tabTextActive: { color: C.text },
  tabBadge: {
    position: "absolute",
    top: 4,
    right: 18,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: 999,
    backgroundColor: C.red,
    alignItems: "center",
    justifyContent: "center",
  },
  tabBadgeText: {
    fontWeight: "800",
    fontSize: 10,
    lineHeight: 12,
    color: "#fff",
  },
  calLayout: { flexDirection: "row" },
  sectionLabel: { fontWeight: "600", fontSize: 13, color: C.textSecondary, marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 },
  aptCard: { flexDirection: "row", alignItems: "center", backgroundColor: C.surface, borderRadius: 16, padding: 16, marginBottom: 10, borderWidth: 1, borderColor: C.border, gap: 12, ...raised("sm") },
  aptCardPressed: { opacity: 0.94, transform: [{ scale: 0.995 }] },
  aptCardCompleted: { backgroundColor: "rgba(48,209,88,0.08)", borderColor: "rgba(48,209,88,0.25)" },
  aptCompleteBtn: { padding: 4, marginRight: 2 },
  aptCardContent: { flex: 1, minWidth: 0, justifyContent: "center", gap: 2 },
  aptDateBadge: { width: 42, height: 42, borderRadius: 10, backgroundColor: C.purpleLight, alignItems: "center", justifyContent: "center" },
  aptDateDay: { fontWeight: "700", fontSize: 16, color: C.purple, lineHeight: 20 },
  aptDateMonth: { fontWeight: "500", fontSize: 9, color: C.purple, textTransform: "uppercase" },
  aptDoctor: { fontWeight: "600", fontSize: 14, color: C.text },
  ownerMeta: { fontWeight: "700", fontSize: 10, color: C.purple, textTransform: "uppercase", letterSpacing: 0.5, marginTop: 3 },
  aptSpec: { fontWeight: "500", fontSize: 12, color: C.textSecondary, marginTop: 1 },
  aptRecurrence: { fontWeight: "400", fontSize: 11, color: C.textTertiary, marginTop: 2, fontStyle: "italic" },
  aptStatusLabel: { fontWeight: "700", fontSize: 10, color: C.textSecondary, marginTop: 3, textTransform: "uppercase", letterSpacing: 0.4 },
  aptMeta: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6, flex: 1, minWidth: 0 },
  aptMetaText: { fontWeight: "400", fontSize: 11, color: C.textSecondary, marginRight: 8 },
  aptMetaLocation: { fontWeight: "400", fontSize: 11, color: C.textSecondary, flex: 1, minWidth: 0 },
  aptTravelRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4, minWidth: 0 },
  aptTravelText: { flex: 1, minWidth: 0, fontWeight: "600", fontSize: 11, color: C.textSecondary },
  aptOverlapRow: { flexDirection: "row", alignItems: "flex-start", gap: 4, marginTop: 4, minWidth: 0 },
  aptOverlapText: { flex: 1, minWidth: 0, fontWeight: "600", fontSize: 11, color: C.orange, lineHeight: 15 },
  upcomingTeaser: {
    marginTop: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: C.surface,
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: C.border,
    ...raised("sm"),
  },
  upcomingTeaserTitle: { fontWeight: "700", fontSize: 13, color: C.textSecondary, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 2 },
  upcomingTeaserMeta: { fontWeight: "600", fontSize: 14, color: C.text },
  pastToggle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  noAptForDate: { backgroundColor: C.surface, borderRadius: 16, padding: 20, alignItems: "center", borderWidth: 1, borderColor: C.border, ...raised("sm") },
  noAptText: { fontWeight: "400", fontSize: 13, color: C.textTertiary },
  empty: { alignItems: "center", paddingVertical: 60, gap: 8 },
  emptyTitle: { fontWeight: "600", fontSize: 17, color: C.text, marginTop: 8 },
  emptyDesc: { fontWeight: "400", fontSize: 13, color: C.textTertiary },
  noteCard: { flexDirection: "row", alignItems: "flex-start", backgroundColor: C.surface, borderRadius: 16, padding: 14, marginBottom: 6, borderWidth: 1, borderColor: C.border, gap: 10, ...raised("sm") },
  noteBullet: { width: 24, height: 24, borderRadius: 7, backgroundColor: C.greenLight, alignItems: "center", justifyContent: "center" },
  noteBulletNum: { fontWeight: "600", fontSize: 12, color: C.text },
  noteContent: { flex: 1, gap: 6 },
  noteTargetText: { fontWeight: "700", fontSize: 12, color: C.purple, lineHeight: 16 },
  noteStatus: { alignSelf: "flex-start", fontWeight: "700", fontSize: 10, color: C.green, backgroundColor: C.greenLight, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, textTransform: "uppercase", letterSpacing: 0.4 },
  noteText: { fontWeight: "400", fontSize: 13, color: C.text, flex: 1, lineHeight: 19 },
  noteTextDone: { color: C.textSecondary },
  noteActionButton: { alignSelf: "flex-start", paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border },
  noteActionButtonDone: { backgroundColor: C.greenLight, borderColor: C.green },
  noteActionButtonText: { fontWeight: "700", fontSize: 12, color: C.textSecondary },
  noteActionButtonTextDone: { color: C.green },
  noteAiButton: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, backgroundColor: C.purpleLight, borderWidth: 1, borderColor: C.border },
  noteAiButtonText: { fontWeight: "800", fontSize: size(12), color: C.purple },
  noteSummaryCard: { borderRadius: 14, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border, padding: 12, gap: 10, ...raised("sm") },
  noteSummarySection: { gap: 5 },
  noteSummaryTitle: { fontWeight: "800", fontSize: size(11), color: C.textSecondary, textTransform: "uppercase", letterSpacing: 0.4 },
  noteSummaryText: { flex: 1, fontWeight: "500", fontSize: size(12), color: C.text, lineHeight: size(18) },
  noteSummaryEmpty: { fontWeight: "500", fontSize: size(12), color: C.textTertiary, fontStyle: "italic" },
  overlay: { flex: 1, backgroundColor: modalOverlay(), justifyContent: "center", alignItems: "center", padding: 24 },
  modal: { backgroundColor: solidModalSurface, borderRadius: 22, paddingTop: 24, paddingHorizontal: 24, paddingBottom: 60, width: "100%", maxWidth: 400, maxHeight: "88%", borderWidth: 1, borderColor: C.border, ...raised("lg") },
  appointmentActionSheet: { backgroundColor: solidModalSurface, borderRadius: 24, padding: 18, width: "100%", maxWidth: 400, borderWidth: 1, borderColor: C.border, gap: 14, ...raised("lg") },
  appointmentActionHeader: { gap: 4, paddingHorizontal: 4 },
  appointmentActionEyebrow: { fontWeight: "800", fontSize: size(12), color: C.textTertiary, textTransform: "uppercase", letterSpacing: 0.6 },
  appointmentActionTitle: { fontWeight: "800", fontSize: size(24), color: C.text, letterSpacing: -0.3 },
  appointmentActionSubtitle: { fontWeight: "600", fontSize: size(15), color: C.textSecondary },
  appointmentActionList: { gap: 10 },
  appointmentActionRow: { minHeight: 54, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, borderRadius: 18, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border, ...raised("sm") },
  appointmentActionRowText: { fontWeight: "800", fontSize: size(17), color: C.text },
  appointmentActionRowDestructive: { backgroundColor: C.redLight, borderColor: C.red },
  appointmentActionRowDestructiveText: { fontWeight: "800", fontSize: size(17), color: C.red },
  appointmentActionClose: { minHeight: 48, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: C.surfaceElevated },
  appointmentActionCloseText: { fontWeight: "800", fontSize: size(16), color: C.textSecondary },
  detailSheet: { backgroundColor: solidModalSurface, borderRadius: 24, width: "100%", maxWidth: 460, maxHeight: "88%", borderWidth: 1, borderColor: C.border, overflow: "hidden", ...raised("lg") },
  detailContent: { padding: 22, gap: 16, paddingBottom: 28 },
  detailHeader: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  detailHeaderText: { flex: 1, minWidth: 0 },
  detailEyebrow: { fontWeight: "800", fontSize: 11, color: C.textSecondary, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 5 },
  detailTitle: { fontWeight: "800", fontSize: size(27), color: C.text, letterSpacing: -0.5 },
  detailSubtitle: { fontWeight: "600", fontSize: size(15), color: C.textSecondary, lineHeight: size(21), marginTop: 4 },
  detailOwner: { fontWeight: "700", fontSize: size(13), color: C.textTertiary, marginTop: 8 },
  detailCloseButton: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border },
  detailActionRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  detailActionButton: { minHeight: 46, borderRadius: 14, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border, ...raised("sm") },
  detailActionText: { fontWeight: "800", fontSize: size(13), color: C.text },
  aiButton: { minHeight: 50, borderRadius: 16, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: C.purpleLight, borderWidth: 1, borderColor: C.border },
  aiButtonDisabled: { opacity: 0.62 },
  aiButtonText: { fontWeight: "800", fontSize: size(14), color: C.purple },
  aiErrorText: { fontWeight: "600", fontSize: size(12), color: C.red, lineHeight: size(18) },
  aiResultCard: { borderRadius: 18, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border, padding: 16, gap: 8, ...raised("sm") },
  aiResultTitle: { fontWeight: "800", fontSize: size(12), color: C.textSecondary, textTransform: "uppercase", letterSpacing: 0.5 },
  aiResultText: { flex: 1, fontWeight: "500", fontSize: size(14), color: C.text, lineHeight: size(21) },
  aiBulletList: { gap: 6, marginTop: 2 },
  aiBulletRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  aiBullet: { fontWeight: "900", fontSize: size(14), color: C.purple, lineHeight: size(20) },
  detailSection: { borderRadius: 18, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border, padding: 16, gap: 8, ...raised("sm") },
  detailSectionLabel: { fontWeight: "800", fontSize: 11, color: C.textSecondary, textTransform: "uppercase", letterSpacing: 0.6 },
  detailInfoRow: { flexDirection: "row", alignItems: "center", gap: 9 },
  detailInfoText: { fontWeight: "700", fontSize: size(16), color: C.text },
  detailPrimaryText: { fontWeight: "800", fontSize: size(17), color: C.text },
  detailSecondaryText: { fontWeight: "600", fontSize: size(14), color: C.textSecondary, lineHeight: size(20) },
  detailNotes: { fontWeight: "500", fontSize: size(15), color: C.text, lineHeight: size(22) },
  detailInlineButton: { alignSelf: "flex-start", paddingVertical: 8, paddingHorizontal: 10, borderRadius: 999, backgroundColor: C.surface },
  detailInlineButtonText: { fontWeight: "800", fontSize: size(13), color: C.purple },
  detailFooterActions: { gap: 10, paddingTop: 2 },
  pickerModal: { maxWidth: 360 },
  iosTimeSheet: { backgroundColor: solidModalSurface, borderRadius: 18, paddingTop: 20, paddingBottom: 16, paddingHorizontal: 20, width: "100%", maxWidth: 360, borderWidth: 1, borderColor: C.border, alignItems: "stretch", ...raised("lg") },
  modalScrollContent: { paddingBottom: 28 },
  modalTitle: { fontWeight: "700", fontSize: 18, color: C.text, marginBottom: 16 },
  simpleStepDots: { flexDirection: "row", gap: 8, marginBottom: 18 },
  simpleStepDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.border },
  simpleStepDotActive: { backgroundColor: C.tint, width: 24 },
  simpleStepTitle: { fontWeight: "700", fontSize: size(20), color: C.text, marginBottom: 14, letterSpacing: -0.3 },
  simpleOwnerStack: { gap: 12, marginBottom: 12 },
  simpleOwnerButton: { minHeight: 58, borderRadius: 18, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border, justifyContent: "center", paddingHorizontal: 18 },
  simpleOwnerButtonActive: { backgroundColor: C.tintLight, borderColor: C.tint },
  simpleOwnerButtonText: { fontWeight: "700", fontSize: size(18), color: C.textSecondary },
  simpleOwnerButtonTextActive: { color: C.tint },
  simpleAppointmentsInput: { minHeight: 58, fontSize: size(18), borderRadius: 18 },
  simplePickerButton: { minHeight: 58, borderRadius: 18, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border, paddingHorizontal: 18, paddingVertical: 14, justifyContent: "center", marginBottom: 12 },
  simplePickerLabel: { fontWeight: "600", fontSize: size(14), color: C.textSecondary, marginBottom: 4 },
  simplePickerValue: { fontWeight: "700", fontSize: size(18), color: C.text },
  simpleInlinePicker: { marginBottom: 12, backgroundColor: C.surfaceElevated, borderRadius: 16, padding: 12, borderWidth: 1, borderColor: C.border },
  simpleAppointmentsReviewCard: { borderRadius: 20, padding: 18, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border, gap: 6, marginBottom: 14 },
  simpleAppointmentsReviewDoctor: { fontWeight: "800", fontSize: size(24), color: C.text, letterSpacing: -0.5 },
  simpleAppointmentsReviewWhen: { fontWeight: "600", fontSize: size(17), color: C.textSecondary },
  simpleAppointmentsReviewPerson: { fontWeight: "600", fontSize: size(15), color: C.textTertiary },
  simpleActionStack: { gap: 10, paddingBottom: 20 },
  inlinePickerCard: { marginTop: -2, marginBottom: 14, backgroundColor: C.surfaceElevated, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: C.border },
  inlinePickerTitle: { fontWeight: "600", fontSize: 13, color: C.text, marginBottom: 10 },
  inlinePickerDoneBtn: { marginTop: 10, alignSelf: "flex-end", paddingVertical: 10, paddingHorizontal: 16, borderRadius: 10, backgroundColor: C.purple },
  label: { fontWeight: "500", fontSize: 12, color: C.textSecondary, marginBottom: 6 },
  ownerRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 },
  ownerChip: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 999, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border },
  ownerChipActive: { backgroundColor: C.purpleLight, borderColor: C.purple },
  ownerChipText: { fontWeight: "600", fontSize: 13, color: C.textSecondary },
  ownerChipTextActive: { color: C.purple },
  input: { fontWeight: "400", fontSize: 14, color: C.text, backgroundColor: C.surfaceElevated, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: C.border, marginBottom: 14 },
  readonlyField: { backgroundColor: C.surfaceElevated, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: C.border, marginBottom: 14, minHeight: 48, justifyContent: "center" },
  readonlyFieldText: { fontWeight: "400", fontSize: 14, color: C.text },
  fieldRow: { flexDirection: "row", gap: 10 },
  doctorSelect: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: C.surfaceElevated, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: C.border, marginBottom: 14, minHeight: 48 },
  doctorSelectText: { fontWeight: "500", fontSize: 14, color: C.text },
  inputButton: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: C.surfaceElevated, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: C.border, marginBottom: 14, minHeight: 48 },
  inputButtonText: { fontWeight: "400", fontSize: 14, color: C.text },
  dropdown: { marginBottom: 14, maxHeight: 200, borderWidth: 1, borderColor: C.border, borderRadius: 10, overflow: "hidden", backgroundColor: C.surfaceElevated },
  dropdownRow: { paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: C.border },
  dropdownRowSelected: { backgroundColor: C.tintLight },
  dropdownText: { fontWeight: "500", fontSize: 14, color: C.text },
  dropdownSub: { fontWeight: "400", fontSize: 12, color: C.textTertiary, marginTop: 2 },
  dropdownSectionLabel: { fontWeight: "700", fontSize: 11, color: C.textSecondary, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8, textTransform: "uppercase", letterSpacing: 0.5 },
  pickerScroll: { maxHeight: 280, marginBottom: 14 },
  emptyPickerText: { fontWeight: "400", fontSize: 14, color: C.textSecondary, marginBottom: 16, lineHeight: 20 },
  noteEditor: { minHeight: 160 },
  timePicker: { alignSelf: "center", marginBottom: 12, width: Platform.OS === "ios" ? 320 : undefined },
  inlineAddDoctorBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 12, borderTopWidth: 1, borderTopColor: C.border },
  inlineAddDoctorText: { fontWeight: "600", fontSize: 13, color: C.purple },
  inlineDoctorForm: { paddingTop: 8, maxHeight: 280 },
  repeatRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 },
  repeatChip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border },
  repeatChipActive: { backgroundColor: C.purpleLight, borderColor: C.purple },
  repeatChipText: { fontWeight: "500", fontSize: 12, color: C.textSecondary },
  repeatChipTextActive: { color: C.purple },
  customRepeat: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 14 },
  unitBtn: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, backgroundColor: C.surfaceElevated, borderWidth: 1, borderColor: C.border },
  unitBtnActive: { backgroundColor: C.purpleLight, borderColor: C.purple },
  unitBtnText: { fontWeight: "500", fontSize: 12, color: C.text },
  editModeRow: { marginBottom: 14 },
  editModeChips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  modalActions: { flexDirection: "row", gap: 10 },
  cancelBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: C.surfaceElevated, alignItems: "center" },
  cancelText: { fontWeight: "600", fontSize: 14, color: C.textSecondary },
  confirmBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: C.purple, alignItems: "center" },
  confirmText: { fontWeight: "600", fontSize: 14, color: "#fff" },
  });
}
