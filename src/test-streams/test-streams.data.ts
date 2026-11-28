/**
 * Static catalog of public video test streams served to the app's /streaming
 * screen. Keep ids stable: the client uses them as playlist keys.
 *
 * Every URL in `TEST_STREAMS` returned 200/206 with
 * `Access-Control-Allow-Origin: *` on 2026-11-28. The same catalog is also
 * published by the `@dukaanhub/video-player` package for local QA; this copy is
 * the network source of truth for the frontend screen.
 */

export const TEST_STREAM_PROTOCOLS = ['hls', 'dash', 'progressive'] as const;
export type TestStreamProtocol = (typeof TEST_STREAM_PROTOCOLS)[number];

export const TEST_STREAM_FEATURES = [
  'abr',
  'multi-audio',
  'captions',
  'imsc',
  'closed-captions',
  'encrypted',
  'drm',
  'live',
  'discontinuity',
  'timestamp-offset',
  'progressive',
] as const;
export type TestStreamFeature = (typeof TEST_STREAM_FEATURES)[number];

export type TestStream = {
  id: string;
  title: string;
  protocol: TestStreamProtocol;
  url: string;
  features: TestStreamFeature[];
  provider: string;
  note?: string;
  isLive?: boolean;
};

export type TestStreamResource = {
  id: string;
  title: string;
  url: string;
  note: string;
};

export const TEST_STREAMS: readonly TestStream[] = [
  {
    id: 'hls-bbb-abr',
    title: 'Big Buck Bunny — ABR ladder (240p–1080p)',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    features: ['abr'],
    provider: 'Mux Test Streams',
    note: 'Five muxed variants; good baseline for quality switching and start-level hints.',
  },
  {
    id: 'hls-bbb-480p',
    title: 'Big Buck Bunny — single 480p variant',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/x36xhzz/url_6/193039199_mp4_h264_aac_hq_7.m3u8',
    features: ['abr'],
    provider: 'Mux Test Streams',
    note: 'No ladder: quality rows should stay empty/disabled.',
  },
  {
    id: 'hls-tos-imsc',
    title: 'Tears of Steel — IMSC/TTML captions',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/tos_ismc/main.m3u8',
    features: ['abr', 'captions', 'imsc', 'multi-audio'],
    provider: 'Mux Test Streams',
    note: 'Two subtitle renditions (TTML from WebVTT + segmented TTML) and a separate audio rendition.',
  },
  {
    id: 'hls-sample-aes',
    title: 'Big Buck Bunny — SAMPLE-AES encrypted',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/bbbAES/playlists/sample_aes/index.m3u8',
    features: ['abr', 'encrypted'],
    provider: 'Mux Test Streams',
    note: 'Clear-key SAMPLE-AES: confirms Shaka decrypts without host-supplied DRM.',
  },
  {
    id: 'hls-pts-shift',
    title: 'DK Turntable — PTS shifted by 2.3s',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/pts_shift/master.m3u8',
    features: ['abr', 'timestamp-offset'],
    provider: 'Mux Test Streams',
    note: 'Exercises A/V sync, seek and resume with a non-zero start timestamp.',
  },
  {
    id: 'hls-ad-discontinuity',
    title: 'Ad insertion — discontinuity / event stream',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/dai-discontinuity-deltatre/manifest.m3u8',
    features: ['abr', 'discontinuity'],
    provider: 'Mux Test Streams',
    note: 'EXT-X-DISCONTINUITY boundaries; useful alongside scheduled adBreaks.',
  },
  {
    id: 'hls-angel-one',
    title: 'Angel One — 6 audio languages, 4 subtitle languages',
    protocol: 'hls',
    url: 'https://storage.googleapis.com/shaka-demo-assets/angel-one-hls/hls.m3u8',
    features: ['abr', 'multi-audio', 'captions'],
    provider: 'Shaka demo assets',
    note: 'en/de/it/fr/es + 5.1 English; WebVTT in en/el/fr/pt-BR. Best multi-track test.',
  },
  {
    id: 'hls-bipbop-advanced',
    title: 'Apple BipBop — advanced (AAC + AC-3, subtitles, CC)',
    protocol: 'hls',
    url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8',
    features: ['abr', 'multi-audio', 'captions', 'closed-captions'],
    provider: 'Apple HLS examples',
    note: 'Two audio codec groups, WebVTT subtitles and CLOSED-CAPTIONS="cc1".',
  },
  {
    id: 'dash-bbb-30fps',
    title: 'Big Buck Bunny — 30fps ABR ladder',
    protocol: 'dash',
    url: 'https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd',
    features: ['abr'],
    provider: 'Akamai / DASH-IF',
    note: 'Static MPD with a wide bitrate ladder.',
  },
  {
    id: 'dash-livesim-ato10',
    title: 'Live simulation — 10s availability time offset',
    protocol: 'dash',
    url: 'https://livesim.dashif.org/livesim/ato_10/testpic_2s/Manifest.mpd',
    features: ['abr', 'live'],
    provider: 'DASH-IF live simulator',
    note: 'Rolling 2s segments; pass isLive to the player to verify the LIVE badge and Go Live button.',
    isLive: true,
  },
  {
    id: 'dash-envivio',
    title: 'Envivio Dash3 — legacy profile',
    protocol: 'dash',
    url: 'https://dash.akamaized.net/envivio/EnvivioDash3/manifest.mpd',
    features: ['abr'],
    provider: 'Akamai / DASH-IF',
    note: 'Older packaging style for compatibility regression checks.',
  },
  {
    id: 'dash-sintel',
    title: 'Sintel — DASH (MP4 only)',
    protocol: 'dash',
    url: 'https://storage.googleapis.com/shaka-demo-assets/sintel-mp4-only/dash.mpd',
    features: ['abr'],
    provider: 'Shaka demo assets',
    note: 'Short clip; handy for fast playlist and seek sweeps.',
  },
  {
    id: 'dash-angel-one-widevine',
    title: 'Angel One — Widevine-protected DASH',
    protocol: 'dash',
    url: 'https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine/dash.mpd',
    features: ['abr', 'drm'],
    provider: 'Shaka demo assets',
    note: 'Requires a browser with Widevine; host-supplied DRM config only when a licence server exists.',
  },
  {
    id: 'mp4-mdn-flower',
    title: 'Flower — small CC0 MP4',
    protocol: 'progressive',
    url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
    features: ['progressive'],
    provider: 'MDN',
    note: 'Tiny, reliable baseline for plain HTML5 <video> playback.',
  },
  {
    id: 'mp4-w3c-sintel',
    title: 'Sintel trailer — MP4',
    protocol: 'progressive',
    url: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    features: ['progressive'],
    provider: 'W3C',
    note: 'Already used by the streaming demo and backend seed data.',
  },
  {
    id: 'mp4-w3c-bunny',
    title: 'Big Buck Bunny trailer — MP4',
    protocol: 'progressive',
    url: 'https://media.w3.org/2010/05/bunny/trailer.mp4',
    features: ['progressive'],
    provider: 'W3C',
    note: 'Fallback when Google’s sample bucket is blocked.',
  },
  {
    id: 'mp4-bbb-1080-1mb',
    title: 'Big Buck Bunny — 1080p, 1MB clip',
    protocol: 'progressive',
    url: 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_1MB.mp4',
    features: ['progressive'],
    provider: 'test-videos.co.uk',
    note: 'Small high-resolution clip for fast buffering/seek tests.',
  },
];

/**
 * Widely published sample URLs that were NOT reachable on 2026-11-28. Kept out
 * of `TEST_STREAMS` so the app never silently plays a dead source.
 */
export const REFERENCE_ONLY_TEST_STREAMS: readonly TestStream[] = [
  {
    id: 'hls-bitmovin-sintel',
    title: 'Sintel — multi audio & subtitles (Bitmovin)',
    protocol: 'hls',
    url: 'https://bitmovin-a.akamaized.net/content/sintel/hls/playlist.m3u8',
    features: ['abr', 'multi-audio', 'captions'],
    provider: 'Bitmovin',
    note: 'Hostname did not resolve on 2026-11-28; use hls-angel-one for the same coverage.',
  },
  {
    id: 'mp4-google-bucket-bbb',
    title: 'Big Buck Bunny — Google sample bucket',
    protocol: 'progressive',
    url: 'https://storage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
    features: ['progressive'],
    provider: 'Google sample bucket',
    note: 'Returns 403 from this environment; use the W3C or MDN MP4 instead.',
  },
];

export const TEST_STREAM_RESOURCES: readonly TestStreamResource[] = [
  {
    id: 'mux',
    title: 'Mux Test Streams',
    url: 'https://test-streams.mux.dev/',
    note: 'ABR, ad-insertion, PTS shifts and encryption for hls.js.',
  },
  {
    id: 'dash-if',
    title: 'DASH-IF Test Asset Database',
    url: 'https://testassets.dashif.org/',
    note: 'Hundreds of DASH vectors: timed text, multi-period, HEVC/AV1, DRM.',
  },
  {
    id: 'bitmovin-samples',
    title: 'Bitmovin sample streams',
    url: 'https://bitmovin.com/blog/mpeg-dash-hls-examples-sample-streams/',
    note: 'Curated HLS/DASH sample lists.',
  },
  {
    id: 'bitmovin-audio',
    title: 'Bitmovin multi-audio demo',
    url: 'https://bitmovin.com/demos/multi-audio-tracks/',
    note: 'Dynamic audio-language switching demos.',
  },
  {
    id: 'svta',
    title: 'SVTA streaming media samples',
    url: 'https://university.svta.org/svta-streaming-industry-media-samples/',
    note: '170+ assets, including BBC R&D, Shaka samples and 4K HDR downloads.',
  },
  {
    id: 'ottverse',
    title: 'OTTVerse free HLS/DASH lists',
    url: 'https://ottverse.com/free-hls-m3u8-test-urls/',
    note: 'Categorised .m3u8 and .mpd links by resolution/packaging.',
  },
  {
    id: 'google-sample-catalog',
    title: 'Google sample video catalog',
    url: 'https://gist.github.com/jsturgis/3b19447b304616f18657',
    note: 'Direct MP4 links for Big Buck Bunny, Sintel, Tears of Steel and more.',
  },
  {
    id: 'test-videos',
    title: 'Test-Videos.co.uk',
    url: 'https://test-videos.co.uk/bigbuckbunny/mp4-h264',
    note: 'Big Buck Bunny clips in H.264, AV1, WebM and Ogg at several sizes.',
  },
];

export const TEST_STREAM_VERIFIED_AT = '2026-11-28';
