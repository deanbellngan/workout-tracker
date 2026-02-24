const { onRequest } = require("firebase-functions/v2/https");
const { defineString } = require("firebase-functions/params");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();

const STRAVA_CLIENT_ID = defineString("STRAVA_CLIENT_ID");
const STRAVA_CLIENT_SECRET = defineString("STRAVA_CLIENT_SECRET");
const STRAVA_VERIFY_TOKEN = defineString("STRAVA_VERIFY_TOKEN");
const APP_URL = defineString("APP_URL");

const STRAVA_API = "https://www.strava.com/api/v3";
const STRAVA_OAUTH = "https://www.strava.com/oauth";

// ───────────────────────────────────────
// Helpers
// ───────────────────────────────────────

async function stravaFetch(url, options = {}) {
  const res = await fetch(url, options);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Strava API ${res.status}: ${text}`);
  }
  return res.json();
}

async function getValidToken(uid) {
  const ref = db.doc(`users/${uid}/profile/strava`);
  const snap = await ref.get();
  if (!snap.exists) return null;

  const data = snap.data();
  const now = Math.floor(Date.now() / 1000);

  if (data.expiresAt > now + 300) {
    return data.accessToken;
  }

  const refreshed = await stravaFetch(`${STRAVA_OAUTH}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: STRAVA_CLIENT_ID.value(),
      client_secret: STRAVA_CLIENT_SECRET.value(),
      grant_type: "refresh_token",
      refresh_token: data.refreshToken,
    }),
  });

  await ref.update({
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token,
    expiresAt: refreshed.expires_at,
  });

  return refreshed.access_token;
}

function generateState() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 32; i++) {
    s += chars[Math.floor(Math.random() * chars.length)];
  }
  return s;
}

// ───────────────────────────────────────
// OAuth: Initiate
// ───────────────────────────────────────

exports.stravaAuth = onRequest({ cors: true }, async (req, res) => {
  const { uid, redirect } = req.query;
  if (!uid) return res.status(400).send("Missing uid parameter");

  const state = generateState();
  await db.doc(`stravaOAuthState/${state}`).set({
    uid,
    redirect: redirect || APP_URL.value(),
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  const callbackUrl = `https://${req.hostname}/stravaCallback`;
  const params = new URLSearchParams({
    client_id: STRAVA_CLIENT_ID.value(),
    response_type: "code",
    redirect_uri: callbackUrl,
    scope: "activity:read_all",
    state,
    approval_prompt: "auto",
  });

  res.redirect(`${STRAVA_OAUTH}/authorize?${params}`);
});

// ───────────────────────────────────────
// OAuth: Callback
// ───────────────────────────────────────

exports.stravaCallback = onRequest(async (req, res) => {
  const { code, state, error } = req.query;

  if (error) return res.status(400).send(`Strava denied access: ${error}`);
  if (!code || !state) return res.status(400).send("Missing code or state");

  const stateRef = db.doc(`stravaOAuthState/${state}`);
  const stateSnap = await stateRef.get();
  if (!stateSnap.exists) return res.status(400).send("Invalid or expired state");

  const { uid, redirect } = stateSnap.data();

  const tokenData = await stravaFetch(`${STRAVA_OAUTH}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: STRAVA_CLIENT_ID.value(),
      client_secret: STRAVA_CLIENT_SECRET.value(),
      code,
      grant_type: "authorization_code",
    }),
  });

  await db.doc(`users/${uid}/profile/strava`).set({
    athleteId: tokenData.athlete.id,
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresAt: tokenData.expires_at,
    athleteName: `${tokenData.athlete.firstname} ${tokenData.athlete.lastname}`,
    connectedAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  await stateRef.delete();

  const separator = redirect.includes("?") ? "&" : "?";
  res.redirect(`${redirect}${separator}stravaConnected=1`);
});

// ───────────────────────────────────────
// Webhook: Verification + Events
// ───────────────────────────────────────

exports.stravaWebhook = onRequest(async (req, res) => {
  if (req.method === "GET") {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];

    if (mode === "subscribe" && token === STRAVA_VERIFY_TOKEN.value()) {
      return res.json({ "hub.challenge": challenge });
    }
    return res.status(403).send("Verification failed");
  }

  if (req.method === "POST") {
    const { object_type, aspect_type, object_id, owner_id } = req.body;

    res.sendStatus(200);

    if (object_type !== "activity" || aspect_type !== "create") return;

    try {
      await processNewActivity(object_id, owner_id);
    } catch (err) {
      console.error("Webhook processing error:", err);
    }
    return;
  }

  res.sendStatus(405);
});

async function processNewActivity(activityId, stravaAthleteId) {
  const usersSnap = await db.collectionGroup("profile")
    .where("athleteId", "==", stravaAthleteId)
    .get();

  if (usersSnap.empty) {
    console.log(`No user found for Strava athlete ${stravaAthleteId}`);
    return;
  }

  // profile doc path: users/{uid}/profile/strava
  const stravaDoc = usersSnap.docs[0];
  const uid = stravaDoc.ref.parent.parent.id;
  const token = await getValidToken(uid);
  if (!token) return;

  const activity = await stravaFetch(`${STRAVA_API}/activities/${activityId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (activity.sport_type !== "WeightTraining" && activity.type !== "WeightTraining") {
    console.log(`Skipping non-WeightTraining activity: ${activity.sport_type}`);
    return;
  }

  await matchAndEnrich(uid, activityId, activity);
}

async function matchAndEnrich(uid, activityId, activity) {
  const activityStart = new Date(activity.start_date);
  const windowMs = 3 * 60 * 60 * 1000; // 3 hours
  const windowStart = new Date(activityStart.getTime() - windowMs);
  const windowEnd = new Date(activityStart.getTime() + windowMs);

  const workoutsRef = db.collection(`users/${uid}/workouts`);
  const snap = await workoutsRef
    .where("date", ">=", windowStart.toISOString())
    .where("date", "<=", windowEnd.toISOString())
    .limit(1)
    .get();

  if (snap.empty) {
    console.log(`No matching workout found for activity ${activityId} around ${activityStart.toISOString()}`);
    return;
  }

  const workoutDoc = snap.docs[0];
  const stravaData = {
    activityId,
    avgHeartRate: activity.average_heartrate || null,
    maxHeartRate: activity.max_heartrate || null,
    calories: activity.calories || null,
    duration: activity.elapsed_time || null,
    movingTime: activity.moving_time || null,
    deviceName: activity.device_name || null,
    sportType: activity.sport_type || activity.type,
  };

  await workoutDoc.ref.update({ strava: stravaData });
  console.log(`Enriched workout ${workoutDoc.id} with Strava activity ${activityId}`);
}

// ───────────────────────────────────────
// Manual Sync: Pull recent activities
// ───────────────────────────────────────

exports.stravaSync = onRequest({ cors: true }, async (req, res) => {
  const { uid } = req.query;
  if (!uid) return res.status(400).json({ error: "Missing uid parameter" });

  const token = await getValidToken(uid);
  if (!token) return res.status(400).json({ error: "Strava not connected" });

  const sevenDaysAgo = Math.floor((Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000);
  const activities = await stravaFetch(
    `${STRAVA_API}/athlete/activities?after=${sevenDaysAgo}&per_page=30`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  const weightActivities = activities.filter(
    (a) => a.sport_type === "WeightTraining" || a.type === "WeightTraining"
  );

  let matched = 0;
  for (const summary of weightActivities) {
    const existing = await db.collection(`users/${uid}/workouts`)
      .where("strava.activityId", "==", summary.id)
      .limit(1)
      .get();

    if (!existing.empty) continue;

    const activity = await stravaFetch(`${STRAVA_API}/activities/${summary.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    await matchAndEnrich(uid, summary.id, activity);
    matched++;
  }

  res.json({ synced: matched, checked: weightActivities.length });
});

// ───────────────────────────────────────
// Strava Connection Status (for frontend)
// ───────────────────────────────────────

exports.stravaStatus = onRequest({ cors: true }, async (req, res) => {
  const { uid } = req.query;
  if (!uid) return res.status(400).json({ error: "Missing uid parameter" });

  const snap = await db.doc(`users/${uid}/profile/strava`).get();
  if (!snap.exists) return res.json({ connected: false });

  const data = snap.data();
  res.json({
    connected: true,
    athleteName: data.athleteName || null,
    connectedAt: data.connectedAt || null,
  });
});

// ───────────────────────────────────────
// Disconnect Strava
// ───────────────────────────────────────

exports.stravaDisconnect = onRequest({ cors: true }, async (req, res) => {
  const { uid } = req.query;
  if (!uid) return res.status(400).json({ error: "Missing uid parameter" });

  await db.doc(`users/${uid}/profile/strava`).delete();
  res.json({ disconnected: true });
});
