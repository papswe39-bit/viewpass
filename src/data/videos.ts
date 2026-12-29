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

const SAFE_EMBED_IDS = [
  'ysz5S6PUM-U',
  'LXb3EKWsInQ',
  '3JZ_D3ELwOQ',
  'kJQP7kiw5Fk',
];

function buildEmbedUrl(youtubeId: string, autoplay: boolean): string {
  const params = new URLSearchParams({
    autoplay: autoplay ? '1' : '0',
    mute: '1',
    playsinline: '1',
    rel: '0',
    modestbranding: '1',
    enablejsapi: '1',
  });
  const origin =
    typeof window !== "undefined" && window.location && window.location.origin
      ? "&origin=" + encodeURIComponent(window.location.origin)
      : "";
  return "https://www.youtube-nocookie.com/embed/" + youtubeId + "?" + params.toString() + origin;
}

const POOL_SEED: Array<{
  id: string;
  titleKey: VideoTitleKey;
  defaultTitle: string;
  youtubeId: string;
  durationSec?: number;
}> = [
  { id: 'vid-smart-contract', titleKey: 'smartContract', defaultTitle: 'Task #1', youtubeId: 'ysz5S6PUM-U', durationSec: 20 },
  { id: 'vid-web3-security', titleKey: 'web3Security', defaultTitle: 'Task #2', youtubeId: 'LXb3EKWsInQ', durationSec: 20 },
  { id: 'vid-liquidity', titleKey: 'liquidity', defaultTitle: 'Task #3', youtubeId: '3JZ_D3ELwOQ', durationSec: 20 },
  { id: 'vid-stability', titleKey: 'stability', defaultTitle: 'Task #4', youtubeId: 'ysz5S6PUM-U', durationSec: 20 },
  { id: 'vid-cross-chain', titleKey: 'crossChain', defaultTitle: 'Task #5', youtubeId: 'dQw4w9WgXcQ', durationSec: 20 },
  { id: 'vid-audit', titleKey: 'audit', defaultTitle: 'Task #6', youtubeId: 'LXb3EKWsInQ', durationSec: 20 },
  { id: 'vid-oracle', titleKey: 'oracles', defaultTitle: 'Task #7', youtubeId: '3JZ_D3ELwOQ', durationSec: 20 },
  { id: 'vid-fees', titleKey: 'fees', defaultTitle: 'Task #8', youtubeId: 'kJQP7kiw5Fk', durationSec: 20 },
];

export const DAILY_VIDEO_POOL: VideoCatalogItem[] = POOL_SEED.map((item, idx) => {
  const fallbacks = POOL_SEED
    .filter((_, i) => i !== idx)
    .map((x) => x.youtubeId)
    .concat(SAFE_EMBED_IDS);
  return {
    id: item.id,
    titleKey: item.titleKey,
    defaultTitle: item.defaultTitle,
    durationSec: item.durationSec ?? 20,
    youtubeId: item.youtubeId,
    videoUrl: `https://www.youtube.com/watch?v=${item.youtubeId}`,
    fallbackIds: Array.from(new Set(fallbacks)),
  };
});

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < (input ?? '').length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function pickDailyVideoItem(cycleKey: string, slotIndex: number): VideoCatalogItem {
  const daySeed = hashString(cycleKey);
  const slotOffset = Math.max(0, slotIndex - 1) * 3;
  const idx = (daySeed + slotOffset) % (Array.isArray(DAILY_VIDEO_POOL) && DAILY_VIDEO_POOL.length ? DAILY_VIDEO_POOL.length : 1);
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
  const fromDb = extractYouTubeId(video.videoUrl);
  const primary = fromDb || picked.youtubeId;
  return Array.from(
    new Set([primary, picked.youtubeId, ...(picked.fallbackIds ?? []), ...SAFE_EMBED_IDS].filter(Boolean) as string[])
  );
}

export function resolveVideoEmbedUrl(video: DailyVideoTask, autoplay = false, sourceOffset = 0): string {
  const candidates = getVideoEmbedCandidates(video);
  const safeOffset = Math.max(0, sourceOffset);
  const chosenId = candidates[safeOffset % (Array.isArray(candidates) && candidates.length ? candidates.length : 1)] ?? SAFE_EMBED_IDS[0];
  return buildEmbedUrl(chosenId, autoplay);
}

const thumbCache = new Map<string, string>();

export function resolveVideoThumbnail(video: DailyVideoTask): string {
  const cacheKey = `${video.id}|${video.cycleKey}|${video.slotIndex}|${video.videoUrl || ''}`;
  const cached = thumbCache.get(cacheKey);
  if (cached) return cached;
  const picked = pickDailyVideoItem(video.cycleKey, video.slotIndex);
  const ytId = extractYouTubeId(video.videoUrl) || picked.youtubeId || SAFE_EMBED_IDS[0];
  const url = "https://i.ytimg.com/vi/" + ytId + "/hqdefault.jpg";
  thumbCache.set(cacheKey, url);
  return url;
}