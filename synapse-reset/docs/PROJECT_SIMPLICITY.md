# Project Simplicity

**Checkpoint:** `checkpoint/project-simplicity-pre` (main @ LabFix #110)  
**Branch:** `cursor/project-simplicity-0752`

## Principle

Simple on the surface, powerful underneath. One data model; two presentation modes.

## Existing foundation (reused, not forked)

Synapse already has `appMode: "simple" | "full"` (`AppModeContext`, Preferences, Simple bottom tabs). Project Simplicity deepens that path rather than duplicating screens.

| Requirement | Approach |
|-------------|----------|
| Simple View default for new installs | `settingsStorage` defaults → `simple`; legacy users with `onboardingCompleted` and no `appMode` stay `full` |
| Preserve existing layout | Explicit `appMode` always wins; completed-onboarding without mode → `full` |
| Shared data / logic | Same storage, drafts, notifications, Plus entitlements |
| Nav labels | Always show text under bottom-tab icons |
| Accessibility free | Shared helpers + Simple View controls; no Plus gate |

## Phases

1. Shared a11y components, plain-language labels, permanent nav labels  
2. Simple View preference defaults, onboarding, home  
3. Medication setup + universal Add menu  
4. Emergency guided sections  
5. Tests + report  

Do **not** auto-deploy or App Store submit from this workstream.
