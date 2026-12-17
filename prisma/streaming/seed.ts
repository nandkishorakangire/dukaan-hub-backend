import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import path from 'path';

function loadStreamingClient() {
  const clientPath = path.resolve(__dirname, '../../node_modules/.prisma/streaming-postgres-client');
  try {
    // @ts-ignore - generated client (generated in postinstall/prisma:generate:all)
    return require(clientPath) as typeof import('../../node_modules/.prisma/streaming-postgres-client');
  } catch (error) {
    throw new Error(
      `Streaming Prisma client not found at ${clientPath}. Run "npm run prisma:generate:streaming" (with STREAMING_DATABASE_URL set) before seeding.\n` +
        String(error),
    );
  }
}

const { Prisma, PrismaClient } = loadStreamingClient();

const connectionString = process.env.STREAMING_DATABASE_URL;
if (!connectionString) throw new Error('STREAMING_DATABASE_URL is required');

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

type TestStreamSeed = {
  id: string;
  title: string;
  protocol: 'hls' | 'dash' | 'progressive';
  url: string;
  features: string[];
  provider: string;
  note?: string;
  isLive?: boolean;
  drmType?: 'widevine' | 'playready' | 'fairplay';
  drmLicenseServer?: string;
  drmHeaders?: Record<string, string>;
  drmCertificateUrl?: string;
  drmContentId?: string;
  referenceOnly?: boolean;
  sortOrder: number;
};

const TEST_STREAMS: TestStreamSeed[] = [
  {
    id: 'hls-bbb-abr',
    title: 'Big Buck Bunny - ABR ladder (240p-1080p)',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    features: ['abr'],
    provider: 'Mux Test Streams',
    note: 'Five muxed variants; good baseline for quality switching and start-level hints.',
    sortOrder: 1,
  },
  {
    id: 'hls-bbb-480p',
    title: 'Big Buck Bunny - single 480p variant',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/x36xhzz/url_6/193039199_mp4_h264_aac_hq_7.m3u8',
    features: ['abr'],
    provider: 'Mux Test Streams',
    note: 'No ladder: quality rows should stay empty/disabled.',
    sortOrder: 2,
  },
  {
    id: 'hls-tos-imsc',
    title: 'Tears of Steel - IMSC/TTML captions',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/tos_ismc/main.m3u8',
    features: ['abr', 'captions', 'imsc', 'multi-audio'],
    provider: 'Mux Test Streams',
    note: 'Two subtitle renditions (TTML from WebVTT + segmented TTML) and a separate audio rendition.',
    sortOrder: 3,
  },
  {
    id: 'hls-sample-aes',
    title: 'Big Buck Bunny - SAMPLE-AES encrypted',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/bbbAES/playlists/sample_aes/index.m3u8',
    features: ['abr', 'encrypted'],
    provider: 'Mux Test Streams',
    note: 'Clear-key SAMPLE-AES: confirms Shaka decrypts without host-supplied DRM.',
    sortOrder: 4,
  },
  {
    id: 'hls-pts-shift',
    title: 'DK Turntable - PTS shifted by 2.3s',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/pts_shift/master.m3u8',
    features: ['abr', 'timestamp-offset'],
    provider: 'Mux Test Streams',
    note: 'Exercises A/V sync, seek and resume with a non-zero start timestamp.',
    sortOrder: 5,
  },
  {
    id: 'hls-ad-discontinuity',
    title: 'Ad insertion - discontinuity / event stream',
    protocol: 'hls',
    url: 'https://test-streams.mux.dev/dai-discontinuity-deltatre/manifest.m3u8',
    features: ['abr', 'discontinuity'],
    provider: 'Mux Test Streams',
    note: 'EXT-X-DISCONTINUITY boundaries; useful alongside scheduled adBreaks.',
    sortOrder: 6,
  },
  {
    id: 'hls-angel-one',
    title: 'Angel One - 6 audio languages, 4 subtitle languages',
    protocol: 'hls',
    url: 'https://storage.googleapis.com/shaka-demo-assets/angel-one-hls/hls.m3u8',
    features: ['abr', 'multi-audio', 'captions'],
    provider: 'Shaka demo assets',
    note: 'en/de/it/fr/es + 5.1 English; WebVTT in en/el/fr/pt-BR. Best multi-track test.',
    sortOrder: 7,
  },
  {
    id: 'hls-bipbop-advanced',
    title: 'Apple BipBop - advanced (AAC + AC-3, subtitles, CC)',
    protocol: 'hls',
    url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8',
    features: ['abr', 'multi-audio', 'captions', 'closed-captions'],
    provider: 'Apple HLS examples',
    note: 'Two audio codec groups, WebVTT subtitles and CLOSED-CAPTIONS="cc1".',
    sortOrder: 8,
  },
  {
    id: 'dash-bbb-30fps',
    title: 'Big Buck Bunny - 30fps ABR ladder',
    protocol: 'dash',
    url: 'https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd',
    features: ['abr'],
    provider: 'Akamai / DASH-IF',
    note: 'Static MPD with a wide bitrate ladder.',
    sortOrder: 9,
  },
  {
    id: 'dash-livesim-ato10',
    title: 'Live simulation - 10s availability time offset',
    protocol: 'dash',
    url: 'https://livesim.dashif.org/livesim/ato_10/testpic_2s/Manifest.mpd',
    features: ['abr', 'live'],
    provider: 'DASH-IF live simulator',
    note: 'Rolling 2s segments; pass isLive to the player to verify the LIVE badge and Go Live button.',
    isLive: true,
    sortOrder: 10,
  },
  {
    id: 'dash-envivio',
    title: 'Envivio Dash3 - legacy profile',
    protocol: 'dash',
    url: 'https://dash.akamaized.net/envivio/EnvivioDash3/manifest.mpd',
    features: ['abr'],
    provider: 'Akamai / DASH-IF',
    note: 'Older packaging style for compatibility regression checks.',
    sortOrder: 11,
  },
  {
    id: 'dash-sintel',
    title: 'Sintel - DASH (MP4 only)',
    protocol: 'dash',
    url: 'https://storage.googleapis.com/shaka-demo-assets/sintel-mp4-only/dash.mpd',
    features: ['abr'],
    provider: 'Shaka demo assets',
    note: 'Short clip; handy for fast playlist and seek sweeps.',
    sortOrder: 12,
  },
  {
    id: 'dash-angel-one-widevine',
    title: 'Angel One — Widevine-protected DASH',
    protocol: 'dash',
    url: 'https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine/dash.mpd',
    features: ['abr', 'drm'],
    provider: 'Shaka demo assets',
    note: 'Requires a browser with Widevine; host-supplied DRM config only when a licence server exists.',
    drmType: 'widevine',
    drmLicenseServer: 'https://cwip-shaka-proxy.appspot.com/no_auth',
    sortOrder: 13,
  },
  {
    id: 'mp4-mdn-flower',
    title: 'Flower - small CC0 MP4',
    protocol: 'progressive',
    url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
    features: ['progressive'],
    provider: 'MDN',
    note: 'Tiny, reliable baseline for plain HTML5 <video> playback.',
    sortOrder: 14,
  },
  {
    id: 'mp4-w3c-sintel',
    title: 'Sintel trailer - MP4',
    protocol: 'progressive',
    url: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    features: ['progressive'],
    provider: 'W3C',
    note: 'Already used by the streaming demo and backend seed data.',
    sortOrder: 15,
  },
  {
    id: 'mp4-w3c-bunny',
    title: 'Big Buck Bunny trailer - MP4',
    protocol: 'progressive',
    url: 'https://media.w3.org/2010/05/bunny/trailer.mp4',
    features: ['progressive'],
    provider: 'W3C',
    note: "Fallback when Google's sample bucket is blocked.",
    sortOrder: 16,
  },
  {
    id: 'mp4-bbb-1080-1mb',
    title: 'Big Buck Bunny - 1080p, 1MB clip',
    protocol: 'progressive',
    url: 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_1MB.mp4',
    features: ['progressive'],
    provider: 'test-videos.co.uk',
    note: 'Small high-resolution clip for fast buffering/seek tests.',
    sortOrder: 17,
  },
  {
    id: 'mp4-blender-sintel-trailer',
    title: 'Sintel trailer - Blender (480p MP4)',
    protocol: 'progressive',
    url: 'https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4',
    features: ['progressive'],
    provider: 'Blender / Durian',
    note: 'Open-movie trailer hosted by Blender; alternate Sintel MP4 source.',
    sortOrder: 18,
  },
  {
    id: 'hls-skynewsau-live',
    title: 'Sky News Australia - live HLS',
    protocol: 'hls',
    url: 'https://skynewsau-live.akamaized.net/hls/live/2002689/skynewsau-extra1/master.m3u8',
    features: ['abr', 'live'],
    provider: 'Sky News Australia / Akamai',
    note: 'Public live news feed; availability/format may change over time.',
    isLive: true,
    sortOrder: 19,
  },
  {
    id: 'mp4-w3c-movie-300',
    title: 'Movie 300 - W3C sample MP4',
    protocol: 'progressive',
    url: 'https://media.w3.org/2010/05/video/movie_300.mp4',
    features: ['progressive'],
    provider: 'W3C',
    note: 'Short W3C sample clip used by the streaming demo.',
    sortOrder: 20,
  },
  {
    id: 'hls-bitmovin-sintel',
    title: 'Sintel - multi audio & subtitles (Bitmovin)',
    protocol: 'hls',
    url: 'https://bitmovin-a.akamaized.net/content/sintel/hls/playlist.m3u8',
    features: ['abr', 'multi-audio', 'captions'],
    provider: 'Bitmovin',
    note: 'Hostname did not resolve on 2026-11-28; use hls-angel-one for the same coverage.',
    referenceOnly: true,
    sortOrder: 101,
  },
  {
    id: 'mp4-google-bucket-bbb',
    title: 'Big Buck Bunny - Google sample bucket',
    protocol: 'progressive',
    url: 'https://storage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
    features: ['progressive'],
    provider: 'Google sample bucket',
    note: 'Returns 403 from this environment; use the W3C or MDN MP4 instead.',
    referenceOnly: true,
    sortOrder: 102,
  },
];

const TEST_STREAM_RESOURCES = [
  {
    id: 'mux',
    title: 'Mux Test Streams',
    url: 'https://test-streams.mux.dev/',
    note: 'ABR, ad-insertion, PTS shifts and encryption for hls.js.',
    sortOrder: 1,
  },
  {
    id: 'dash-if',
    title: 'DASH-IF Test Asset Database',
    url: 'https://testassets.dashif.org/',
    note: 'Hundreds of DASH vectors: timed text, multi-period, HEVC/AV1, DRM.',
    sortOrder: 2,
  },
  {
    id: 'bitmovin-samples',
    title: 'Bitmovin sample streams',
    url: 'https://bitmovin.com/blog/mpeg-dash-hls-examples-sample-streams/',
    note: 'Curated HLS/DASH sample lists.',
    sortOrder: 3,
  },
  {
    id: 'bitmovin-audio',
    title: 'Bitmovin multi-audio demo',
    url: 'https://bitmovin.com/demos/multi-audio-tracks/',
    note: 'Dynamic audio-language switching demos.',
    sortOrder: 4,
  },
  {
    id: 'svta',
    title: 'SVTA streaming media samples',
    url: 'https://university.svta.org/svta-streaming-industry-media-samples/',
    note: '170+ assets, including BBC R&D, Shaka samples and 4K HDR downloads.',
    sortOrder: 5,
  },
  {
    id: 'ottverse',
    title: 'OTTVerse free HLS/DASH lists',
    url: 'https://ottverse.com/free-hls-m3u8-test-urls/',
    note: 'Categorised .m3u8 and .mpd links by resolution/packaging.',
    sortOrder: 6,
  },
  {
    id: 'google-sample-catalog',
    title: 'Google sample video catalog',
    url: 'https://gist.github.com/jsturgis/3b19447b304616f18657',
    note: 'Direct MP4 links for Big Buck Bunny, Sintel, Tears of Steel and more.',
    sortOrder: 7,
  },
  {
    id: 'test-videos',
    title: 'Test-Videos.co.uk',
    url: 'https://test-videos.co.uk/bigbuckbunny/mp4-h264',
    note: 'Big Buck Bunny clips in H.264, AV1, WebM and Ogg at several sizes.',
    sortOrder: 8,
  },
];

async function main() {
  for (const stream of TEST_STREAMS) {
    const data = {
      title: stream.title,
      protocol: stream.protocol,
      url: stream.url,
      features: stream.features,
      provider: stream.provider,
      note: stream.note ?? null,
      isLive: stream.isLive ?? false,
      drmType: stream.drmType ?? null,
      drmLicenseServer: stream.drmLicenseServer ?? null,
      drmHeaders: stream.drmHeaders ?? Prisma.DbNull,
      drmCertificateUrl: stream.drmCertificateUrl ?? null,
      drmContentId: stream.drmContentId ?? null,
      referenceOnly: stream.referenceOnly ?? false,
      sortOrder: stream.sortOrder,
    };

    await prisma.testStream.upsert({
      where: { id: stream.id },
      create: { id: stream.id, ...data },
      update: data,
    });
  }

  for (const resource of TEST_STREAM_RESOURCES) {
    await prisma.testStreamResource.upsert({
      where: { id: resource.id },
      create: resource,
      update: resource,
    });
  }

  await prisma.testStreamCatalogMeta.upsert({
    where: { id: 'default' },
    create: { id: 'default', verifiedAt: '2026-11-28' },
    update: { verifiedAt: '2026-11-28' },
  });

  console.log(`Seeded ${TEST_STREAMS.length} test streams and ${TEST_STREAM_RESOURCES.length} resources.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
    await pool.end().catch(() => undefined);
  });
