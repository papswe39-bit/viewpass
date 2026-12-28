export type Lang = 'ka' | 'en' | 'ru' | 'tr' | 'az' | 'de' | 'ar' | 'hi' | 'zh' | 'es' | 'fr';

export type NavTab = 'dashboard' | 'tasks' | 'vip' | 'balance' | 'profile';

export type NetworkType = 'TRC20' | 'BEP20';

export type VipActiveLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
export type VipPreviewLevel = never;
export type VipLevel = VipActiveLevel;

export type TransactionType = 'deposit' | 'withdrawal' | 'reward';
export type TransactionStatus = 'completed' | 'pending' | 'rejected';

export interface FinanceConfig {
  minDepositUsdt: number;
  minWithdrawUsdt: number;
  withdrawFeePercent: number;
  updatedAt?: string;
}

export interface VipPackage {
  level: VipLevel;
  name: string;
  priceUsdt: number;
  dailyVideos: number;
  perViewUsdt?: number;
  dailyEarningsUsdt: number;
  monthlyEarningsUsdt: number;
  validityDays: number;
  active: boolean;
  flagship?: boolean;
  comingSoon?: boolean;
}

export interface DailyVideoTask {
  id: string;
  cycleKey: string;
  slotIndex: number;
  title: string;
  titleKey?: import('./i18n').VideoTitleKey;
  durationSec: number;
  videoUrl: string;
  watchedSec: number;
  confirmed: boolean;
  confirmedAt?: string;
}

export interface CycleState {
  cycleKey: string;
  active: boolean;
  secondsRemaining: number;
  quota: number;
  completedCount: number;
}

export interface BalanceState {
  availableUsdt: number;
  lockedUsdt: number;
  network: NetworkType;
  depositAddress: string;
}

export interface TransactionItem {
  id: string;
  type: TransactionType;
  network: NetworkType | 'INTERNAL';
  amountUsdt: number;
  feeUsdt?: number;
  netAmountUsdt?: number;
  status: TransactionStatus;
  createdAt: string;
}

export interface UserProfile {
  id: string;
  handle: string;
  vipLevel: VipActiveLevel;
  twoFactorEnabled: boolean;
  referralCode: string;
}

export interface PlatformState {
  lang: Lang;
  activeTab: NavTab;
  burgerOpen: boolean;
  profile: UserProfile;
  balance: BalanceState;
  cycle: CycleState;
  videos: DailyVideoTask[];
  transactions: TransactionItem[];
  activeVideoModalId: string | null;
  financeConfig?: FinanceConfig;
}

export const VIP_DAILY_VIDEO_QUOTA: Record<VipActiveLevel, number> = {
  1: 2,
  2: 4,
  3: 6,
  4: 8,
  5: 10,
  6: 20,
  7: 40,
  8: 50,
  9: 50,
  10: 50,
};