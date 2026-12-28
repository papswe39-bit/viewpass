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
  'aqz-KE-bpKQ',
  'M7lc1UVf-VE',
  'jNQXAC9IVRw',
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

const POOL_SEED: Array<{
  id: string;
  titleKey: VideoTitleKey;
  defaultTitle: string;
  youtubeId: string;
  durationSec?: number;
}> = [
  { id: 'vid-smart-contract', titleKey: 'vidSmartContract', defaultTitle: 'Smart Contract Brief', youtubeId: 'aqz-KE-bpKQ', durationSec: 20 },
  { id: 'vid-web3-security', titleKey: 'vidWeb3Security', defaultTitle: 'Web3 Security Check', youtubeId: 'M7lc1UVf-VE', durationSec: 20 },
  { id: 'vid-liquidity', titleKey: 'vidLiquidity', defaultTitle: 'Liquidity Pool Overview', youtubeId: 'jNQXAC9IVRw', durationSec: 20 },
  { id: 'vid-stability', titleKey: 'vidStability', defaultTitle: 'Stablecoin Reserve Report', youtubeId: 'ysz5S6PUM-U', durationSec: 20 },
  { id: 'vid-cross-chain', titleKey: 'vidCrossChain', defaultTitle: 'Cross-Chain Routing', youtubeId: 'LXb3EKWsInQ', durationSec: 20 },
  { id: 'vid-audit', titleKey: 'vidAudit', defaultTitle: 'Protocol Audit Summary', youtubeId: 'dQw4w9WgXcQ', durationSec: 20 },
  { id: 'vid-oracle', titleKey: 'vidOracle', defaultTitle: 'Oracle Feed Telemetry', youtubeId: '9bZkp7q19f0', durationSec: 20 },
  { id: 'vid-fees', titleKey: 'vidFees', defaultTitle: 'Network Fee Optimization', youtubeId: 'kJQP7kiw5Fk', durationSec: 20 },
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
    videoUrl: buildEmbedUrl(item.youtubeId, false),
    fallbackIds: Array.from(new Set(fallbacks)),
  };
});

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function pickDailyVideoItem(cycleKey: string, slotIndex: number): VideoCatalogItem {
  const daySeed = hashString(cycleKey);
  const slotOffset = Math.max(0, slotIndex - 1) * 3;
  const idx = (daySeed + slotOffset) % DAILY_VIDEO_POOL.length;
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
  const primary = picked.youtubeId || extractYouTubeId(video.videoUrl);
  return Array.from(
    new Set([primary, ...(picked.fallbackIds ?? []), ...SAFE_EMBED_IDS].filter(Boolean) as string[])
  );
}

export function resolveVideoEmbedUrl(video: DailyVideoTask, autoplay = false, sourceOffset = 0): string {
  const candidates = getVideoEmbedCandidates(video);
  const safeOffset = Math.max(0, sourceOffset);
  const chosenId = candidates[safeOffset % candidates.length] ?? SAFE_EMBED_IDS[0];
  return buildEmbedUrl(chosenId, autoplay);
}

export function resolveVideoThumbnail(video: DailyVideoTask): string {
  const picked = pickDailyVideoItem(video.cycleKey, video.slotIndex);
  const ytId = picked.youtubeId || extractYouTubeId(video.videoUrl) || SAFE_EMBED_IDS[0];
  return `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
}