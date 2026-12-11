# Hunter Core

Shared code for every Hunter app: sign-in (Google, or email link), the invite list, household sharing, sync with offline support, backup and restore, version checks and shared themes.

- `core.js` — what each app imports.
- `index.html` — the control room: health check, theme for all apps, and the invite list (Andrew only).
- `firestore.rules` — paste into Firebase → Firestore Database → Rules for the dust-hunter-b1ec3 project.
- `version.json` — the current core version and release notes.

Data layout in Firestore:
- `users/{uid}/apps/{app}/docs/{key}` — personal data for each app.
- `households/{id}/apps/{app}/docs/{key}` — shared household data (Dust keeps its original `households/{id}/data/{key}`).
- `users/{uid}/apps/calm/inbox` — other apps tell Calm Hunter that a habit was done.
- `access/{email}` — people invited to use the apps (you and Caitlin are always allowed).
