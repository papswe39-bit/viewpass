import type { DailyVideoTask } from '../types';
import type { VideoTitleKey } from '../i18n';

export interface VideoCatalogItem {
  id: string;
  titleKey: VideoTitleKey;
  defaultTitle: string;
  durationSec: number;
  youtubeId: string;
  videoUrl: string;
  fallbackIds?: string[];
}

// მხოლოდ შემოწმებული, embed-ზე თავსებადი სარეზერვო ID-ები
const SAFE_EMBED_IDS = [
  'aqz-KE-bpKQ', // Big Buck Bunny (Blender Foundation)
  'jNQXAC9IVRw', // Me at the zoo
  'M7lc1UVf-VE', // YouTube Developers Live (embed test)
];

function buildEmbedUrl(youtubeId: string, autoplay: boolean): string {
  const params = new URLSearchParams({
    autoplay: autoplay ? '1' : '0',
    mute: '1',
    playsinline: '1',
    rel: '0',
    modestbranding: '1',
  });
  return `https://www.youtube-nocookie.com/embed/${youtubeId}?${params.toString()}`;
}

export const DAILY_VIDEO_POOL: VideoCatalogItem[] = [
  {
    id: 'vid-smart-contract',
    titleKey: 'smartContract',
    defaultTitle: 'Smart Contract Brief',
    durationSec: 20,
    youtubeId: 'aqz-KE-bpKQ',
    videoUrl: buildEmbedUrl('aqz-KE-bpKQ', false),
    fallbackIds: ['M7lc1UVf-VE', 'jNQXAC9IVRw'],
  },
  {
    id: 'vid-web3-security',
    titleKey: 'web3Security',
    defaultTitle: 'Web3 Security Check',
    durationSec: 20,
    youtubeId: 'jNQXAC9IVRw',
    videoUrl: buildEmbedUrl('jNQXAC9IVRw', false),
    fallbackIds: ['aqz-KE-bpKQ', 'M7lc1UVf-VE'],
  },
  {
    id: 'vid-liquidity',
    titleKey: 'liquidity',
    defaultTitle: 'Liquidity Pool Overview',
    durationSec: 20,
    youtubeId: 'M7lc1UVf-VE',
    videoUrl: buildEmbedUrl('M7lc1UVf-VE', false),
    fallbackIds: ['aqz-KE-bpKQ', 'jNQXAC9IVRw'],
  },
  {
    id: 'vid-stability',
    titleKey: 'stability',
    defaultTitle: 'Stablecoin Reserve Report',
    durationSec: 20,
    youtubeId: 'aqz-KE-bpKQ',
    videoUrl: buildEmbedUrl('aqz-KE-bpKQ', false),
    fallbackIds: ['M7lc1UVf-VE', 'jNQXAC9IVRw'],
  },
  {
    id: 'vid-cross-chain',
    titleKey: 'crossChain',
    defaultTitle: 'Cross-Chain Routing',
    durationSec: 20,
    youtubeId: 'M7lc1UVf-VE',
    videoUrl: buildEmbedUrl('M7lc1UVf-VE', false),
    fallbackIds: ['aqz-KE-bpKQ', 'jNQXAC9IVRw'],
  },
  {
    id: 'vid-audit',
    titleKey: 'audit',
    defaultTitle: 'Protocol Audit Summary',
    durationSec: 20,
    youtubeId: 'jNQXAC9IVRw',
    videoUrl: buildEmbedUrl('jNQXAC9IVRw', false),
    fallbackIds: ['aqz-KE-bpKQ', 'M7lc1UVf-VE'],
  },
  {
    id: 'vid-oracles',
    titleKey: 'oracles',
    defaultTitle: 'Oracle Feed Telemetry',
    durationSec: 20,
    youtubeId: 'aqz-KE-bpKQ',
    videoUrl: buildEmbedUrl('aqz-KE-bpKQ', false),
    fallbackIds: ['M7lc1UVf-VE', 'jNQXAC9IVRw'],
  },
  {
    id: 'vid-fees',
    titleKey: 'fees',
    defaultTitle: 'Network Fee Optimization',
    durationSec: 20,
    youtubeId: 'M7lc1UVf-VE',
    videoUrl: buildEmbedUrl('M7lc1UVf-VE', false),
    fallbackIds: ['aqz-KE-bpKQ', 'jNQXAC9IVRw'],
  },
];

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pickDailyVideoItem(cycleKey: string, slotIndex: number): VideoCatalogItem {
  const idx = (hashString(cycleKey) + Math.max(0, slotIndex - 1)) % DAILY_VIDEO_POOL.length;
  return DAILY_VIDEO_POOL[idx];
}

export function extractYouTubeId(input?: string): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/(?:embed\/|v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

export function getVideoEmbedCandidates(video: DailyVideoTask): string[] {
  const picked = pickDailyVideoItem(video.cycleKey, video.slotIndex);
  const primary = extractYouTubeId(video.videoUrl) ?? picked.youtubeId;
  const ids = Array.from(
    new Set([primary, ...(picked.fallbackIds ?? []), ...SAFE_EMBED_IDS].filter(Boolean))
  );
  return ids;
}

export function resolveVideoEmbedUrl(
  video: DailyVideoTask,
  autoplay = true,
  fallbackIndex = 0
): string {
  const ids = getVideoEmbedCandidates(video);
  const chosenId = ids[Math.min(fallbackIndex, ids.length - 1)] ?? SAFE_EMBED_IDS[0];
  return buildEmbedUrl(chosenId, autoplay);
}export function resolveVideoThumbnail(video: DailyVideoTask): string {
  const picked = pickDailyVideoItem(video.cycleKey, video.slotIndex);
  const ytId = extractYouTubeId(video.videoUrl) ?? picked.youtubeId;
  return `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
}