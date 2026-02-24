# Workout Tracker

A lightweight, mobile-first web app for tracking a structured 3x/week strength training programme. Built as a single HTML file with Firebase for data persistence.

## Features

- A/B rotating full-body workout programme with 4-week progression
- Exercise illustrations and form cues for every movement
- Log sets, reps, and weight per exercise
- Workout history and exercise progress charts
- Streak tracking for consistency
- Google Sign-In so your data follows you across devices

## Tech Stack

- Single HTML file (HTML5 + CSS3 + vanilla JavaScript)
- Firebase Firestore (free Spark plan) for cloud storage
- Firebase Authentication (Google Sign-In)
- No build tools or external dependencies beyond Firebase CDN

## Setup

### 1. Create a Firebase Project

1. Go to [console.firebase.google.com](https://console.firebase.google.com)
2. Click **Add project**, give it a name (e.g. "workout-tracker"), and create it
3. Disable Google Analytics if prompted (not needed)

### 2. Enable Authentication

1. In your Firebase project, go to **Build > Authentication**
2. Click **Get started**
3. Enable the **Google** sign-in provider
4. Set a project support email and save

### 3. Create Firestore Database

1. Go to **Build > Firestore Database**
2. Click **Create database**
3. Choose **Start in production mode**
4. Select a region close to you and create

### 4. Set Firestore Security Rules

In Firestore > Rules, replace the default rules with:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}
```

This ensures each user can only read/write their own data.

### 5. Register a Web App

1. In Project Settings (gear icon), scroll to **Your apps**
2. Click the web icon (`</>`) to add a web app
3. Give it a nickname and register (skip Firebase Hosting)
4. Copy the `firebaseConfig` object

### 6. Add Config to the App

Open `index.html` and find the `firebaseConfig` object near the top of the `<script>` section. Replace the placeholder values with your config:

```javascript
const firebaseConfig = {
  apiKey: "your-api-key",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project-id",
  storageBucket: "your-project.appspot.com",
  messagingSenderId: "123456789",
  appId: "your-app-id"
};
```

### 7. Add Your GitHub Pages Domain to Authorized Domains

1. In Firebase Console, go to **Build > Authentication > Settings**
2. Under **Authorized domains**, add your GitHub Pages domain: `yourusername.github.io`

## Deployment to GitHub Pages

1. Create a new repository on GitHub (e.g. `workout-tracker`)
2. Push this project:
   ```bash
   git remote add origin https://github.com/yourusername/workout-tracker.git
   git branch -M main
   git push -u origin main
   ```
3. Go to repo **Settings > Pages**
4. Set source to **Deploy from a branch**, select `main` branch, root `/`
5. Your app will be live at `https://yourusername.github.io/workout-tracker/`
6. Bookmark this URL on your phone's home screen for app-like access

## Strava Integration (Garmin Watch Data)

Automatically pull heart rate, calories, and duration from your Garmin watch via Strava.

### Prerequisites

- A Strava account with your Garmin watch syncing to it
- Firebase CLI installed (`npm install -g firebase-tools`)
- Firebase project upgraded to the **Blaze plan** (pay-as-you-go; usage stays in free tier)

### Setup

#### 1. Create a Strava API Application

1. Go to [strava.com/settings/api](https://www.strava.com/settings/api)
2. Fill in the application details (name, website, etc.)
3. Note your **Client ID** and **Client Secret**
4. Set "Authorization Callback Domain" to your Cloud Functions domain (after first deploy)

#### 2. Configure Cloud Functions

1. Log into Firebase CLI:
   ```bash
   firebase login
   ```
2. Create the environment file:
   ```bash
   cp functions/.env.example functions/.env
   ```
3. Edit `functions/.env` with your Strava credentials:
   ```
   STRAVA_CLIENT_ID=your_client_id
   STRAVA_CLIENT_SECRET=your_client_secret
   STRAVA_VERIFY_TOKEN=any_random_string
   APP_URL=https://yourusername.github.io/workout-tracker
   ```

#### 3. Deploy

```bash
firebase deploy --only functions,firestore:rules
```

After deploying, note the Cloud Functions URL (e.g. `https://us-central1-your-project.cloudfunctions.net`). Update:
- The `CF_BASE` variable in `index.html`
- The "Authorization Callback Domain" in your Strava API settings

#### 4. Register Strava Webhook

```bash
curl -X POST https://www.strava.com/api/v3/push_subscriptions \
  -d client_id=YOUR_CLIENT_ID \
  -d client_secret=YOUR_CLIENT_SECRET \
  -d callback_url=https://us-central1-your-project.cloudfunctions.net/stravaWebhook \
  -d verify_token=YOUR_VERIFY_TOKEN
```

#### 5. Connect in the App

Click the "Strava" button in the app header to authorize. Once connected, Garmin watch data will automatically sync to your workout records.

### What Data Syncs

- Average and max heart rate
- Calories burned
- Workout duration
- Device name

### Cloud Functions

| Function | Purpose |
|----------|---------|
| `stravaAuth` | Initiates Strava OAuth flow |
| `stravaCallback` | Handles OAuth redirect, stores tokens |
| `stravaWebhook` | Receives Strava activity notifications |
| `stravaSync` | Manual sync of recent activities |
| `stravaStatus` | Check connection status |
| `stravaDisconnect` | Remove Strava connection |

## Programme Overview

See [programme.md](programme.md) for the full workout programme details including exercises, progression plan, and back safety notes.
