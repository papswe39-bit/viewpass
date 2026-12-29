import type { DailyVideoTask, PlatformState, VipPackage } from '../types';
import type { VideoTitleKey } from '../i18n';

export function getTodayCycleKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getSecondsUntilNextMidnight(date = new Date()): number {
  const next = new Date(date);
  next.setHours(24, 0, 0, 0);
  return Math.max(1, Math.floor((next.getTime() - date.getTime()) / 1000));
}

export const TODAY_CYCLE_KEY = getTodayCycleKey();

export interface VipCatalogItem extends VipPackage {
  dailyEarningsUsdt: number;
  monthlyEarningsUsdt: number;
}

export const VIP_PACKAGES: VipPackage[] = [
  { level: 1, name: 'VIP 1', priceUsdt: 8, dailyVideos: 2, perViewUsdt: 0.17, dailyEarningsUsdt: 0.34, monthlyEarningsUsdt: 10.2, validityDays: 365, active: true },
  { level: 2, name: 'VIP 2', priceUsdt: 24, dailyVideos: 4, perViewUsdt: 0.25, dailyEarningsUsdt: 1.0, monthlyEarningsUsdt: 30, validityDays: 365, active: true },
  { level: 3, name: 'VIP 3', priceUsdt: 48, dailyVideos: 6, perViewUsdt: 0.34, dailyEarningsUsdt: 2.04, monthlyEarningsUsdt: 61.2, validityDays: 365, active: true },
  { level: 4, name: 'VIP 4', priceUsdt: 96, dailyVideos: 8, perViewUsdt: 0.5, dailyEarningsUsdt: 4.0, monthlyEarningsUsdt: 120, validityDays: 365, active: true },
  { level: 5, name: 'VIP 5', priceUsdt: 192, dailyVideos: 10, perViewUsdt: 0.8, dailyEarningsUsdt: 8.0, monthlyEarningsUsdt: 240, validityDays: 365, active: true },
  { level: 6, name: 'VIP 6', priceUsdt: 576, dailyVideos: 20, perViewUsdt: 1.2, dailyEarningsUsdt: 24.0, monthlyEarningsUsdt: 720, validityDays: 365, active: false, comingSoon: true },
  { level: 7, name: 'VIP 7', priceUsdt: 1152, dailyVideos: 40, perViewUsdt: 1.2, dailyEarningsUsdt: 48.0, monthlyEarningsUsdt: 1440, validityDays: 365, active: false, comingSoon: true },
  { level: 8, name: 'VIP 8', priceUsdt: 3456, dailyVideos: 50, perViewUsdt: 2.9, dailyEarningsUsdt: 145.0, monthlyEarningsUsdt: 4350, validityDays: 365, active: false, comingSoon: true },
  { level: 9, name: 'VIP 9', priceUsdt: 8640, dailyVideos: 50, perViewUsdt: 7.26, dailyEarningsUsdt: 363.0, monthlyEarningsUsdt: 10890, validityDays: 365, active: false, comingSoon: true },
  { level: 10, name: 'VIP 10', priceUsdt: 15552, dailyVideos: 50, perViewUsdt: 13.06, dailyEarningsUsdt: 653.0, monthlyEarningsUsdt: 19590, validityDays: 365, active: false, comingSoon: true },
];

const VIDEO_POOL: { titleKey: VideoTitleKey; title: string; clipIndex: number }[] = [
  { titleKey: 'smartContract', title: 'სმარტ-კონტრაქტის მიმოხილვა', clipIndex: 0 },
  { titleKey: 'web3Security', title: 'Web3 უსაფრთხოების ტრენინგი', clipIndex: 1 },
  { titleKey: 'liquidity', title: 'ლიკვიდობის მარშრუტიზაცია', clipIndex: 2 },
  { titleKey: 'stability', title: 'ქსელის სტაბილურობის შემოწმება', clipIndex: 3 },
  { titleKey: 'crossChain', title: 'ქროს-ჩეინ გადარიცხვები', clipIndex: 0 },
  { titleKey: 'audit', title: 'პროტოკოლის აუდიტი', clipIndex: 1 },
  { titleKey: 'oracles', title: 'დეცენტრალიზებული ორაკულები', clipIndex: 2 },
  { titleKey: 'fees', title: 'საკომისიოების ოპტიმიზაცია', clipIndex: 3 },
];

function daySeed(cycleKey: string): number {
  let hash = 0;
  for (let i = 0; i < (cycleKey ?? '').length; i += 1) {
    hash = (hash * 31 + cycleKey.charCodeAt(i)) % 100000;
  }
  return hash;
}

export function buildDailyVideosForLevel(quota: number, cycleKey = getTodayCycleKey()): DailyVideoTask[] {
  if (quota <= 0) return [];
  const offset = daySeed(cycleKey) % (Array.isArray(VIDEO_POOL) && VIDEO_POOL.length ? VIDEO_POOL.length : 1);

  return Array.from({ length: quota }, (_, index) => {
    const item = VIDEO_POOL[(offset + index) % (Array.isArray(VIDEO_POOL) && VIDEO_POOL.length ? VIDEO_POOL.length : 1)];
    return {
      id: `${cycleKey}-slot-${index + 1}`,
      cycleKey,
      slotIndex: index + 1,
      titleKey: item.titleKey,
      title: item.title,
      durationSec: 20,
      videoUrl: '',
      watchedSec: 0,
      confirmed: false,
    };
  });
}

export const INITIAL_STATE: PlatformState = {
  lang: 'ka',
  activeTab: 'dashboard',
  burgerOpen: false,
  profile: {
    id: '',
    handle: '',
    vipLevel: 1,
    twoFactorEnabled: false,
    referralCode: '',
  },
  balance: {
    availableUsdt: 0,
    lockedUsdt: 0,
    network: 'TRC20',
    depositAddress: '',
  },
  cycle: {
    cycleKey: TODAY_CYCLE_KEY,
    active: false,
    secondsRemaining: getSecondsUntilNextMidnight(),
    quota: 0,
    completedCount: 0,
  },
  videos: [],
  transactions: [],
  activeVideoModalId: null,
};