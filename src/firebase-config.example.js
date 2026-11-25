// Copy this file to firebase-config.js (gitignored) and fill in your Firebase web app config:
// Firebase console > Project settings > Your apps > SDK setup and configuration.
//
// With the placeholders below Fineprint still works, on-device only; the cloud option
// shows as "Cloud not configured".
export default {
  apiKey: 'YOUR_API_KEY',
  authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
  projectId: 'YOUR_PROJECT_ID',
  appId: 'YOUR_APP_ID',

  // Optional. App Check for a hosted build (reCAPTCHA Enterprise site key).
  // On localhost the App Check debug provider is used instead; see README.
  recaptchaEnterpriseSiteKey: '',

  // Optional. A fixed App Check debug token (for CI or a second machine). Never commit a real one.
  appCheckDebugToken: '',

  // Optional. Override the default cloud model used by Firebase AI Logic.
  cloudModel: '',
};
