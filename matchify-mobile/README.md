# Matchify for Android

The Matchify app, in React Native (Expo SDK 58). It uses the same API, accounts and database as the website.

## Run it

You need Node 22, Android Studio (SDK and an emulator, or a phone with USB debugging) and JDK 17 or 21.

```bash
npm install
cp .env.example .env
npm run android
```

`npm run android` builds the app, installs it and starts the bundler. After that, `npm start` is enough unless a native package or `app.config.ts` changes. It doesn't run in Expo Go: push notifications need the real app.

Start the API too (`cd ../matchify-backend && npm run dev`). The emulator reaches it at `http://10.0.2.2:4000/api`, which is the default. For a phone, put your computer's address in `.env`.

## Checks

```bash
npm run typecheck && npm run lint && npm test && npm run doctor
```

With a development API running, this checks the app's sign-in code against it:

```bash
LIVE_API_URL=http://localhost:4000/api npx jest tests/live
```

## Where things are

| Folder | What's in it |
|---|---|
| `src/app` | The screens. File names are the routes (expo-router): `(auth)` signed out, `(app)` signed in |
| `src/auth` | The session, secure storage, form rules |
| `src/api` | Requests to the API and the queries the screens use |
| `src/push` | Firebase push notifications |
| `src/components` | Buttons, inputs, cards |
| `src/theme` | Colours and fonts, the same as the website's, light and dark |
| `tests` | Jest tests |

## Sign-in

- It uses the API's own accounts (`/auth/*`), like the website. Matchify does not use the Supabase Auth product: passwords and sessions are in our own tables in the Supabase database.
- The access token lasts 15 minutes and is only kept in memory. The refresh token is replaced on every use and is stored encrypted with a key in the Android Keystore. Passwords are never stored.
- Only the API can end a session. Being offline or a server problem never signs anyone out.
- Signing out works offline; the server is told when there is a connection again.
- Release builds refuse an API address that isn't `https://`.

## Push notifications (Firebase)

Without these steps everything works except push.

1. In the [Firebase console](https://console.firebase.google.com) create a project and add an Android app with the package name `com.matchify.app`.
2. Download `google-services.json` into this folder. Git ignores it.
3. Project settings → Service accounts → Generate new private key. Put that JSON, on one line or as base64, in `FIREBASE_SERVICE_ACCOUNT` in the **API's** `.env`. It is a secret: never put it in this folder.
4. Apply the API's migration `018_push_devices.sql` (see `matchify-backend/README.md`).
5. Rebuild: `npm run prebuild -- --clean`, then `npm run android`.

Use an emulator with Google Play, or a phone. Sign in, turn notifications on when the app asks, and make a booking.

## Google sign-in

The button shows up by itself when the API has a `GOOGLE_CLIENT_ID` (see `matchify-backend/README.md`); nothing is set in this folder. Google also has to know the app:

1. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), in the **same project** as that client ID, create an OAuth client ID of type **Android** with the package name `com.matchify.app`.
2. Give it the SHA-1 of the key the app is signed with. For builds from this computer: `keytool -list -v -keystore android/app/debug.keystore -alias androiddebugkey -storepass android`. For the Play Store, also add the one under Play Console → App integrity.

Without step 1 and 2 the app says Google sign-in isn't set up for this version; email and password keep working.

## The map

Venues are shown on OpenStreetMap with Leaflet, like on the website, in a web view: free and without a key. `src/components/map/page.ts` is the page. After changing the leaflet version run `npm run build:map`.

## Links in emails

With `EXPO_PUBLIC_WEB_URL` on https, the confirm-email and reset-password links open in the app. Android checks that the website agrees: it must serve `/.well-known/assetlinks.json` with the fingerprint of the key the released app is signed with (Play Console → App integrity). Until then the links open the website, which works too.

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": { "namespace": "android_app", "package_name": "com.matchify.app", "sha256_cert_fingerprints": ["AA:BB:..."] }
  }
]
```

## Release

1. In `.env`, set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL` to the https addresses.
2. Raise `version` and `android.versionCode` in `app.config.ts`.
3. `npm run prebuild -- --clean`, open `android/` in Android Studio, then Build → Generate Signed App Bundle. Keep the signing key safe and out of git.

## What each role can do in the app

`docs/MODULE_CHECKLISTS.md` at the root of the repository lists every feature per role, with its status on the website and
in the app. In short:

- **Players and captains:** find venues (by name, sport, on the map, or within 5 or 10 km, with a "Near you" row; location is
  asked for only then, and only approximately), book and pay (wallet, cash, bank transfer), cancel with the policy's refund, join
  matches, wallet, notifications and settings. Matches → Teams (captains create teams and invite players; players ask
  to join or accept invitations) and Tournaments (captains register teams; brackets, fixtures, league tables, the
  leaderboard). Organizers open a match from a booking, accept or decline requests, invite suggested players and mark
  who turned up, and split the players into even teams; captains challenge, answer and block rival teams. Players show a
  check-in code at the venue; players review venues they played at and players they played with, and see their reliability score.
- **Ground owners:** the Venues tab adds and edits facilities (sent for approval), their courts, prices and availability,
  and creates, blocks and deletes slots, one at a time or many at once; peak and off-peak pricing rules and each venue's
  cancellation policy. Schedule: every court's day. Bookings: confirm, decline, check players in by code, record payments, mark attendance. Wallet: withdrawals (demo money).
  Profile → Analytics (peak times, court usage, revenue), Payments (revenue, money to collect, refunds) and Staff (invite, change venues, remove). Venues →
  Tournaments: host a knockout or league, draw it, move games and enter results.
- **Front-desk staff:** the schedule and bookings of the venues they work at, without money figures or venue editing.
- **Admins:** overview; Facilities (approve or reject new venues, hide or reopen approved ones); Bookings (every
  booking, with attendance corrections after the venue's 7 days, recorded with the admin's name); People (search,
  filter, suspend with a reason, reinstate); Analytics (platform-wide, with user activity) and review moderation.

Each role sees only its own tabs and screens; the API refuses everything else whatever the app shows.
