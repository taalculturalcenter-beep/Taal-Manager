# Tal Manager — web app (phone only, no computer needed)

## A. Firebase (use Chrome > ⋮ > Desktop site)
1. console.firebase.google.com > Create project "Tal Manager".
2. Build > Authentication > Get started > Email/Password > enable.
3. Build > Firestore Database > Create database > production mode.
4. Project settings (gear) > Your apps > Web (</>) > register > copy the config values into `firebase-config.js` (or send them to Claude to fill in).
5. Firestore > Rules > paste all of `firestore.rules` > Publish.
6. Authentication > Users > Add user (your email + password) > copy the User UID.
7. Firestore > Start collection `users` > Document ID = that UID > fields:
   uid (string), name (string), email (string), role = admin, campus = All, active = true (boolean).

## B. Put the app online (GitHub Pages, free)
1. Create an account at github.com (Desktop site view helps).
2. New repository, e.g. `tal-manager` (Public). Public is fine: the files contain no passwords, and your data is protected by the Firebase rules and logins.
3. Add file > Upload files > choose ALL files from this folder (index.html, cloud.js, firebase-config.js, manifest.json, sw.js, icon-192.png, icon-512.png) > Commit.
4. Settings > Pages > Source: Deploy from a branch > main / (root) > Save.
5. After a minute your address appears: https://YOURNAME.github.io/tal-manager/

## C. Install on phones
Open the address in Chrome > ⋮ > **Add to Home screen** (or Install app). Staff then open it like any app.

## D. Google Drive backup (optional, last)
Google Cloud Console > same project > enable Google Drive API > OAuth consent screen (External, add your Google account as Test user) > Credentials > Web client ID > add your GitHub address as an Authorized JavaScript origin (https://YOURNAME.github.io) > paste the Client ID into `GOOGLE_WEB_CLIENT_ID` in firebase-config.js and re-upload that file.
Until then, Settings > Export backup downloads a file you can save to Drive.

## Updating the app later
GitHub > open the file > edit/replace > Commit. Phones update next time they open the app (close and reopen once or twice).
