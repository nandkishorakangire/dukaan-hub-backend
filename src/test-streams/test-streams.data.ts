/**
 * Test stream catalog types.
 *
 * Data is stored in the database (see prisma migration
 * 20261214170000_test_streams_catalog) and served by TestStreamsService.
 * Keep ids/protocol/feature values stable: clients use them as keys/filters.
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

export type TestStreamDrm = {
  /** DRM scheme. Native maps to expo-video DRM type; web maps to a Shaka key system. */
  type: 'widevine' | 'playready' | 'fairplay';
  /** License server URL. */
  licenseServer: string;
  /** Optional license request headers (e.g. auth token). */
  headers?: Record<string, string>;
  /** FairPlay certificate URL (or server certificate URL for other systems when needed). */
  certificateUrl?: string;
  /** FairPlay content ID (skd://... or app-specific). */
  contentId?: string;
};

export type TestStream = {
  id: string;
  title: string;
  protocol: TestStreamProtocol;
  url: string;
  features: TestStreamFeature[];
  provider: string;
  note?: string;
  isLive?: boolean;
  /** DRM config for protected streams (demo/test streams may include public demo license endpoints). */
  drm?: TestStreamDrm;
};

export type TestStreamResource = {
  id: string;
  title: string;
  url: string;
  note: string;
};
