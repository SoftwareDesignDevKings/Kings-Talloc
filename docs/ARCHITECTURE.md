# Architecture Overview

## Technology Stack

> [!IMPORTANT]
> **Core Framework:** Next.js 15 App Router (React 18), written in JavaScript
>
> **Deployment:** Vercel
>
> **Database:** Firebase Firestore
>
> **Authentication:** NextAuth.js with Microsoft (Azure AD) OAuth, bridged to Firebase Auth

Exact dependency versions are in `package.json`. The main libraries are:

- **UI:** Bootstrap (loaded from a CDN in `src/app/layout.jsx`), Untitled UI components in `src/components/untitled` (Tailwind CSS and React Aria), React Big Calendar, React Select, `@untitledui/icons`
- **Server:** `firebase-admin`, `next-auth`, `@upstash/redis` and `@upstash/ratelimit`, `docxtemplater` and `pizzip` for Word timesheets, `sanitize-html`
- **Dates:** `luxon` and `date-fns`; scheduling rules use the `Australia/Sydney` time zone
- **Testing:** Jest with Testing Library, `@firebase/rules-unit-testing`, Playwright, `firebase-tools` for the emulators

---

## Project Structure

```
src/
├── app/                       # Next.js App Router
│   ├── api/                   # API routes (see API Routes below)
│   ├── page.jsx               # Landing page
│   ├── login/                 # Sign-in page
│   ├── dashboard/             # Role-specific dashboard
│   ├── calendar/              # Calendar
│   ├── tutorHours/            # Hours summary and timesheet exports
│   ├── userRoles/             # Manage Users (admin)
│   ├── classes/               # Canvas class list (admin, teacher)
│   ├── admin/canvas/          # Canvas course whitelist and sync (admin)
│   ├── subjects/              # Redirects to /classes
│   ├── maintenance/           # Maintenance mode page
│   ├── 429/                   # Rate limit page
│   ├── ui-preview/button/     # Development-only component preview
│   ├── layout.jsx, loading.jsx, error.jsx, manifest.js
├── components/                # React components
│   ├── untitled/              # Untitled UI primitives (see its README)
│   ├── calendar/, dashboard/, forms/, modals/, canvas/, icons/
├── constants/                 # Navigation and calendar colours
├── contexts/                  # React contexts (see Provider Tree)
├── firestore/                 # Firebase clients and client-side data access
│   ├── firestoreClient.js     # Browser Firebase app, Auth and Firestore
│   ├── firestoreAdmin.js      # Server-only Admin SDK
│   ├── firestoreFetch.js      # Firestore listeners and reference-data fetches
│   ├── firestoreOperations.js # Calendar writes (via /api/scheduling) and email queue
│   ├── schedulingClient.js    # POST /api/scheduling with an operation ID
│   └── studentRequestApprovals.js
├── hooks/                     # Client hooks
├── lib/
│   ├── cache/                 # Shared Redis read-through cache
│   ├── canvas/                # Canvas API client, sync and tutor eligibility
│   ├── microsoft/             # Microsoft token refresh and Teams event body helpers
│   ├── patterns/              # Per-role calendar strategies
│   ├── scheduling/            # Server scheduling service, event rules and hours calculation
│   ├── security/              # NextAuth config, session checks, rate limits, CSP, account state
│   └── telemetry/             # Firestore read logging
├── styles/                    # CSS modules
├── utils/                     # Calendar, Teams, validation and display helpers
└── middleware.js              # Rate limiting, CSP, route protection, maintenance mode
```

---

## Roles and Authentication

### Roles

There are five roles: `admin`, `teacher`, `tutor`, `coach` and `student`. Each user document stores a `defaultRole` (older documents also have `role`) and a `userRoles` array of additional roles. Permission checks in the middleware, API routes and Firestore rules accept a role from either field.

A first sign-in creates a `student` account. Admins change roles in **Manage Users** (`/api/users`). Accounts with admin access can switch the UI between the admin view and the view for their default role.

### Sign-in flow

1. The user signs in with Microsoft through NextAuth (`src/lib/security/authConfig.js`).
2. The `signIn` callback finds or creates the `users` profile and creates a matching Firebase Auth user whose UID is the lowercase email.
3. The `jwt` callback reloads the account (roles, `authVersion`, disabled or revoked state) and mints a Firebase custom token with those claims. The account lookup is cached briefly in Redis.
4. In the browser, `AuthContext` signs in to Firebase Auth with that custom token (`src/lib/security/clientAuth.js`) and refreshes it every 50 minutes.
5. Firestore rules decide browser access from that Firebase sign-in (see [Firestore security rules](#firestore-security-rules)).

API routes call `getRequiredSession`, `getRequiredAdminOrTeacherSession` or `getRequiredAdminSession` (`src/lib/security/serverAuth.js`), which re-check the current account.

In development and test builds, the login page also offers passwordless development accounts from `src/lib/security/testUsers.js`.

### Middleware

`src/middleware.js`:

- Applies the Upstash rate limits outside development (per account when signed in, otherwise per address)
- Adds a nonce-based Content Security Policy
- Redirects requests without a valid session to `/login`, except `/`, `/login`, `/maintenance` and `/api/auth/*`
- Restricts routes by role:

| Route | Roles |
|-------|-------|
| `/userRoles`, `/admin` | admin |
| `/classes` | admin, teacher |
| `/tutorHours` | admin, teacher, tutor, coach |

---

## Provider Tree

```
RootLayout (src/app/layout.jsx)
├── VersionGuard                                  # Reloads when /version.json changes
└── AppSessionContextProvider
    └── SessionProvider (NextAuth)
        └── AuthContextProvider                   # Firebase sign-in, active role
            └── RequestNotificationsProvider
                └── AppDataContextProvider        # Firestore listeners and reference data
                    └── AppLayout                 # Sidebar and phone navigation
                        └── AlertContextProvider
                            └── page
```

On public routes (`/`, `/login`, `/maintenance`) `AuthContextProvider` renders the page directly, without the data providers or layout. The calendar page adds `CalendarUIContextProvider` for view state and filters.

`src/lib/patterns/calendarStrategy.js` defines one strategy per role: which Firestore queries to run, what can be edited or dragged, and which filters show. Teachers use the admin strategy and coaches use the tutor strategy. Components reach it through `useCalendarStrategy` and `useModalActionStrategy`.

---

## Data Layer

### Writes go through the scheduling service

All calendar changes are sent as `POST /api/scheduling` (`src/firestore/schedulingClient.js`). The route calls `scheduleMutation` in `src/lib/scheduling/service.js`, which runs one Admin SDK transaction per change. It:

- Checks the caller's roles and ownership, request state, tutor role and eligibility, and booking conflicts
- Increments per-tutor and per-student counters in `tutorBookingGuards` so concurrent bookings for the same people conflict
- Rejects stale edits using each event's `revision`
- Records each `operationId` in `schedulingOperations`, so a retried request returns the first result
- Writes in-app notices to `bookingNotifications` in the same transaction

Actions are `create`, `update`, `delete`, `complete`, `detach`, `exception`, `until`, `approve` and `deny`, on `shifts`, `studentEventRequests` or `tutorAvailabilities`.

- **Admins and teachers** can manage all events and decide requests.
- **Tutors and coaches** can manage their own availability and set the completion status of shifts they are assigned to.
- **Students** can create and edit their own pending requests.

### Booking flows

- **Student request:** `StudentEventForm` creates a pending `studentEventRequests` document. The service requires one eligible tutor, a future start and tutor availability for the whole session. Students load bookable slots from `GET /api/availability`.
- **Approval:** the Pending Approvals card and the event form call the `approve` action. The service accepts a request until 15 minutes after its start. In one transaction it:
    - creates `shifts/approved-{requestId}`
    - removes the request
    - denies overlapping pending requests
    - records notices for the students

  The browser then queues the tutor email and creates the Teams meeting.
- **Teacher events:** `EventForm` and calendar drag, resize and duplicate (`src/utils/calendarEvent.js`) create and edit `shifts`. Recurring events are `weekly` (2 to 10 occurrences) or `fortnightly` (2 to 5 occurrences). They are stored once and expanded when read. A single occurrence is changed with `exception`, `detach` or `until`.
- **Availability:** `TutorAvailabilityForm` writes `tutorAvailabilities` for the signed-in tutor or coach.
- **Hours:** `src/lib/scheduling/hours.js` is the one calculation used by Tutor Hours, the dashboard and exports. For completed hours and exports it counts completed, approved events and deducts breaks (30 minutes over 3 hours, 1 hour over 6 hours). It warns when Work is under 3 hours or Coaching under 2 hours. `POST /api/timesheet` produces one Word timesheet per week, zipped for several weeks. It fills the template uploaded for that tutor in **Manage Users**.

The plan and checks behind these rules are in [work-bookings-and-hours-implementation-plan.md](work-bookings-and-hours-implementation-plan.md) and [work-bookings-and-hours-verification.md](work-bookings-and-hours-verification.md).

### Reads

Calendar data is read in the browser with Firestore listeners (`src/firestore/firestoreFetch.js`), limited by the role's strategy. One-off events are also limited to the visible date range. Directory data (tutors, classes, student search, eligibility) comes from API routes backed by the shared cache.

### Collections

| Collection | Contents |
|------------|----------|
| `users` | Profiles: name, `defaultRole`, `userRoles`, `authVersion`, `disabled`, tutor subject coverage, notification settings |
| `revokedAccounts` | Accounts whose access was revoked |
| `shifts` | Calendar events (Work and Coaching), including approved student sessions and recurring series |
| `studentEventRequests` | Student session requests (pending, denied) |
| `tutorAvailabilities` | Tutor and coach availability |
| `tutorBookingGuards` | Transaction guards for the scheduling service |
| `schedulingOperations` | Results of completed scheduling operations, by operation ID |
| `bookingNotifications` | In-app booking notices for one recipient |
| `bookingNotificationState` | When each user last acknowledged their notices |
| `emailNotifications` | Queued tutor allocation and time-change emails, keyed by shift ID |
| `calendarFeedSecrets` | Per-user iCalendar feed tokens |
| `timesheets` | Uploaded Word timesheet templates |
| `canvasCourseWhitelist` | Canvas courses chosen for sync |
| `canvasCourses`, `canvasUsers`, `canvasEnrollments` | Synced Canvas data |
| `canvasSyncLog`, `canvasSyncState` | Canvas sync history and lock |
| `studentTutorEligibility` | Each student's eligible tutors, derived from Canvas enrolments and tutor coverage |

### Firestore security rules

| File | Used for |
|------|----------|
| `firebase/firestore.rules` | Strict rules. Roles are read from the `users` document, and calendar collections cannot be written by clients. |
| `firebase/firestore.compat.rules` | Compatibility stage used during the scheduling migration |
| `firebase/firestore.emulator.rules` | Local development emulator only. Allows all reads and writes. |

CI publishes either the compatibility or the strict stage after a successful `main` run. Stage selection, release ordering and rollback are described in [firestore-rules-deployment.md](firestore-rules-deployment.md). The workflow publishes rules only; `firebase/firestore.indexes.json` is not deployed by it.

---

## API Routes

| Route | Method | Access | Purpose |
|-------|--------|--------|---------|
| `/api/auth/[...nextauth]` | GET, POST | Public | NextAuth |
| `/api/scheduling` | POST | Signed in | All calendar writes |
| `/api/availability` | GET | Signed in | Bookable tutor slots for a date range |
| `/api/students` | GET | Student, teacher, admin | Student name/email search |
| `/api/reference/tutors` | GET | Signed in | Tutor and coach directory |
| `/api/reference/eligibility` | GET | Signed in | The caller's tutor eligibility |
| `/api/reference/classes` | GET | Admin, teacher | Canvas class directory |
| `/api/users` | GET, POST, DELETE | Admin | List, create, update and delete accounts |
| `/api/microsoft?action=` | POST | Signed in | Microsoft Graph proxy for Teams meetings |
| `/api/send-emails` | POST | Admin | Send the caller's queued tutor emails through Microsoft Graph |
| `/api/calendar` | GET | Signed in | Return the caller's iCalendar feed link |
| `/api/calendar/feed` | GET | Signed in, feed token | iCalendar feed of the user's shifts |
| `/api/timesheet` | POST | Admin, teacher | Generate Word timesheets |
| `/api/download-template` | GET | Admin | Download the blank timesheet template |
| `/api/canvas/whitelist` | GET, POST | Admin | List or add synced Canvas courses |
| `/api/canvas/whitelist/[courseId]` | DELETE | Admin | Remove a course and its synced data |
| `/api/canvas/whitelist/available` | GET | Admin | Current-year courses from Canvas |
| `/api/canvas/sync/trigger` | POST | Admin | Run a full Canvas sync |
| `/api/canvas/sync/status` | GET | Admin | Sync state and recent runs |
| `/api/canvas/tutor-eligibility/rebuild` | POST | Admin | Rebuild `studentTutorEligibility` |
| `/api/admin/cache-status` | GET | Admin | Shared cache health |
| `/api/telemetry/reads` | POST | Signed in, same-site | Log browser Firestore read counts |

---

## Integrations

### Microsoft Graph and Teams

NextAuth requests the `Calendars.ReadWrite` and `Mail.Send` scopes and keeps the Microsoft tokens in the session JWT (`src/lib/microsoft/tokenUtils.js` refreshes them). For events with a Teams meeting, the browser calls `/api/microsoft` (`src/utils/msTeams.js`) after the event is saved to create, update or delete the meeting. It then saves the meeting IDs back to the event through `/api/scheduling`.

In development and test, `/api/microsoft` uses a mock token instead of the user's Microsoft token.

### Email

Creating an event, changing its times or approving a request queues an `emailNotifications` document for the assigned tutors. An admin sends the queue from the dashboard (**Email Shift Notifications**). `/api/send-emails` sends one email per tutor from the admin's mailbox through Graph, and keeps any notification that failed so it can be retried.

### Canvas

Admins choose courses in **Canvas Admin** (`/admin/canvas`) and run the sync manually. `src/lib/canvas/canvasSync.js` stores courses, users and enrolments. `src/lib/canvas/tutorEligibility.js` then rebuilds `studentTutorEligibility` by matching students' courses with the subject coverage set for each tutor in **Manage Users**.

### Shared cache and rate limiting

`src/lib/cache/sharedCache.js` is a read-through cache in Redis (Upstash, configured by `KV_REST_API_URL` and `KV_REST_API_TOKEN`), with a short in-process layer. Entry groups (`accounts`, `availability`, `canvas`) are invalidated when the underlying data changes. Without Redis configured, reads go straight to Firestore. `TALLOC_DISABLE_CACHE=1` turns the cache off, and it is off under Jest unless a test opts in.

The same Redis store holds the middleware rate limits and the per-account limit in `/api/availability`.

### Other

- **App Check:** in non-development browsers, Firebase App Check uses reCAPTCHA v3 when `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` is set.
- **Telemetry:** server and browser Firestore read counts are logged as `[firestore-reads]` lines (`src/lib/telemetry`). Set `FIRESTORE_READ_LOGGING=off` to disable server logging.
- **Version check:** `scripts/generateBuildVersion.js` writes `public/version.json` at build time, and `VersionGuard` reloads open tabs when it changes.
- **Installable app:** `src/app/manifest.js` provides the web app manifest.

---

## Testing

| Layer | Location | Command | Runs against |
|-------|----------|---------|--------------|
| Unit | `tests/unit` | `npm run test` | Jest (jsdom) |
| Rules and transactions | `tests/firebase` | `npm run test:firebase` | Firestore emulator |
| Browser | `tests/e2e` | `npm run test:e2e` | Playwright, `next dev` and the emulators (project `demo-talloc`) |
| Work bookings and hours | `tests/e2e/work-bookings-hours.test.js` | `npm run test:e2e:work-hours` | Playwright with separate emulator ports and the strict rules |
| Regression comparison | `tests/regression` | `npm run test:regression-comparison -- <commit>` | Two isolated builds on synthetic `demo-talloc-compare-*` projects |

On every pull request and push to `main`, CI (`.github/workflows/pipeline.yml`) runs a production dependency audit, lint, unit, Firebase and both Playwright suites. CodeQL and a security review workflow also run on pull requests.

---

## Development Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Next.js dev server (connects to the Firebase emulators) |
| `npm run dev:emulator` | Start the emulators and the dev server together (`devEmulator.sh`) |
| `npm run build` | Write `public/version.json` and build for production |
| `npm start` | Start the production server |
| `npm run lint` | ESLint |
| `npm test` | Jest unit tests |
| `npm run test:firebase` | Firestore emulator tests |
| `npm run test:e2e` / `test:e2e:ui` | Playwright browser tests (headless / UI mode) |
| `npm run test:e2e:work-hours` | Work bookings and hours browser tests |
| `npm run test:all` | Unit, Firebase and e2e tests |
| `npm run test:watch` / `test:coverage` | Jest watch mode / coverage |
| `npm run test:regression-comparison` | Compare a baseline commit with `HEAD` |
| `npm run ui:build` | Rebuild `src/components/untitled/styles/generated.css` |

The README explains how local runs choose between the emulators and a real Firebase project.

---

## Environment Variables

Names only. Values are kept in Vercel and local env files, never in the repository.

| Variable | Used for |
|----------|----------|
| `NEXTAUTH_URL`, `NEXTAUTH_SECRET` | NextAuth |
| `AZURE_AD_CLIENT_ID`, `AZURE_AD_CLIENT_SECRET`, `AZURE_AD_TENANT_ID` | Microsoft sign-in and Graph token refresh |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID` | Firebase browser config |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Base64-encoded service account JSON for the Admin SDK (required outside development and test) |
| `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` | App Check |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Redis cache and rate limits |
| `CANVAS_API_URL`, `CANVAS_API_TOKEN` | Canvas API |
| `NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST`, `NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST` | Optional emulator hosts in development |
| `FIRESTORE_READ_LOGGING` | Optional; `off` disables server read logging |
| `TALLOC_DISABLE_CACHE` | Optional; `1` disables the shared cache (used by e2e tests) |

The rules deployment workflow's GitHub variables are listed in [firestore-rules-deployment.md](firestore-rules-deployment.md).

---

## Maintenance Mode

Maintenance mode is a constant in `src/middleware.js`:

```javascript
const MAINTENANCE_MODE = false; // Set to true to enable
```

When enabled, all users are redirected to `/maintenance`. Changing it requires a deployment.

---

## Contact

For architecture-related questions:
- **Technical Lead:** mmei@kings.edu.au
- **Repository:** https://github.com/SoftwareDesignDevKings/Kings-Talloc
