/**
 * Plain-English labels for Project Simplicity.
 * Prefer these for primary actions so first-time and older users are not guessing from icons.
 */

export const PLAIN = {
  views: {
    simple: "Simple View",
    simpleHint: "Larger buttons, fewer choices, and today’s essentials first.",
    standard: "Standard View",
    standardHint: "The full Synapse layout with every feature nearby.",
  },
  nav: {
    today: "Today",
    meds: "Meds",
    visits: "Visits",
    feeling: "Feeling",
    you: "You",
    health: "Health",
    add: "Add",
    emergency: "Emergency",
  },
  actions: {
    back: "Back",
    cancel: "Cancel",
    save: "Save",
    continue: "Continue",
    skip: "Skip for now",
    done: "Done",
    markAsTaken: "Mark as Taken",
    takeMedication: "Mark as Taken",
    addMedication: "Add a medication",
    addAppointment: "Add an appointment",
    logSymptom: "Log how I feel",
    scanDocument: "Scan a document",
    moreOptions: "More options",
    reviewAndSave: "Review and save",
    showAdvanced: "Show more options",
    hideAdvanced: "Hide extra options",
  },
  addMenu: {
    scan: "Scan a document",
    medication: "Add a medication",
    appointment: "Add an appointment",
    symptom: "Log a symptom",
    more: "More options",
  },
  onboarding: {
    welcomeTitle: "Welcome to Synapse",
    welcomeBody: "Track medicines, visits, and how you feel — in plain language.",
    skipAll: "Skip setup",
    nameTitle: "What should we call you?",
    nameHint: "Optional. You can change this later in Settings.",
    firstActionTitle: "What would you like to do first?",
  },
  emergency: {
    aboutYou: "About you",
    allergies: "Allergies",
    medications: "Medications",
    contacts: "Emergency contacts",
    doctor: "Doctor",
    notes: "Extra notes",
    preview: "Preview card",
    missing: "Not filled in yet",
    complete: "Looks complete",
  },
} as const;
