# MaxMovies — Android (React Native / Expo)

Complete multi-category entertainment app by **Max**: Movies, Series, Live TV, Sports,
Music, Novels and News, powered by the original Cinemax tRPC API.
Package: `com.max.maxmovies` • Version: see `app.json` (single source of truth).

## API
Base: `https://cinemax-tria-jmbmav4k.manus.space`
tRPC GET: `/api/trpc/<procedure>?input={"json":<input|null>}` → `{"result":{"data":{"json":<payload>}}}`
Every procedure was probed with real chained IDs before implementation;
redacted shapes are in `../maxmovies-rebuild/API_SHAPES.md`. No fake/sample data anywhere.

Implemented endpoints: `moviebox.home`, `moviebox.trending`, `moviebox.search`,
`moviebox.detail`, `moviebox.playback`, `liveTv.channels`, `sports.home`,
`sports.channels`, `music.search`, `novels.search`, `novels.chapters`,
`novels.chapter`, `news.list`, `appUpdate.check`, `system.health` (needs `{timestamp}`).
`auth.me` returns null — the app needs no account. Admin/owner routes are not exposed.

## Structure
```
App.tsx                     navigation (tabs + stack), update check on launch
src/config.ts               API base URL
src/types.ts                types from actual probed responses
src/theme.ts                dark/light palettes
src/context/ThemeContext.tsx  system/dark/light, persisted
src/api/client.ts           centralized tRPC client (axios, timeout, safe retry)
src/api/*Service.ts         home/movie/search/playback/liveTv/sports/music/novels/news/update
src/storage/store.ts        AsyncStorage: My List, progress, history, theme, downloads, reading
src/storage/downloads.ts    direct-MP4 download manager (progress/pause/resume/cancel)
src/components/ui.tsx       poster cards, section headers, loading/error/empty/skeleton
src/screens/HomeScreen.tsx  hub: hero, shortcuts, Continue Watching, trending, API sections,
                            Live TV, Sports, Music, Novels, News (each fails independently)
src/screens/CatalogScreens.tsx      Movies / Series / Trending (infinite) / Section See-All / Search (debounced)
src/screens/DetailsScreen.tsx       metadata, cast, seasons + episodes, Watch/Resume/Download/My List/trailer
src/screens/PlayerScreen.tsx        expo-video player: source/quality, SRT subtitle overlay + language
                                    picker, ±10s, resume, next episode, next-source on error, keep-awake
src/screens/EntertainmentScreens.tsx Live TV (+YouTube handling), Sports matches/highlights/replays,
                                    sports stream resolution, Music search
src/screens/ReadingScreens.tsx      Novels, chapter list, reader (font size, reader theme, prev/next,
                                    progress), News list + article
src/screens/LibraryScreens.tsx      My List, History, Downloads manager, Profile, Settings
.github/workflows/build-apk.yml     GitHub Actions APK build (see manual step below)
```

## Working features
- Home hub with hero, category shortcuts, Continue Watching with progress bars, trending,
  12 API sections with See All, plus Live TV / Sports / Music / Novels / News sections.
- Search with 500ms debounce + infinite pagination; Trending infinite scroll; pull-to-refresh.
- Details: seasons/episodes generated from `seasons[].maxEpisode` (API `episodes` is `{}`),
  cast, trailer, My List, resume.
- Streaming via `moviebox.playback`: quality/source picker, subtitle language picker with
  parsed SRT overlay, auto next-source on failure, retry, progress saved every 5s.
- Downloads: only direct MP4 sources (observed format) download with progress/pause/resume/
  cancel/delete and offline playback; anything else shows "Download unavailable for this source."
- Live TV: HLS channels play in-app; YouTube-kind channels open in YouTube (never forced into HLS player).
- Sports: matches, highlights, replays; match tap resolves `sports.channels` from the real `playPath`.
- Music: search + pagination; tapping opens details and plays through `moviebox.playback`
  (music results carry no playable URL, but the same ID resolves in detail/playback — verified).
- Novels: search, chapters, reader with font size, dark/light reader theme, prev/next, progress.
- News: cards + article screen from actual fields (headline/summary/image) + full-article link.
- Dark / Light / System theme persisted, applied on every screen.
- Update check on launch and in Settings; version read from `app.json` via expo-constants.

## Blocked / unsupported by the API (verified by probing)
- `sports.channels` returned `[]` for the probed live match — app shows a clear
  "no stream source returned yet" state with retry. Highlights/replays play directly (MP4).
- `appUpdate.check` returns `available:false`, empty URL ("update source not connected" server-side).
- News has no article body field — summary in-app, full text via publisher link.
- Live TV returns only 5 HLS channels, no logos/categories.
- Search returns fallback titles for nonsense keywords (server behaviour); empty state still handled.
- Subtitles are external .srt files — rendered as a synced overlay (expo-video has no
  reliable external-subtitle API in SDK 52).
- Brightness gesture control is not available in expo-video; volume/fullscreen/PiP use native controls.

## Deviations from the master prompt (reliability)
- React Navigation instead of Expo Router, custom StyleSheet theme instead of NativeWind,
  expo-video instead of react-native-video, AsyncStorage instead of SQLite/MMKV:
  all keep the app working in Expo Go + dev builds and typechecking cleanly, with no
  native config-plugin risk in the GitHub Actions build. TanStack Query + Axios are used as specified.
- One workflow file only: `.github/workflows/build-apk.yml` (not android.yml).

## Build instructions
```bash
npm install
npx expo start          # scan QR with Expo Go
npm run typecheck       # tsc --noEmit
```
APK via GitHub Actions: push to `main` (or run the workflow manually), then download the
`maxmovies-apk` artifact from the Actions run — that artifact is the installable APK
(debug-signed for testing; add a release keystore via GitHub secrets for Play Store).

### ⚠️ Manual step (one time)
The Muse GitHub App cannot create workflow files (no `workflows` permission — verified:
pushing `.github/workflows/build-apk.yml` alone returns 403, everything else pushes fine).
Max must add that one file manually in the GitHub UI: repo → Add file → Create new file →
name it `.github/workflows/build-apk.yml` → paste the contents from this project → Commit.
That commit triggers the first APK build.

## Verification (2026-12-14)
- All 15 procedures probed live with chained real IDs (see API_SHAPES.md).
- `npm install` clean (907+ packages), `npx tsc --noEmit` passes, `npx expo config` resolves,
  `npx expo export --platform android` bundles successfully (2.78 MB Hermes bundle).
- First Actions APK build failed in Gradle: `@expo/vector-icons` declares `expo-font: "*"`
  as a peer dependency, so with no lockfile npm installed expo-font 58 (latest) against
  Expo SDK 52 / expo-modules-core 2.2.3, and its `expo-module-gradle-plugin` could not be
  found. Fixed by pinning every dependency to exact SDK 52 versions, adding `expo-font`
  13.0.4 and `expo-system-ui` 4.0.9 as direct dependencies, bumping react-native to
  0.76.9, and committing `package-lock.json`. Re-verified clean: `npm install`,
  `npx expo install --check` (up to date), `npx tsc --noEmit`, `expo prebuild` with no
  version warnings.
- Not yet verified: on-device playback/downloads, GitHub Actions APK build after the pin fix.
- Stream crash fix (2026-12-14, after first successful APK): app force-closed on
  tapping stream buttons. PlayerScreen now creates the expo-video player once with
  no source and switches sources via `player.replace()` (previously
  `useVideoPlayer(url)` released/recreated the native player on every source
  change, and cleanup/intervals read the possibly-released player unguarded).
  All player access is try/catch-guarded, progress saves from refs, PiP is disabled
  in both the VideoView props and the expo-video plugin config, an error boundary
  wraps the VideoView, and hakunaymatata stream hosts get a browser UA + referer.
  Android minSdkVersion is explicitly 24 (Android 7.0) via expo-build-properties
  0.13.3; verified in generated `android/gradle.properties`
  (`android.minSdkVersion=24`) after prebuild. PiP needs API 26+, so it stays off.
- Cinemax doc audit (2026-12-14, developer endpoint doc): subtitles now fetch
  through `/api/media-proxy?url=...` for hakunaymatata hosts on all platforms
  (direct fallback if proxy fails / returns non-SRT); native streams and
  downloads stay direct from the provider CDN (proxy is web-only for streams),
  sharing one header strategy in `src/api/media.ts`. Downloads send the same
  headers, validate HTTP status + file size before marking completed (a
  429/403 HTML error page is deleted, not registered as a movie), guard
  against duplicate downloads, and resume-after-restart re-resolves a fresh
  playback URL instead of reusing a stale signed one. Probe from datacenter
  IP: subtitle direct 200, subtitle via proxy 200; stream range GET 429 with
  no/browser/ExoPlayer headers alike, 403 via proxy — likely IP rate-limiting,
  on-device behaviour is the real test. Not implemented: provider direct
  fallback (doc Part 4 truncated — missing full provider auth/header/signing
  details), auth login (app is no-login per spec), Cinemax GitHub update
  manifest (that is the Cinemax app's, not MaxMovies').

## Custom player, cast profiles, novels redesign (2026-12-14)

- **Custom Netflix-style player** (`PlayerScreen`): native controls off.
  Tap toggles overlay (auto-hides ~3s while playing), top bar with back /
  title / episode, centre −10s / play-pause / +10s, seek bar with buffered +
  progress + scrub preview (PanResponder, no new native deps, Android 7+),
  current/total time, quality/source, subtitle and speed (0.5–2x) menus,
  lock controls, fullscreen via orientation lock. Crash-fix architecture
  preserved: player created once, `replace()` source switches, all player
  access guarded, PiP off, progress saved from refs, subtitle media-proxy.
- **Cast profiles** (`CastProfileScreen`): tapping a cast photo opens a
  full-width photo, name, role (staffType 1 Actor / 2 Director / 3 Writer,
  probed live) and character, then Filmography. Filmography is VERIFIED:
  `moviebox.search` by name mixes real credits with title-word matches
  (probe: "Lili Reinhart" returned Riverdale / Hal & Harper / Chemical
  Hearts but also "White Lily" / "Assault Lily"), so each candidate is
  checked via `moviebox.detail` and only shown if its cast contains the
  member's `staffId`. Current title excluded, deduped, poster grid opens
  Details. No invented endpoints.
- **Novels redesign** (`ReadingScreens`): book-like serif typography, gold
  ornament framing, 2-column framed cover grid (real cover/author/score/
  chapters/genres fields), framed novel header with Contents list of
  numbered chapter rows (reading chapter highlighted), reader with chapter
  heading, ornament dividers, drop-cap first paragraph, justified serif
  body, font-size control and dark/light reading themes preserved.

## HTTP 429 streaming investigation (2026-12-14)
Live probe of moviebox.playback (2 movies, 1 episode): streams are
{id,label,format,resolution,size,url} on bcdnxw.hakunaymatata.com with
signed ?sign=&t= query, NO |header suffix, NO headers field; subtitles on
cacdn.hakunaymatata.com .srt. Reference app therefore sends no custom
headers for movie streams. Fixes: removed invented browser UA + Referer
(cinemax server domain) — prime 429 suspect; headers now only from a
|header suffix (parsed per doc, shared player/downloads); playback query
never cached (staleTime/gcTime 0, refetchOnMount always, retry 2) so signed
URLs are always fresh; expo-video source {uri,headers?,contentType,
useCaching:false}; error failover backs off (4s on 429) instead of instant
source-hopping, each URL tried once; default quality closest to 720p
without a second load; error screen shows HTTP status/host/quality
diagnostics. If 429 persists on-device, next lever is phone-direct
provider playback resolution (signed URL issued to the phone IP) using the
doc's playback host list — needs full Part 4 provider details.

## Phone-direct playback fallback (429 persisted, 2026-12-14)
Max still got HTTP 429 on Wi-Fi after the header fix, so playback now falls
back to phone-direct provider resolution (`src/api/movieboxDirect.ts`):
server playback first; on stream 429 (after 4s backoff, status text
"Trying direct connection…") or no server streams, the phone resolves
playback itself so the signed URL is issued to the phone IP. Downloads use
the same fallback when the server file fails 429/403 or no MP4 is returned.
Provider shapes probed live: POST h5-api.aoneroom.com
/wefeed-h5api-bff/subject/search-suggest {keyword} with Origin/Referer host
headers returns Bearer token in `x-user` header; GET subject/play and
subject/download ?subjectId&se&ep&detailPath return {code:0,data:{streams,
downloads,hls,dash,captions,...}}. Hosts tried in reference order
(123movienow.cc, moviebox.ph, movie-box.co, moviebox.net, filmboom.top),
last-good first (persisted), play+download in parallel, 6s timeouts,
season/episode 0/0 fallback, streams merged/deduped/sorted ascending,
|header suffix parsed via media.ts. Caveat: from the datacenter probe IP,
allowed hosts returned empty streams (hasResource:false; 123movienow.cc and
filmboom.top 403 "invalid region"), so stream item fields are mapped
defensively by alias and only real URLs are accepted. Phone retest decides.

## Direct-first resolution + diagnostics (429 on Wi-Fi and data, 2026-12-14)
Max still got 429 with the phone-direct fallback build on both Wi-Fi and
mobile data. Bugs found in the fallback: (1) it only triggered when the
expo-video error text literally contained "429" — ExoPlayer may report
only ERROR_CODE_IO_BAD_HTTP_STATUS with no number, so the fallback could
silently never fire; error extraction now reads message/code/name/cause,
recognises "Response code: 429" and BAD_HTTP_STATUS, and failover no
longer depends on status detection. (2) Provider hosts were tried fully
sequentially (60s+ worst case); now last-good/first host, remaining hosts
in parallel. Resolution order flipped: phone-direct and server playback
resolve in parallel, direct streams are the preferred pool, server
streams the failover pool (quality menu labels origin); no server source
loads before direct settles, so no double CDN load. contentType is now
omitted for progressive MP4 (only hls/dash set explicitly), headers only
from |header suffix, useCaching false. Error/no-source screens show a
selectable diagnostics trace (direct vs server stream counts, per-host
token/play/download outcomes incl. hasResource, every attempt with
origin/quality/host/status/raw error) with a Share diagnostics button.

## Direct token bootstrap fix (The Boys S1E1 diagnostics, 2026-12-14)
Phone diagnostics: direct streams 0; 123movienow.cc token ok but
hasResource false; other hosts "no x-user header" and play never attempted.
Probe from datacenter: every Origin host returns BOTH x-user and a
set-cookie token (expose-headers *), so phone header loss is RN/parallel
bootstrap related. Fix: token extracted from x-user, set-cookie, or body
(source shown in diagnostics); hosts resolved sequentially; first token
borrowed for hosts whose bootstrap yields none (labelled "borrowed from
<host>"); Cookie: token= sent alongside Bearer.

## Detail-page Referer unlocks direct streams (Stranger Things diagnostics)
Phone diagnostics: only first host (123movienow.cc) bootstrapped a token;
borrowed-token play/download on every host returned 200/code 0 but
hasResource false, streams 0; server stream still 429. Probes (real
Stranger Things S1E1 subject/detailPath chained from Cinemax): token is
NOT host-bound (cross-origin borrowed token = 200/code 0); Origin host
decides region validity (123movienow 403 invalid region from datacenter,
valid from Kenyan phone; moviebox.ph valid both). Root cause found:
play/download with Referer https://<host>/ return hasResource:false
everywhere, but Referer https://<host>/movies/detail/<detailPath>
returns hasResource:true with streams (480p unlocked; 1080/2160
vipLocked, empty url) and download captions — even with no token.
https://<host>/<detailPath> does not work. Fixes: detail-page Referer on
play/download; moviebox.ph bootstraps first; bootstrap/play use
credentials:'omit' (RN cookie jar resending first host's token cookie is
the likely first-host-only token artifact); bootstrap failure no longer
skips a host; stream mapping reads `resolutions` field; diagnostics show
bootstrap http status and x-user/set-cookie presence. Next diagnostics:
expect moviebox.ph play hasResource true streams>=1 and direct attempt in
player; if direct stream then 429s at CDN, that is a separate CDN/IP
issue and the attempt line will show it.

## CDN file-request headers (Money Heist diagnostics, 2026-12-14)
Direct streams resolved (5 via moviebox.ph) but every direct+server CDN
attempt returned HTTP 429. Probe of direct play items: signCookie and
signHeaderKey are present but EMPTY strings; server playback streams have
no such fields. Range-GET variants from datacenter (no headers, detail
Referer, root Referer, Origin+Referer, desktop/mobile/ExoPlayer/no UA,
Cookie token) all returned 429, so datacenter cannot discriminate.
Implemented defensively: per-stream `headers` on StreamSource — detail-page
Referer + Origin + desktop Chrome UA of the resolving host, Cookie from
signCookie and header from signHeaderKey when populated (bare name takes
the URL ?sign= value) — merged with |header suffix headers (suffix wins)
in player and downloads. Diagnostics attempt lines now list header names
sent, e.g. hdr[User-Agent,Origin,Referer]. If phone still 429s with those
headers, CDN rejection is IP/account-level and needs developer guidance.

<!-- rebuild trigger: Maven Central 429 transient failure on run 11 -->

## Self-solving CDN probe (2026-12-14)
Developer Part 4 (exact CDN header set) is truncated and the developer is
unreachable, so the app now discovers the accepted identity itself.
`src/api/cdnProbe.ts`: before loading a hakunaymatata stream, the player
tests header profiles sequentially with 1 KB Range GETs (no headers;
desktop UA+Origin+detail Referer; mobile UA+detail Referer; ExoPlayer
UA; detail Referer only; root Referer+desktop UA; Origin only;
Accept */*+desktop UA; Cookie only), stopping at the first 200/206.
If all fail it tries http:// and the media-proxy URL, one probe each.
Max ~11 tiny requests, only when no cached winner exists or the cached
winner fails; the winner is cached in AsyncStorage
(`maxmovies:cdnProfile`) and applied to all streams in player and
downloads. Diagnostics list every probe attempt (profile, URL form,
HTTP status) and flag the fetch-vs-ExoPlayer difference if the probe
succeeds via fetch but ExoPlayer still gets 429. If every profile is
rejected, the cache is cleared and playback proceeds with the previous
identity headers so failover/diagnostics still run.

## Cookie capture, download pool, cap-aware default (Wednesday diagnostics)
Probe sweep on Max's phone: every header profile 429 (html), http network
error, proxy 426. Live probe (Wednesday S1E1): direct play AND download
responses both Set-Cookie `token=...` (also x-user header); play pool
bcdnxw (360/480 unlocked, 720 vipLocked empty URL, playConfig
maxResolution 480), download pool bcdnw (360/480/720 unlocked). URL query
is only sign+t on both pools; t can be 15-55 min old at resolve time
(provider caches signed URLs per file). Implemented: play/download
Set-Cookie captured and sent as Cookie on CDN probe/player/download
requests (diagnostics show cookie names); streams tagged pool
play/download and probe sweeps play pool then abbreviated download-pool
sweep; default quality closest to playConfig cap (over-cap last, so 720
download URL is no longer attempted first); one fresh re-resolve retry
after 10 s when every source is rejected. If this still 429s with
cookies [token] in diagnostics, IP/account-level CDN rejection remains
the likely explanation.

## Playback failure behaviour (2026-12-14)
Hard cap: probe sweep once (12s budget), then max 4 source attempts with
6s watchdog each and live "Trying direct playpool 480p… n/4" progress.
NO automatic re-resolve/refresh loop — on failure the diagnostics screen
shows immediately (cookie names, probe lines incl. j-cookie-identity,
attempts with pool/quality/host/headers/cookie-sent/HTTP code) with
Copy/Share. Retry is manual only and resets the cap.

## Token-header probe profiles k-q (VPN also 429, 2026-12-14 late)
S.W.A.T. trace: cookie captured+sent, both pools, every profile 429;
VPN to another country also 429, so IP-only explanation weakened.
Live URL structure probe (Wednesday): play bcdnxw /{bt|resource}/<36-char
segment>?sign=<32 hex>&t=<epoch>, download bcdnw same shape, server same
as play; no |header suffix, signCookie/signHeaderKey empty. t is cached
issue time (minutes old), nothing transformable. Media-proxy: no headers
426, identity headers 403 JSON (different gate). api3.aoneroom.com exists
(istio-envoy 404 on /) but no documented mobile-BFF path/signing known.
New probe profiles: k x-user token+identity, l Authorization Bearer,
m token header, n Cookie+x-user, o Sec-Fetch video, p Range+identity+
Cookie, q full GET no Range. Token carried on StreamSource.authToken
(names only in diagnostics); probe budget 20s; cookie no longer leaks
into non-cookie profiles.

## Browser isolation test (2026-12-15)
All CDN header profiles a-q 429 on Max's phone (All American trace),
so headers are exhausted. Diagnostics/failure screens and the player
menu (globe "Browser test") now offer clearly-labelled test buttons:
open stream in browser (direct ~480p play-pool URL via Linking),
open download link in browser (download-pool URL), copy stream URL
(share sheet, no clipboard dependency), and open provider page
(moviebox.ph/movies/detail/<detailPath>). Instructions on screen:
browser plays = app stack issue; browser 429 = CDN rejecting this
IP/device.

## Cinemax-exact construction (reference source recovered, 2026-12-15)
The reference repo was retrieved, so the missing Part 4 construction is
now implemented equivalently in our architecture (diagnostics, pools,
cap-aware quality and browser-test buttons kept):
- Direct resolution against the provider host itself
  (`https://<host>/wefeed-h5api-bff/subject/play|download`), host order
  123movienow.cc, moviebox.ph, movie-box.co, moviebox.net,
  filmboom.top; last-good host persisted and tried first, remaining
  hosts in parallel if it yields nothing.
- Play/download Referer is the SPA play page
  `https://<host>/spa/videoPlayPage/movies/<detailPath>?id=<subjectId>&detailSe=<season>&detailEp=<episode>&lang=en`
  (detailSe/detailEp omitted when 0).
- Headers: X11 Chrome 139 UA, sec-ch-ua set, sec-fetch
  same-origin/cors/empty, `x-client-info {"timezone":"Africa/Nairobi"}`,
  no-cache, fresh `cookie uuid=<random UUID>` per request, NO token
  (no bootstrap, no Bearer/x-user/token cookie).
- Query `subjectId,se,ep,detailPath,_=Date.now()`; play+download in
  parallel per host; season/episode 0/0 fallback in reference order.
- CDN file identity fixed for every stream (direct and server):
  Referer `https://123movienow.cc/`, Origin `https://123movienow.cc`,
  X11 Chrome 139 UA; downloads add `Accept: */*`. No token cookie or
  sign fields sent. `useCaching: true` for non-live playback.
- CDN probe now tests `r-cinemax-exact` (that fixed identity) first,
  including in the download-pool sweep; probe cache key bumped to
  `maxmovies:cdnProfile:v2` so an a-q winner cannot preempt it.
  Diagnostics should now show `token none (cinemax-exact)` per host
  and `probe r-cinemax-exact ...` as the first probe line.
