# Project Simplicity

**Checkpoint:** `checkpoint/project-simplicity-pre` (main @ LabFix #110)  
**Branch:** `cursor/project-simplicity-0752`

## Principle

Simple on the surface, powerful underneath. One data model; two presentation modes.  
We’re not simplifying what Synapse can do — we’re simplifying what people have to do.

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

1. Shared a11y components, plain-language labels, permanent nav labels — done  
2. Simple View preference defaults, onboarding, home — done  
3. Medication setup + universal Add menu — done  
4. Emergency guided sections — done  
5. Guided appointments + manage upcoming — done (edit via guided flow in Simple View)  
6. Health Records hub add paths (upload / photo / enter yourself) — done  
7. Broader a11y + terminology consistency — in progress / continued on this branch  
8. Tests + evidence + TestFlight walkthrough — this continuation  

Do **not** auto-deploy or App Store submit from this workstream. Do **not** merge until human review.
