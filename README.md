# Kings-Talloc

[![CI Pipeline](https://img.shields.io/badge/CI%20Pipeline-Passing-brightgreen?style=for-the-badge&logo=github-actions&logoColor=white)](https://github.com/SoftwareDesignDevKings/Kings-Talloc/actions)
[![Deployed on Vercel](https://img.shields.io/badge/Deployed%20on-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://vercel.com)
[![Next.js](https://img.shields.io/badge/Next.js-15-000000?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org)
[![Firebase](https://img.shields.io/badge/Firebase-Firestore-FFCA28?style=for-the-badge&logo=firebase&logoColor=black)](https://console.firebase.google.com/u/1/project/kings-talloc-1f638/overview)

Kings-Talloc is a Tutor Allocation Web App developed by tutors in the CST Department.

**Live Deployment**: [https://talloc.kings.edu.au](https://talloc.kings.edu.au)

**Vercel Project**: Hosted under CST projects at [vercel.com/tkscsts-projects/kings-talloc](https://vercel.com/tkscsts-projects/kings-talloc)

---

## Quick Start

[![Install Dependencies](https://img.shields.io/badge/Install-Dependencies-4CAF50?style=for-the-badge&logo=npm&logoColor=white)](#installation)
[![Run Development Server](https://img.shields.io/badge/Run-Dev%20Server-FF9800?style=for-the-badge&logo=next.js&logoColor=white)](#running-the-app)
[![Run Tests](https://img.shields.io/badge/Run-Tests-2196F3?style=for-the-badge&logo=jest&logoColor=white)](#testing)

### Installation

```bash
npm install
```

### Running the App

```bash
npm run dev:emulator
```

The app will be available at `http://localhost:3000`. See [Development with Firebase Emulator](#development-with-firebase-emulator) for how local runs connect to Firebase.

### Testing

```bash
# run Jest unit tests, Firebase emulator tests and Playwright e2e tests
npm run test:all

# run Jest unit tests only
npm run test

# run Firestore rules and scheduling transaction tests against the emulator
npm run test:firebase

# run Playwright browser tests against the emulators
npm run test:e2e

# run the Work bookings and weekly timesheet browser tests (separate emulator ports)
npm run test:e2e:work-hours

# run ESLint
npm run lint
```

The Firebase and Playwright suites start the emulators themselves through `firebase emulators:exec` (the Firebase CLI is a dev dependency). The emulators need Java; CI uses Java 21.

---

## Development with Firebase Emulator

When `NODE_ENV` is `development` (as it is under `npm run dev`), the app connects to the Firebase emulators automatically. There is no code to uncomment.

- **Browser:** `src/firestore/firestoreClient.js` connects Firestore and Auth to the emulators.
- **Server:** `src/firestore/firestoreAdmin.js` sets `FIRESTORE_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST` before the Admin SDK starts, so API routes use the emulators too.
- **Hosts:** Firestore `127.0.0.1:8080` and Auth `127.0.0.1:9099`, unless `NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST` or `NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST` is set.

### Running locally

| Command | What it does |
|---------|--------------|
| `npm run dev:emulator` | Runs `devEmulator.sh`. Starts the Firestore and Auth emulators with `firebase/firebase.emulator.json` and project `demo-talloc`, waits for them, then runs `npm run dev`. |
| `npm run dev` | Starts only the Next.js dev server. It still points at the emulator hosts above, so start the emulators yourself first. |

`firebase/firebase.emulator.json` uses `firebase/firestore.emulator.rules`, which allows all reads and writes. Use `npm run test:firebase` to check the real rules.

`devEmulator.sh` and the e2e scripts use the project ID `demo-talloc`. Set `NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-talloc` locally to match.

### Development logins

In development the login page also lists passwordless development accounts, such as **Teacher + Admin**, **Tutor**, **Coach** and **Student**. They are defined in `src/lib/security/testUsers.js`. The first sign-in to an empty emulator creates each profile with the roles listed there. These logins do not exist in production builds.

### Production safety

> [!WARNING]
> Only a development run (`NODE_ENV=development`) selects the emulators. A production-mode run on your machine (`npm run build && npm start`) uses whatever Firebase project and credentials are in your environment, and with production values it reads and writes the **live database**.
>
> Production environment values on a development machine also reach live services in `npm run dev`:
> - The shared Redis cache (`KV_REST_API_URL`, `KV_REST_API_TOKEN`) is used in every mode, including development.
> - The dashboard's **Email Shift Notifications** button (`/api/send-emails`) uses the signed-in user's Microsoft token, so after a Microsoft sign-in it sends real email.
>
> Keep production values out of your local env files.

---

## Overview

Kings-Talloc streamlines tutor allocation and scheduling for the CST Department. Students request tutoring sessions, tutors manage availability, and teachers oversee allocations through a calendar interface. 

Built with Next.js and Firebase Firestore, the system provides real-time updates with role-based access restricted to `@kings.edu.au`.

---

## Features
Kings-Talloc is built with React Big Calendar. 
The UI uses Bootstrap (loaded in the root layout) together with Untitled UI components in `src/components/untitled`, which are built with Tailwind CSS and React Aria (see that folder's README).

### NextAuth
- Roles are `admin`, `teacher`, `tutor`, `coach` and `student`. An account has a default role and can hold additional roles. Accounts with admin access can switch between the admin view and the view for their default role.
- A first MS OAuth login creates a `student` account. Admins assign other roles in **Manage Users**, as ICT scope does not give role identity. 
    - Entra Tennant restricted to `@kings.edu.au | @student.kings.edu.au` domains only

- Integrated with Firebase Auth to ensure only users of the app can access the firestore database.
- Production ReCapture integrated to ensure origin of all requests. 

### Scheduling & Calendar
Built with React Big Calendar
- Drag-and-drop event management
- Tutor and coach availability tracking
- Student session requests with teacher approval workflow
- Real-time event updates via Firestore listeners

### Event Management

- Create, edit, and delete Work and Coaching events, including weekly and fortnightly recurring events
- Track event completion status and hours
- Group sessions with several students
- Filter events by tutor and work type

### Pending request notifications

All admins see future pending requests in the existing Pending Approvals card, regardless of the selected calendar week. There is no additional pending-request text in the shared header. A request leaves the count when its session starts, without changing its saved approval status.

Accounts with a **teacher** role can receive new-request notifications when **Tutoring request notifications** is enabled in **Manage Users → Edit User**. Admins who are also teachers receive them in either dashboard view. Admin access alone does not enable notifications. This is saved as `users/{email}.requestNotificationsEnabled` and takes effect immediately. Existing accounts default to off except Michael (`mienna@kings.edu.au`); an explicitly saved choice overrides that default. The setting does not grant any roles or approval permissions.

When enabled, the browser tab title shows new requests while the app is inactive. Returning acknowledges them across tabs in the same browser profile; pending approvals remain visible until handled or their session starts. Older requests without creation timestamps still appear in the queue but do not raise new-request notifications.

Enabled teachers use the complete future queue in their existing read-only card. Approval transactions coordinate through `tutorBookingGuards` to prevent overlapping requests being approved concurrently. Deploy the updated `firebase/firestore.rules` with the app so teachers and admins can use those guards.

To check the notification flow locally, use the **Michael (Notifications)** development account. The focus-dependent browser checks open visible Chromium windows. With the Firebase and Auth emulators and app running, run:

```bash
npx playwright test tests/e2e/request-notifications.test.js --project=admin-tests
```

### Dashboard & Analytics
- Role-specific overview cards showing upcoming events, pending approvals, and completion stats
- Weekly hours tracking (Work vs Coaching)
- Pending Approvals card for student requests

### Data Management

- Canvas class lists and Canvas course sync (admins choose which courses are synced)
- User role administration
- Hours summary with CSV export and weekly Word timesheets
- Firebase Firestore real-time database

---

## CI/CD Pipeline

> [!NOTE]
> The project uses **GitHub Actions** for continuous integration. All tests must pass before code can be merged.
> The pipeline covers unit tests, Firestore security rules and approval transactions,
> and browser workflows against the local emulators.

**Pipeline Steps:**

- **Linting**: ESLint checks on every push/PR
- **Testing**: Jest unit tests, Firebase emulator rules and transaction tests, and Playwright browser tests
- **Deployment**: Automatic deployment to Vercel on pushes to `main`
- **Firestore rules**: After successful `main` CI, deploy and verify the selected rules stage
  (`firebase/firestore.compat.rules` or `firebase/firestore.rules`) using a dedicated, keyless Google identity. Complete the
  [one-time connection](docs/firestore-rules-deployment.md) before enabling the workflow.
  That guide also covers Vercel release ordering, emergency console edits, and rollback.

---

## MS Teams Integration
> [!IMPORTANT]
> Microsoft Teams is now fully integrated via Microsoft Graph API on Kings-Talloc. 

**Features:**

- Automatic Teams meeting creation when events are approved
- Recurring meeting series support
- Meeting updates sync with event changes (time, attendees, etc.)
- Meeting deletion when events are cancelled

**Deployment:**

- ICT has CNAME pointed [talloc.kings.edu.au](https://talloc.kings.edu.au) to deployed version on Vercel at [kings-talloc.vercel.app](https://kings-talloc.vercel.app)
- All code pushed to `main` is automatically deployed on Vercel. 

---

## Future Fixes
> [!NOTE]
> The following improvements are planned for future development:

**1. Context Provider Optimisation**
- Multiple nested providers may cause unnecessary re-renders
- Consider consolidating or memoising provider values
