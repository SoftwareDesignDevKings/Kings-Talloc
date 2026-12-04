# Deployment Guide

## Overview

The Talloc application is deployed on Vercel and accessible via the official domain:

> [!IMPORTANT]
> **Production URL:** https://talloc.kings.edu.au/
>
> ICT has CNAME pointed this domain to the Vercel deployed app.

---

## Service Access

> [!NOTE]
> All services are owned under the account **computing@kings.edu.au** or the **SoftwareDevKings** organization on GitHub.

### 1. GitHub Repository

**Organization:** [SoftwareDesignDevKings](https://github.com/SoftwareDesignDevKings)

**Repository:** https://github.com/SoftwareDesignDevKings/Kings-Talloc

### 2. Firebase / Firestore

**Console:** https://console.firebase.google.com/u/1/project/kings-talloc-1f638/overview

**Google Account:** computing@kings.edu.au

> [!TIP]
> For local development, use `npm run dev:emulator` to start the Firebase emulators and the development server together. Development runs always connect to the emulators; see the README for when a local run can reach production.
> AI generated shell script to run both firebase emulator and development server in `devEmulator.sh`.
>
> Production Firestore rules are published by CI after a successful `main` run; see [firestore-rules-deployment.md](firestore-rules-deployment.md).

### 3. reCAPTCHA App Check
reCAPTCHA to verify that requests originate from the deployed frontend `talloc.kings.edu.au`. 

**Admin Console:** https://www.google.com/u/1/recaptcha/admin/site/739611843
**Status:** Applied and active

---

## Repository Access

The repository is **public** with guardrails in place to protect the production environment.

> [!NOTE]
> **Student Access**
> - Students can **view and read** the code
> - Students **cannot make changes** that affect the live app
> - Any changes that affect deployment require **admin approval** on GitHub (e.g. must require at least ONE approval from the `Course_Development_Team`)

### Bypass Permissions

The following groups can bypass the deployment protection rules:
- **Admins**
- **Course_Software_Dev_Team** group members

> [!TIP]
> If you need to grant someone deployment permissions, add them to the `Course_Software_Dev_Team` group on GitHub.
>
> Contact **Foxwell** or **Rocco** if you need assistance with group management.

---

## Vercel Deployment

App is currently deployed on Vercel. 

**Dashboard:** https://vercel.com/tkscsts-projects/kings-talloc/
**Account:** computing@kings.edu.au

### GitHub-Vercel Integration
> [!WARNING]
> Vercel links deployments to the **GitHub account** that made the most recent code change.
> The deployment is currently connected through the maintainer's GitHub account to ensure continuous deployments as new features and fixes are added.
>
> The person who last updated the code needs to have their GitHub account connected to Vercel, otherwise the app **will not deploy** any new code changes from a pull request. 

### Current Setup

### Vercel Team Plan Limitations

> [!WARNING]
> Vercel only allows multiple linked GitHub accounts on their **paid team plan**.
>
> **Cost:** Approximately **$30/month**

---

## Future Deployment Options

When transitioning maintainership or scaling the app, consider one of the following options:

1. **Migrate to an open-source or ICT-managed platform**
2. **Upgrade to Vercel Team Plan** (~$30/month)
   - Multiple team members can connect their GitHub accounts
   - Maintained Vercel integration and features

---

## Contact

For deployment-related questions or access requests:
- **GitHub Group Management:** Foxwell or Rocco
- **Deployment Issues:** Current repository maintainer - mmei@kings.edu.au
