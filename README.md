# MaxMovies Android

**Developer:** Max  
Fresh React Native (Expo) Android app for MaxMovies — dark Netflix-style UI, blue accents, mobile-first.

## 1. The one line you must edit to go live

Open `src/config.ts` and replace the placeholder with your real MaxMovies API deployment:

```ts
export const API_BASE_URL = 'https://YOUR-PROJECT-NAME.vercel.app/api';
```

Your `maxmoviesv1api` README documents production as `https://YOUR-PROJECT-NAME.vercel.app/api`, so no real base URL was invented here. Until you set it, the app shows clearly-labelled sample data so every screen can be tested.

## 2. Real API endpoints used (from giddytj305-svg/maxmoviesv1api README)

| Screen | Endpoint |
|---|---|
| Settings health check | `GET /api/health` |
| Home | `GET /api/home` |
| Trending row | `GET /api/trending?page=1&perPage=20` |
| Search | `GET /api/search?query=...&page=1&perPage=20` |
| Details | `GET /api/detail?id=...` |
| Movie playback | `GET /api/sources?id=...` |
| Episode playback | `GET /api/episodes?id=...&season=1&episode=1` |
| Downloads | `GET /api/downloads?id=...` |
| Subtitles | `GET /api/subtitles?id=...` |
| Stream proxy | Playback URLs returned as `/api/proxy?url=...` are made absolute automatically in `src/api/client.ts` |

Response envelope handled everywhere: `{ "code": 200, "success": true, "developer": "Max", "data": {} }`

## 3. Run it on your phone (step by step)

```bash
cd maxmovies-android
npm install
npx expo start
```

1. Install **Expo Go** on your Android phone.
2. Scan the QR code in the terminal with Expo Go (phone and laptop on same Wi-Fi).
3. The app opens with sample data. Edit `src/config.ts`, save, and it reloads with real data.

Typecheck anytime:

```bash
npm run typecheck
```

## 4. Build an APK

### Option A — GitHub Actions (recommended, no Android Studio needed)
1. Create a new GitHub repo named `maxmovies-android`.
2. Push this folder to it (see section 6).
3. Go to the repo **Actions** tab → **Build Android APK** → it runs on push to `main`, or click **Run workflow**.
4. When it finishes, download the `maxmovies-apk` artifact — inside is the `.apk` to install on your phone.

Workflow file: `.github/workflows/build-apk.yml` (Expo prebuild + Gradle `assembleRelease`). It is debug-signed for testing; for Play Store you will add your own release keystore later. This workflow has not been run on GitHub yet.

### Option B — EAS Build
```bash
npm install -g eas-cli
eas login
eas build -p android --profile preview
```

## 5. Where each file belongs

```text
maxmovies-android/
├── App.tsx                        # Navigation: bottom tabs + Details/Player stack
├── index.ts                       # Expo entry point
├── app.json                       # App name, package com.max.maxmovies, dark theme
├── package.json                   # Dependencies & scripts
├── babel.config.js / tsconfig.json
├── src/
│   ├── config.ts                  # ★ API_BASE_URL — edit this one line
│   ├── theme.ts                   # Dark colours + blue accent
│   ├── types.ts                   # Title / stream / download types
│   ├── api/client.ts              # All API calls, envelope handling, sample fallback
│   ├── storage/store.ts           # My List, downloads, resume position (AsyncStorage)
│   ├── components/TitleCard.tsx   # Netflix-style poster card
│   └── screens/
│       ├── HomeScreen.tsx         # Hero + Trending + home sections
│       ├── SearchScreen.tsx
│       ├── DetailsScreen.tsx      # Play / My List / Download, seasons & episodes
│       ├── PlayerScreen.tsx       # expo-video player, quality picker, subtitles list
│       ├── DownloadsScreen.tsx    # Offline downloads (expo-file-system)
│       ├── MyListScreen.tsx
│       └── SettingsScreen.tsx     # API URL + health check
└── .github/workflows/build-apk.yml
```

## 6. Push to GitHub (once you create/select the repo)

```bash
cd maxmovies-android
git init
git add .
git commit -m "MaxMovies Android: fresh React Native app"
git branch -M main
git remote add origin https://github.com/giddytj305-svg/maxmovies-android.git
git push -u origin main
```

## Notes / honest limits
- Subtitles: tracks from `/api/subtitles` are listed in the Player. Rendering them depends on the stream manifest carrying them (HLS/DASH) in `expo-video`; sidecar subtitle rendering can be added once real track format is confirmed.
- Downloads use `expo-file-system` and save to the app's document directory for offline playback in the Player.
- No secrets or API keys are included anywhere in this project.
