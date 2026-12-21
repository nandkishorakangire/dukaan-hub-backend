# Video CDN strategy: what our backend can and can't be

> Research date: 2026-12-20. Sources: Akamai Adaptive Media Delivery docs
> (Token Auth, Prefetching), the DASH-IF/Akamai test MPD
> `dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd`, the HLS/DASH test URLs
> already in this repo, and HLS RFC 8216.

## Short answer

Our backend can be the **origin / authorization / manifest layer** for video,
and a small-scale **range proxy** when needed. It cannot be an
Akamai- or Hotstar-class **edge CDN**: that takes thousands of anycast PoPs,
terabit-scale egress, request collapsing, multi-CDN steering, DRM, and 24/7
network operations.

Recommended split:

```
player ──► edge CDN (Akamai / CloudFront / Fastly / UploadThing) ──► segments
   │                    ▲
   └──► our backend ────┘  entitlement, token minting, manifest rewrite,
        (/api/v1/...)     source registry, QoE ingestion
```

The backend decides *who may watch what* and *which signed URL to hand out*.
The CDN moves the bytes. Our image CDN is the same shape at a much smaller
scale: the backend transforms/caches small objects; it is not an edge network.

## URL anatomy we actually see

### HLS (Apple HTTP Live Streaming)

Real URL already used in `src/app/test-videos.tsx`:

```
https://skynewsau-live.akamaized.net/hls/live/2002689/skynewsau-extra1/master.m3u8
        └── Akamai edge host ──┘ └ event ┘ └─ channel ─┘ └ master ┘
```

The master playlist is an index of variants:

```
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
720p/index.m3u8
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",URI="audio/en.m3u8"
```

A variant playlist contains segments (or byte ranges) and refreshes on live:

```
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:84211
#EXTINF:6.0,
segment_84211.ts
#EXTINF:6.0,
segment_84212.ts
```

Key properties for caching: playlists are **mutable and short-lived**;
segments are **immutable, numbered and usually 2–6 s each**. A live manifest
must be refetched every segment duration; a VOD manifest barely changes.

### DASH (MPEG-DASH)

Real MPD fetched from Akamai (`dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd`):

```xml
<MPD type="static" mediaPresentationDuration="PT634.566S">
  <BaseURL>./</BaseURL>
  <Period>
    <AdaptationSet mimeType="video/mp4">
      <SegmentTemplate duration="120" timescale="30"
        media="$RepresentationID$/$RepresentationID$_$Number$.m4v"
        initialization="$RepresentationID$/$RepresentationID$_0.m4v"/>
      <Representation id="bbb_30fps_1280x720_4000k" bandwidth="4952892"
        width="1280" height="720" codecs="avc1.64001f"/>
    </AdaptationSet>
  </Period>
</MPD>
```

`$Number$` segments are deterministic, so cache keys are stable and edges can
prefetch the next number. Representations encode resolution and bitrate in the
id (`..._1280x720_4000k`), which is useful for ABR analytics.

### Progressive MP4

One object, fetched with HTTP `Range` requests. Many examples live in
`src/app/test-videos.tsx` (`media.w3.org`, `download.blender.org`,
`interactive-examples.mdn.mozilla.net`).

## Authorization and URL signing

| CDN | Credential | Notes |
| --- | --- | --- |
| Akamai AMD | access token `?hdnts=…`, session token `hdntl` | Origin mints the short token; Akamai validates HMAC and ACL, then issues a session token. Cookie or query-string mode; HLS can use cookie-less mode where the token is embedded into segment paths via manifest rewrite. |
| CloudFront | `Policy`, `Signature`, `Key-Pair-Id` query params or signed cookies | Typically one canned policy covers a path prefix for a TTL. |
| Google Media CDN | `edge-cache-token` | Similar prefix-scoped token. |
| Generic | HMAC token in path or query | Only as good as the secret handling and TTL. |

The critical caching rule from Akamai's docs and CDN practice: **validate the
token before the cache lookup and keep it out of the cache key.** If every
viewer's token is part of the key, one 6-second segment becomes millions of
cache objects and the hit ratio collapses. Sign a path prefix/ACL, not each
segment, and let the edge share the object.

Akamai's Token Auth page also makes the layering explicit:
token auth → geo protection → HTTPS → media encryption → DRM. Encryption
without authentication is weak because keys still have to reach the player.

## CDN strategies worth copying

1. **Cache-key discipline.** Normalize the URL; drop tokens, `Range`, client
   hints and cache-busters from the key. Manifests and segments should have
   different rules.
2. **TTL by object lifecycle.** Segments: long/immutable. Live playlists: a few
   seconds. VOD playlists: minutes. Use `stale-while-revalidate` for manifests.
3. **Origin shield / mid-tier.** Collapse thousands of edge misses into a few
   origin requests per segment.
4. **Request collapsing** at the edge so 59M viewers of the same live segment
   cause one origin pull, not 59M.
5. **Prefetch.** CMCD hints or `Origin-Assist-Prefetch` headers (Akamai) let the
   edge fetch the next segment before the player asks.
6. **Multi-CDN.** Akamai + CloudFront + regional CDNs with health/load/geo/QoE
   steering and consistent cache keys. Hotstar's published architecture
   descriptions consistently mention a multi-CDN strategy, with Akamai as a
   major partner.
7. **ABR ladder and packaging.** CMAF, 2–6 s segments, per-title ladders,
   separate audio/caption tracks, LL-HLS/DASH-LL partial segments for live.
8. **DRM.** Widevine/PlayReady/FairPlay with rotating keys and a license server
   the backend authorizes. This is separate from CDN tokens.
9. **Geo/IP policy, rate limiting, watermarking, SSAI, QoE telemetry.**

## Images vs video

| Property | Images (our CDN now) | Video |
| --- | --- | --- |
| Object size | KBs | MBs–GBs per asset, thousands of segments |
| Transform | Resize/encode with sharp | Packager/encoder (ffmpeg, Elemental), not request-time |
| Mutable | Source can change, variants cached | Segments immutable; manifests mutable |
| Range requests | Rare | Required for MP4 and byte-range playlists |
| Cache TTL | Long (our variants are immutable) | Segments long, playlists seconds |
| Format negotiation | `Accept` → avif/webp/jpeg | Codec/container/DRM negotiated by the player |
| Auth | Public demo images now | Entitlement + signed token + DRM |
| Scale bottleneck | CPU for sharp | Egress bandwidth and cache hit ratio |

Our image endpoint's model (allowlist → fetch → transform → cache → immutable
variant) applies to posters and thumbnails around video, not to the video
stream itself. `sharp` cannot transcode video; there is no ffmpeg in this
backend.

## What our backend can do for video

Already feasible with the current stack:

- **Entitlement**: JWT-guarded playback-session endpoint that checks purchase,
  subscription, region, age rating.
- **Token minting**: HMAC/Akamai-style token generation from a server-only
  secret, short TTL, path-scoped ACL, optional IP binding.
- **Manifest rewrite**: fetch an allowlisted master playlist/MPD, select
  renditions, rewrite relative URIs to a CDN host, inject tokens, strip
  unwanted tracks. This is a text transform, not a media transform.
- **Source registry**: validate and store allowlisted origins (same SSRF rules
  as the image CDN).
- **QoE ingestion**: the existing `video-analytics` module.

Not appropriate for this backend:

- Global edge delivery, terabit egress, anycast routing.
- Transcoding/packaging at request time.
- DRM license issuance without a key management system.
- Proxying third-party DRM-protected catalogues (Hotstar et al.). Only content
  we own or are licensed to deliver, and never by bypassing their tokens/DRM.

## Phase 1 implemented: `GET /api/v1/cdn/video/manifest`

The backend now signs and rewrites manifests without carrying video bytes.

| Param | Required | Meaning |
| --- | --- | --- |
| `src` | yes | Absolute http(s) HLS `.m3u8` or DASH `.mpd` URL. Must match `VIDEO_CDN_ALLOWED_HOSTS`. |
| `ttl` | no | Token lifetime in seconds (60 to `VIDEO_CDN_MAX_TOKEN_TTL_SECONDS`). |
| `sign` | no | `true`/`false`; defaults to true when `VIDEO_CDN_SIGNING_KEY` is set. |
| `prefix` | no | Path prefix the token authorizes (ACL). Defaults to the manifest directory. |
| `tokenParam` | no | Query parameter that carries the token (default `__token__`). |

What it does:

1. Fetches the manifest through the same allowlist + private-address + redirect +
   byte-cap + timeout checks as the image CDN.
2. Detects HLS or DASH from URL, content type or body.
3. Rewrites same-origin URIs (HLS URI lines and `URI="..."` attributes;
   DASH `BaseURL`, `SegmentTemplate@media/initialization`, `SegmentURL@media`)
   to `VIDEO_CDN_ORIGIN`, preserving path and query.
4. Embeds `exp=<unix>~acl=<encoded-prefix>~[ip=...]~hmac=<base64url>` into every
   resource URI (HMAC-SHA256 over the preceding fields).
5. Returns the text with `application/vnd.apple.mpegurl` or
   `application/dash+xml`, `X-Manifest-Kind`, `X-Manifest-Expires`, and
   `Cache-Control: private, no-store` when signed.

What it deliberately does not do: proxy segments, transcode, decrypt DRM, or
perform fine-grained entitlement (subscription, region, title rights). The
endpoint requires an authenticated JWT; content-level entitlement remains the
caller's responsibility.

### Binding and attestation

- Every signed token carries `uid=<viewer>` when the request is authenticated.
- `bindIp=1` adds `ip=<client IP>` to the token. The verifier must supply the
  same IP; behind a proxy, set `TRUST_PROXY` (e.g. `1` on Vercel) so `req.ip` is
  the client address rather than the proxy.
- `VIDEO_CDN_ATTESTATION` selects the attestation mode:
  - `none` (default),
  - `hmac` – first-party `x-client-attestation: <issuedAtMs>:<HMAC(userId:issuedAtMs)>`,
  - `play-integrity` – server-side decode of an Android Play Integrity token
    (requires `VIDEO_CDN_PLAY_INTEGRITY_PACKAGE_NAME` and Google service-account
    credentials via `GOOGLE_APPLICATION_CREDENTIALS`),
  - `firebase-app-check` – verifies a Firebase App Check token with
    `FIREBASE_SERVICE_ACCOUNT_JSON`. App Check fronts Play Integrity (Android),
    App Attest/DeviceCheck (Apple) and reCAPTCHA (web), so this is the
    recommended route for real device attestation,
  - `webhook` – delegates to an external verifier
    (`VIDEO_CDN_ATTESTATION_WEBHOOK_URL`) for any other provider.
- None of these is a PoToken; they prove app/device or client-secret possession
  to varying degrees. DRM enforcement is outside this repo: it needs encrypted
  content, key management and a license server (Widevine/PlayReady/FairPlay).
- Token format v1: `exp=<unix>~acl=<prefix>~[ip=<ip>]~[uid=<user>]~hmac=<b64url>`.
  Responses carry `X-Manifest-Token-Version: 1` and
  `X-Manifest-Bound: ip,user|none`.

### API contract

`/api/v1/cdn/video/manifest` is an authenticated, rate-limited HTTP API
documented in Swagger and this file. It is not an unauthenticated public API,
and no third-party compatibility promise is made unless a versioned contract is
published. The token format and the rewrite rules are versioned by
`X-Manifest-Token-Version`.

### Terms

Streaming-specific terms can be served from `GET /api/v1/public/legal/streaming-terms`
using `LEGAL_STREAMING_TERMS_*`. A template lives in
`docs/STREAMING_TERMS_TEMPLATE.md`; it requires legal review before use.

## Replacing an enterprise edge CDN: what code can and cannot do

> Status: **external dependency, kept documented.** These concerns are tracked
> here for architecture decisions and are intentionally not implemented in this
> repository.

Implemented in this repo (control plane / origin):

- allowlisted, SSRF-checked manifest and image origins;
- shared origin-shield disk cache with atomic writes and request collapsing;
- multi-origin failover for upstream fetch errors;
- manifest signing/rewriting with a documented token format;
- cache statistics, purge, and a public status snapshot;
- existing monitoring, metrics, audit and QoE modules.

Not implementable as application code (infrastructure / organisation):

- **global anycast PoPs** – requires IP anycast, BGP, hundreds of edge sites
  and a network team; rent it from Akamai, CloudFront, Fastly, Cloudflare or a
  regional CDN;
- **terabit egress** – bandwidth contracts, peering and hardware, not an
  endpoint;
- **true multi-CDN steering** – needs edge DNS/traffic management with live
  health and QoE signals across providers; our failover is origin-level only;
- **24/7 network operations** – on-call, SLOs, dashboards, runbooks, DDoS
  response and capacity planning are an operations function.

The practical architecture is our backend as origin shield + control plane, and
an enterprise CDN as the edge.

## Phase 2 implemented: `GET /api/v1/cdn/video?src=…`

- Authenticated and throttled, with the same host allowlist and SSRF checks.
- Forwards the `Range` header and streams the upstream `200`/`206` response with
  `Content-Range`, `Accept-Ranges`, `Content-Length`, `ETag` and `Last-Modified`.
- No buffering, no transform, no disk cache; `Cache-Control: private, no-store`.
- Use it for progressive MP4 or small clips. HLS/DASH playback should use the
  manifest endpoint plus CDN-served segments.

## Remaining phases

3. **Multi-CDN steering** at the edge-DNS/traffic-manager layer, with token
   exchange per CDN.
4. **DRM/SSAI** via a managed packager and license service. This repo can hold
   the policy/config hooks, but DRM enforcement needs encrypted content, keys
   and a license server (Widevine/PlayReady/FairPlay).

Configuration for Phase 1:

```
VIDEO_CDN_ALLOWED_HOSTS=skynewsau-live.akamaized.net,dash.akamaized.net,test-streams.mux.dev
VIDEO_CDN_ORIGIN=https://cdn.example.com
VIDEO_CDN_SIGNING_KEY=
VIDEO_CDN_TOKEN_TTL_SECONDS=3600
VIDEO_CDN_MAX_TOKEN_TTL_SECONDS=86400
VIDEO_CDN_TOKEN_PARAM=__token__
```

## How to proceed

### App Attest / Play Integrity via Firebase App Check (recommended)

1. In the Firebase console, register the Android app (package name) and iOS app
   (bundle id).
2. App Check → Apps: enable **Play Integrity** (Android), **App Attest** with
   **DeviceCheck** fallback (Apple), and **reCAPTCHA Enterprise** (web).
3. Add the App Check SDK to the client (for example
   `@react-native-firebase/app-check`) and send the token as
   `x-client-attestation` to `/api/v1/cdn/video/manifest`.
4. On the backend set:
   ```env
   VIDEO_CDN_ATTESTATION=firebase-app-check
   FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account",...}
   ```
5. In development, use an App Check debug token and register it in the console.
6. Verify: no header → `403`; valid token → `200`; expired/foreign token → `403`.

App Check tokens are short-lived and refreshed by the SDK. This covers both
Play Integrity and App Attest with one server check, and the same hook works
for reCAPTCHA on web.

### DRM

Implemented gateway: `GET /api/v1/cdn/drm/policy`, `POST /api/v1/cdn/drm/license`,
and `drm=<system>` on the manifest endpoint (which returns `X-DRM-Token`). The
gateway verifies the short-lived playback token and forwards the license
challenge to `VIDEO_DRM_*_LICENSE_URL` with service auth. It does not generate
licenses or hold content keys.

Two realistic paths:

- **Managed video platform with DRM** (Mux, Bitmovin, Axinom, PallyCon, EZDRM,
  …): fastest. They package, manage keys and run the license server.
- **Self-managed**: package encrypted CMAF/CENC with Shaka Packager, exchange
  keys through a SPEKE-compatible provider, run/authorize a license server,
  and integrate a DRM-capable player. FairPlay additionally needs an Apple
  developer account, certificate and KSM; Widevine and PlayReady have their
  own approval flows.

Our backend's role in either path is policy and authorization: decide whether
the viewer may play, mint short-lived playback tokens, authorize license
requests with the JWT, and record audit/QoE. Raw content keys should live in the
DRM provider's KMS, never in this codebase.

Manifest signing does not replace DRM: it protects URLs, not the decrypted
media.

## Bottom line

- For **images**, our backend CDN is a real, useful origin/cache and is now wired.
- For **video**, the backend should be the smart origin and authorization layer;
  the enterprise CDN stays the delivery layer. Building a Hotstar/Akamai-class
  edge network is an infrastructure business, not an endpoint.
- We can absolutely *support* Hotstar/Akamai-style streams in the player and
  backend contracts (HLS/DASH URLs, token parameters, manifest rewriting),
  provided the content and tokens are ours or properly licensed.
