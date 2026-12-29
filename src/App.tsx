import { upsertRemoteDailyCycle } from './lib/dailyCycleSync';
import {
  supabase,
  fetchDailyVideosFromSupabase,
  type DailyVideoTaskRow,
} from './lib/supabase';
import { useEffect, useRef, useState, Component, type ErrorInfo, type ReactNode } from 'react';
import { ArrowLeft, Bell, CheckCircle2, ChevronDown, Copy, Crown, Home, LogOut, Menu, Pause, Play, ShieldCheck, User, Users, Wallet, Eye, EyeOff, X } from 'lucide-react';
import heroBanner from './assets/hero.png';
import { COPY, LANG_OPTIONS } from './i18n';
import {
  buildDailyVideosForLevel,
  getSecondsUntilNextMidnight,
  getTodayCycleKey,
  INITIAL_STATE,
  VIP_PACKAGES,
} from './data/seed';
import {
  pickDailyVideoItem,
  resolveVideoEmbedUrl,
  resolveVideoThumbnail,
} from './data/videos';

import { VIP_DAILY_VIDEO_QUOTA } from './types';
import { AuthScreen } from './components/AuthScreen';
import type {
  DailyVideoTask,
  FinanceConfig,
  Lang,
  NavTab,
  PlatformState,
  TransactionType,
  VipActiveLevel,
  VipPackage,
} from './types';

const STORAGE_KEY = 'vp_viewpass_state_v2';
const FINANCE_CONFIG_STORAGE_KEY = 'vp_finance_config_v1';
const SESSION_KEY = 'viewpass_auth_session_v1';

type VerifiedAuthSession = {
  email: string;
  sessionToken: string;
  verifiedAt: number;
};

function loadAuthSession(): VerifiedAuthSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VerifiedAuthSession>;
    if (!parsed?.email || !parsed?.sessionToken || typeof parsed.verifiedAt !== 'number') {
      return null;
    }
    return {
      email: parsed.email,
      sessionToken: parsed.sessionToken,
      verifiedAt: parsed.verifiedAt,
    };
  } catch {
    return null;
  }
}

const DEFAULT_FINANCE_CONFIG: FinanceConfig = {
  minDepositUsdt: 10,
  minWithdrawUsdt: 5,
  withdrawFeePercent: 8,
};

function loadFinanceConfig(): FinanceConfig {
  try {
    const raw = window.localStorage.getItem(FINANCE_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_FINANCE_CONFIG;
    const parsed = JSON.parse(raw) as Partial<FinanceConfig>;
    return {
      minDepositUsdt:
        typeof parsed.minDepositUsdt === 'number' && parsed.minDepositUsdt >= 0
          ? parsed.minDepositUsdt
          : DEFAULT_FINANCE_CONFIG.minDepositUsdt,
      minWithdrawUsdt:
        typeof parsed.minWithdrawUsdt === 'number' && parsed.minWithdrawUsdt >= 0
          ? parsed.minWithdrawUsdt
          : DEFAULT_FINANCE_CONFIG.minWithdrawUsdt,
      withdrawFeePercent:
        typeof parsed.withdrawFeePercent === 'number' && parsed.withdrawFeePercent >= 0
          ? parsed.withdrawFeePercent
          : DEFAULT_FINANCE_CONFIG.withdrawFeePercent,
    };
  } catch {
    return DEFAULT_FINANCE_CONFIG;
  }
}

function hashCycleKey(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildRotatingVideosForCycle(quota: number, cycleKey: string): DailyVideoTask[] {
  const baseTasks = buildDailyVideosForLevel(quota, cycleKey);
  const seed = hashCycleKey(cycleKey);
  const usedIds = new Set<string>();

  return baseTasks.map((task, idx) => {
    const slotIndex = task.slotIndex || idx + 1;
    let item = pickDailyVideoItem(cycleKey, slotIndex + (seed % 97));
    if (usedIds.has(item.id)) {
      for (let offset = 1; offset <= 30; offset++) {
        const candidate = pickDailyVideoItem(cycleKey, slotIndex + offset + (seed % 97));
        if (!usedIds.has(candidate.id)) {
          item = candidate;
          break;
        }
      }
    }
    usedIds.add(item.id);
    return {
      ...task,
      slotIndex,
      titleKey: item.titleKey,
      title: item.defaultTitle,
      durationSec: item.durationSec,
      videoUrl: item.videoUrl,
      watchedSec: 0,
      confirmed: false,
      confirmedAt: undefined,
    };
  });
}

function mapSupabaseRowsToVideoTasks(
  rows: DailyVideoTaskRow[] | null | undefined,
  prevVideos: DailyVideoTask[] | null | undefined
): DailyVideoTask[] {
  const safePrev = Array.isArray(prevVideos) ? prevVideos : [];
  if (!Array.isArray(rows) || rows.length === 0) return safePrev;
  const prevById = new Map(safePrev.map((v) => [v.id, v]));

  const mapped = rows.map((row, idx) => {
    const prev = prevById.get(row.video_id);
    const confirmed = Boolean(row.confirmed_at) || Boolean(prev?.confirmed);
    const watchedSec = Math.max(Number(row.watched_sec ?? 0) || 0, Number(prev?.watchedSec ?? 0) || 0);

    return {
      ...(prev ?? {}),
      id: row.video_id,
      slotIndex: (() => {
        const raw = Number(row.slot_index);
        if (Number.isFinite(raw) && raw >= 1) return Math.floor(raw);
        if (Number.isFinite(raw) && raw === 0) return idx + 1;
        return idx + 1;
      })(),
      titleKey: row.title_key || prev?.titleKey || "",
      title: (row.fallback_title && row.fallback_title.trim()) || "Video",
      videoUrl: (row.playback_url && row.playback_url.trim()) || "",
      durationSec: Number(row.duration_sec) || Number(prev?.durationSec) || 30,
      watchedSec,
      confirmed,
      confirmedAt: row.confirmed_at ?? prev?.confirmedAt,
    } as DailyVideoTask;
  });
  const byId = new Map<string, DailyVideoTask>();
  for (const item of mapped) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  const sorted = Array.from(byId.values()).sort(
    (a, b) => (Number(a.slotIndex) || 0) - (Number(b.slotIndex) || 0)
  );
  return sorted.map((item, i) => ({ ...item, slotIndex: i + 1 }));
}

type ScreenView = NavTab | 'team';
type ReferralTier = 1 | 2 | 3;

interface ReferralMember {
  id: string;
  name: string;
  tier: ReferralTier;
  vipLevel: number;
  volumeUsdt: number;
  bonusEarnedUsdt: number;
  active: boolean;
}

const DEMO_REFERRALS: ReferralMember[] = [
  { id: 'r1', name: 'giorgi_v', tier: 1, vipLevel: 3, volumeUsdt: 620, bonusEarnedUsdt: 43.4, active: true },
  { id: 'r2', name: 'nino_m', tier: 1, vipLevel: 2, volumeUsdt: 340, bonusEarnedUsdt: 19.2, active: true },
  { id: 'r3', name: 'luka_t', tier: 2, vipLevel: 2, volumeUsdt: 410, bonusEarnedUsdt: 16.4, active: true },
  { id: 'r4', name: 'mari_k', tier: 2, vipLevel: 1, volumeUsdt: 220, bonusEarnedUsdt: 8.1, active: true },
  { id: 'r5', name: 'saba_d', tier: 3, vipLevel: 1, volumeUsdt: 250, bonusEarnedUsdt: 7.4, active: false },
];

type VpLang11 = 'en' | 'ru' | 'ka' | 'tr' | 'az' | 'de' | 'ar' | 'hi' | 'zh' | 'es' | 'fr';

const VP_EXTRA_I18N: Record<string, Record<VpLang11, string>> = {
  all: { en: 'All', ru: 'Все', ka: 'ყველა', tr: 'Tümü', az: 'Hamısı', de: 'Alle', ar: 'الكل', hi: 'सभी', zh: '全部', es: 'Todos', fr: 'Tout' },
  myBalance: { en: 'My Balance', ru: 'Мой баланс', ka: 'ჩემი ბალანსი', tr: 'Bakiyem', az: 'Balansım', de: 'Mein Guthaben', ar: 'رصيدي', hi: 'मेरा बैलेंस', zh: '我的余额', es: 'Mi saldo', fr: 'Mon solde' },
  todayEarnings: { en: "Today's Earnings", ru: 'Сегодняшний доход', ka: 'დღევანდელი შემოსავალი', tr: 'Bugünkü kazanç', az: 'Bugünkü qazanc', de: 'Heutiger Ertrag', ar: 'أرباح اليوم', hi: 'आज की कमाई', zh: '今日收益', es: 'Ganancias de hoy', fr: 'Revenus du jour' },
  totalEarnings: { en: 'Total Earnings', ru: 'Общий доход', ka: 'ჯამური შემოსავალი', tr: 'Toplam kazanç', az: 'Ümumi qazanc', de: 'Gesamtertrag', ar: 'إجمالي الأرباح', hi: 'कुल कमाई', zh: '总收益', es: 'Ganancias totales', fr: 'Revenus totaux' },
  missionCenter: { en: 'Mission Center', ru: 'Центр миссий', ka: 'მისიების ცენტრი', tr: 'Görev merkezi', az: 'Missiya mərkəzi', de: 'Mission-Center', ar: 'مركز المهام', hi: 'मिशन सेंटर', zh: '任务中心', es: 'Centro de misiones', fr: 'Centre de missions' },
  open: { en: 'Open', ru: 'Открыть', ka: 'გახსნა', tr: 'Aç', az: 'Aç', de: 'Öffnen', ar: 'فتح', hi: 'खोलें', zh: '打开', es: 'Abrir', fr: 'Ouvrir' },
  back: { en: 'Back', ru: 'Назад', ka: 'უკან', tr: 'Geri', az: 'Geri', de: 'Zurück', ar: 'رجوع', hi: 'पीछे', zh: '返回', es: 'Atrás', fr: 'Retour' },
  directL1: { en: 'Direct (L1)', ru: 'Прямые (L1)', ka: 'პირდაპირი (L1)', tr: 'Doğrudan (L1)', az: 'Birbaşa (L1)', de: 'Direkt (L1)', ar: 'مباشر (L1)', hi: 'सीधे (L1)', zh: '直推 (L1)', es: 'Directos (L1)', fr: 'Directs (L1)' },
  teamL1L3: { en: 'Team (L1–L3)', ru: 'Команда (L1–L3)', ka: 'გუნდური (L1–L3)', tr: 'Ekip (L1–L3)', az: 'Komanda (L1–L3)', de: 'Team (L1–L3)', ar: 'الفريق (L1–L3)', hi: 'टीम (L1–L3)', zh: '团队 (L1–L3)', es: 'Equipo (L1–L3)', fr: 'Équipe (L1–L3)' },
  claimed: { en: 'Claimed', ru: 'Получено', ka: 'მიღებულია', tr: 'Alındı', az: 'Alındı', de: 'Beansprucht', ar: 'تم الاستلام', hi: 'दावा किया गया', zh: '已领取', es: 'Reclamado', fr: 'Réclamé' },
  claim: { en: 'Claim', ru: 'Забрать', ka: 'აღება', tr: 'Talep et', az: 'Tələb et', de: 'Beanspruchen', ar: 'مطالبة', hi: 'प्राप्त करें', zh: '领取', es: 'Reclamar', fr: 'Réclamer' },
  inProgress: { en: 'In progress', ru: 'В процессе', ka: 'მიმდინარეობს', tr: 'Devam ediyor', az: 'Davam edir', de: 'In Bearbeitung', ar: 'قيد التنفيذ', hi: 'प्रगति में', zh: '进行中', es: 'En curso', fr: 'En cours' },
  active: { en: 'Active', ru: 'Активен', ka: 'აქტიური', tr: 'Aktif', az: 'Aktiv', de: 'Aktiv', ar: 'نشط', hi: 'सक्रिय', zh: '活跃', es: 'Activo', fr: 'Actif' },
  inactive: { en: 'Inactive', ru: 'Неактивен', ka: 'არააქტიური', tr: 'Pasif', az: 'Qeyri-aktiv', de: 'Inaktiv', ar: 'غير نشط', hi: 'निष्क्रिय', zh: '未激活', es: 'Inactivo', fr: 'Inactif' },
  amountUsdt: { en: 'Amount (USDT)', ru: 'Сумма (USDT)', ka: 'თანხა (USDT)', tr: 'Tutar (USDT)', az: 'Məbləğ (USDT)', de: 'Betrag (USDT)', ar: 'المبلغ (USDT)', hi: 'राशि (USDT)', zh: '金额 (USDT)', es: 'Monto (USDT)', fr: 'Montant (USDT)' },
  tierStatus: { en: 'Tier status', ru: 'Статус уровня', ka: 'დონის სტატუსი', tr: 'Seviye durumu', az: 'Səviyyə statusu', de: 'Level-Status', ar: 'حالة المستوى', hi: 'स्तर स्थिति', zh: '等级状态', es: 'Estado de nivel', fr: 'Statut du niveau' },
  deposit: { en: 'Deposit', ru: 'Пополнить', ka: 'დეპოზიტი', tr: 'Yatır', az: 'Artır', de: 'Einzahlen', ar: 'إيداع', hi: 'जमा करें', zh: '充值', es: 'Depositar', fr: 'Déposer' },
  withdraw: { en: 'Withdraw', ru: 'Вывести', ka: 'თანხის გატანა', tr: 'Çek', az: 'Çıxar', de: 'Abheben', ar: 'سحب', hi: '提现', zh: '提现', es: 'Retirar', fr: 'Retirer' },
  whitelistOk: { en: 'Withdrawal whitelist address updated.', ru: 'Адрес белого списка для вывода сохранён.', ka: 'გატანის whitelist მისამართი შენახულია.', tr: 'Çekim whitelist adresi güncellendi.', az: 'Çıxarış whitelist ünvanı yeniləndi.', de: 'Whitelist-Adresse für Auszahlungen aktualisiert.', ar: 'تم تحديث عنوان القائمة البيضاء للسحب.', hi: 'निकासी व्हाइटलिस्ट पता अपडेट किया गया।', zh: '提现白名单地址已更新。', es: 'Dirección de whitelist para retiro actualizada.', fr: 'Adresse whitelist de retrait mise à jour.' },
  availBal: { en: 'Available balance', ru: 'Доступный баланс', ka: 'ხელმისაწვდომი ბალანსი', tr: 'Kullanılabilir bakiye', az: 'Mövcud balans', de: 'Verfügbares Guthaben', ar: 'الرصيد المتاح', hi: 'उपलब्ध बैलेंस', zh: '可用余额', es: 'Saldo disponible', fr: 'Solde disponible' },
  walletAddr: { en: 'Wallet address', ru: 'Адрес кошелька', ka: 'საფულის მისამართი', tr: 'Cüzdan adresi', az: 'Pul kisəsi ünvanı', de: 'Wallet-Adresse', ar: 'عنوان المحفظة', hi: 'वॉलेट पता', zh: '钱包地址', es: 'Dirección de billetera', fr: 'Adresse du portefeuille' },
  genDepositAddr: { en: 'Generate Deposit Address', ru: 'Создать адрес пополнения', ka: 'შევსების მისამართის გენერაცია', tr: 'Yatırım adresi oluştur', az: 'Depozit ünvanı yarat', de: 'Einzahlungsadresse erstellen', ar: 'إنشاء عنوان إيداع', hi: 'डिपॉज़िट पता बनाएं', zh: '生成充值地址', es: 'Generar dirección de depósito', fr: 'Générer une adresse de dépôt' },
  minDepositDynamic: { en: 'Minimum deposit: {min} USDT', ru: 'Минимальный депозит: {min} USDT', ka: 'მინიმალური შევსება: {min} USDT', tr: 'Minimum yatırım: {min} USDT', az: 'Minimum depozit: {min} USDT', de: 'Mindesteinzahlung: {min} USDT', ar: 'الحد الأدنى للإيداع: {min} USDT', hi: 'न्यूनतम जमा: {min} USDT', zh: '最低充值：{min} USDT', es: 'Depósito mínimo: {min} USDT', fr: 'Dépôt minimum : {min} USDT' },
  depositNoHash: { en: 'Unique address is generated after amount', ru: 'Уникальный адрес создаётся после выбора суммы', ka: 'უნიკალური მისამართი გენერირდება თანხის შემდეგ', tr: 'Tutar sonrası benzersiz adres oluşur', az: 'Məbləğdən sonra unikal ünvan yaradılır', de: 'Einmalige Adresse nach dem Betrag', ar: 'يتم إنشاء عنوان فريد بعد المبلغ', hi: 'राशि के बाद यूनिक पता बनता है', zh: '输入金额后生成专属地址', es: 'Dirección única tras el monto', fr: 'Adresse unique après le montant' },
  withdrawFeeRecv: { en: 'Fee: {fee} USDT · Receive: {recv} USDT', ru: 'Комиссия: {fee} USDT · Получите: {recv} USDT', ka: 'საკომისიო: {fee} USDT · მიიღებს: {recv} USDT', tr: 'Komisyon: {fee} USDT · Alınacak: {recv} USDT', az: 'Komissiya: {fee} USDT · Alınacaq: {recv} USDT', de: 'Gebühr: {fee} USDT · Erhalt: {recv} USDT', ar: 'الرسوم: {fee} USDT · ستستلم: {recv} USDT', hi: 'शुल्क: {fee} USDT · प्राप्त होगा: {recv} USDT', zh: '手续费：{fee} USDT · 到账：{recv} USDT', es: 'Comisión: {fee} USDT · Recibirás: {recv} USDT', fr: 'Frais : {fee} USDT · Reçu : {recv} USDT' },
  withdrawProcessing: { en: 'Processing: 5-30 min. Min withdrawal: {min} USDT. Verify address.', ru: 'Время обработки: 5–30 мин. Минимум вывода: 5 USDT. Проверьте адрес.', ka: 'დამუშავების დრო: 5-30 წუთი. მინიმალური გატანა: 5 USDT. გადაამოწმეთ მისამართი.', tr: 'İşlem süresi: 5–30 dk. Min. çekim: 5 USDT. Adresi kontrol edin.', az: 'Emal müddəti: 5–30 dəq. Min. çıxarış: 5 USDT. Ünvanı yoxlayın.', de: 'Bearbeitungszeit: 5–30 Min. Min. Auszahlung: 5 USDT. Adresse prüfen.', ar: 'مدة المعالجة: 5–30 دقيقة. الحد الأدنى للسحب: 5 USDT. تحقق من العنوان.', hi: 'प्रोसेसिंग: 5–30 मिनट। न्यूनतम निकासी: 5 USDT। पता जांचें।', zh: '处理时间：5–30分钟。最低提现：5 USDT。请核对地址。', es: 'Tiempo: 5–30 min. Mín. retiro: 5 USDT. Verifica la dirección.', fr: 'Délai : 5–30 min. Min. retrait : 5 USDT. Vérifiez l’adresse.' },
  copyAddress: { en: 'Copy', ru: 'Копировать', ka: 'კოპირება', tr: 'Kopyala', az: 'Kopyala', de: 'Kopieren', ar: 'نسخ', hi: 'कॉपी करें', zh: '复制', es: 'Copiar', fr: 'Copier' },
  copied: { en: 'Copied', ru: 'Скопировано', ka: 'დაკოპირდა', tr: 'Kopyalandı', az: 'Kopyalandı', de: 'Kopiert', ar: 'تم النسخ', hi: 'कॉपी हो गया', zh: '已复制', es: 'Copiado', fr: 'Copié' },
  confirmDeposit: { en: 'Confirm Deposit', ru: 'Подтвердить пополнение', ka: 'შევსების დადასტურება', tr: 'Yatırımı onayla', az: 'Depoziti təsdiqlə', de: 'Einzahlung bestätigen', ar: 'تأكيد الإيداع', hi: 'जमा की पुष्टि करें', zh: '确认充值', es: 'Confirmar depósito', fr: 'Confirmer le dépôt' },
  invoiceCreatedPending: { en: 'Invoice created ({amt} USDT) · Pending', ru: 'Счёт создан ({amt} USDT) · Ожидание', ka: 'ინვოისი შეიქმნა ({amt} USDT) · მოლოდინში', tr: 'Fatura oluşturuldu ({amt} USDT) · Beklemede', az: 'İnvoys yaradıldı ({amt} USDT) · Gözləmədə', de: 'Rechnung erstellt ({amt} USDT) · Ausstehend', ar: 'تم إنشاء الفاتورة ({amt} USDT) · قيد الانتظار', hi: 'इनवॉइस बना ({amt} USDT) · लंबित', zh: '账单已生成 ({amt} USDT) · 待确认', es: 'Factura creada ({amt} USDT) · Pendiente', fr: 'Facture créée ({amt} USDT) · En attente' },
  depositConfirmed: { en: 'Deposit confirmed ({amt} USDT)', ru: 'Пополнение подтверждено ({amt} USDT)', ka: 'დეპოზიტი დადასტურდა ({amt} USDT)', tr: 'Yatırım onaylandı ({amt} USDT)', az: 'Depozit təsdiqləndi ({amt} USDT)', de: 'Einzahlung bestätigt ({amt} USDT)', ar: 'تم تأكيد الإيداع ({amt} USDT)', hi: 'जमा की पुष्टि हो गई ({amt} USDT)', zh: '充值已确认 ({amt} USDT)', es: 'Depósito confirmado ({amt} USDT)', fr: 'Dépôt confirmé ({amt} USDT)' },
  awaitingConfirmations: { en: 'Awaiting blockchain confirmation ({count} confirmations)', ru: 'Ожидание подтверждения блокчейна ({count} подтверждений)', ka: 'ბლოკჩეინის დადასტურების მოლოდინში ({count} დადასტურება)', tr: 'Blokzincir onayı bekleniyor ({count} onay)', az: 'Blokçeyn təsdiqi gözlənilir ({count} təsdiq)', de: 'Warte auf Blockchain-Bestätigung ({count} Bestätigungen)', ar: 'في انتظار تأكيد البلوكشين ({count} تأكيدات)', hi: 'ब्लॉकचेन पुष्टि की प्रतीक्षा ({count} पुष्टि)', zh: '等待区块链确认（{count} 次确认）', es: 'Esperando confirmación en blockchain ({count} confirmaciones)', fr: 'En attente de confirmation blockchain ({count} confirmations)' },
};

function vpT(lang: string, key: string, ka: string, en: string): string {
  const code = (lang || 'en').toLowerCase().split('-')[0] as VpLang11;
  const map = VP_EXTRA_I18N[key];
  if (map && map[code]) return map[code];
  if (code === 'ka') return ka;
  if (code === 'en') return en;
  return en;
}

const VP_MISSION_LABELS: Record<VpLang11, { invite: string; vipMember: string; activation: string }> = {
  en: { invite: 'Invite', vipMember: 'VIP member', activation: 'VIP activation' },
  ru: { invite: 'Пригласите', vipMember: 'VIP-участников', activation: 'активаций VIP' },
  ka: { invite: 'მოიწვიე', vipMember: 'VIP წევრი', activation: 'VIP აქტივაცია' },
  tr: { invite: 'Davet et', vipMember: 'VIP üye', activation: 'VIP aktivasyonu' },
  az: { invite: 'Dəvət et', vipMember: 'VIP üzv', activation: 'VIP aktivləşdirmə' },
  de: { invite: 'Lade ein', vipMember: 'VIP-Mitglieder', activation: 'VIP-Aktivierungen' },
  ar: { invite: 'ادعُ', vipMember: 'أعضاء VIP', activation: 'تفعيلات VIP' },
  hi: { invite: 'आमंत्रित करें', vipMember: 'VIP सदस्य', activation: 'VIP सक्रियण' },
  zh: { invite: '邀请', vipMember: '位 VIP 会员', activation: '次 VIP 激活' },
  es: { invite: 'Invita a', vipMember: 'miembros VIP', activation: 'activaciones VIP' },
  fr: { invite: 'Invitez', vipMember: 'membres VIP', activation: 'activations VIP' },
};

function vpMissionTitle(lang: string, title: string): string {
  const code = ((lang || 'en').toLowerCase().split('-')[0] as VpLang11);
  if (code === 'ka') return title;
  const lbl = VP_MISSION_LABELS[code] || VP_MISSION_LABELS.en;
  let out = title;
  out = out.replace(/მოიწვიე\s+(\d+)\s+VIP\s+წევრი/g, (_, n) => `${lbl.invite} ${n} ${lbl.vipMember}`);
  out = out.replace(/(\d+)\s+VIP\s+აქტივაცია/g, (_, n) => `${n} ${lbl.activation}`);
  return out;
}

function nowLabel() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function loadInitialState(): PlatformState {
  const todayKey = getTodayCycleKey();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        ...INITIAL_STATE,
        lang: 'en' as Lang,
        cycle: { ...INITIAL_STATE.cycle, cycleKey: todayKey },
        videos: buildRotatingVideosForCycle(INITIAL_STATE.cycle.quota, todayKey),
      };
    }
    const parsed = JSON.parse(raw) as Partial<PlatformState>;
    const rawQuota = parsed.cycle?.quota;
    const baseQuota = typeof rawQuota === 'number' && rawQuota > 0 ? rawQuota : (VIP_DAILY_VIDEO_QUOTA[(parsed.profile?.vipLevel as keyof typeof VIP_DAILY_VIDEO_QUOTA) ?? 1] ?? 2);
    const isSameCycle = parsed.cycle?.cycleKey === todayKey;

    const videos =
      isSameCycle && Array.isArray(parsed.videos) && parsed.videos.length > 0
        ? parsed.videos
        : buildRotatingVideosForCycle(baseQuota, todayKey);

    return {
      ...INITIAL_STATE,
      ...parsed,
      burgerOpen: false,
      activeVideoModalId: null,
      profile: { ...INITIAL_STATE.profile, ...parsed.profile },
      balance: { ...INITIAL_STATE.balance, ...parsed.balance },
      cycle: {
        ...INITIAL_STATE.cycle,
        ...parsed.cycle,
        cycleKey: todayKey,
        secondsRemaining: isSameCycle
          ? Math.max(1, parsed.cycle?.secondsRemaining ?? getSecondsUntilNextMidnight())
          : getSecondsUntilNextMidnight(),
        completedCount: isSameCycle ? parsed.cycle?.completedCount ?? 0 : 0,
      },
      videos,
      transactions:
        Array.isArray(parsed.transactions) && parsed.transactions.length > 0
          ? parsed.transactions
          : (Array.isArray(INITIAL_STATE.transactions) ? INITIAL_STATE.transactions : []),
    };
  } catch {
    return {
      ...INITIAL_STATE,
      cycle: { ...INITIAL_STATE.cycle, cycleKey: todayKey },
      videos: buildRotatingVideosForCycle(INITIAL_STATE.cycle.quota, todayKey),
    };
  }
}

async function syncDailyCycleNow(payload: {
  cycleKey: string;
  vipLevel: number;
  quota: number;
  completedCount: number;
  videos: unknown[];
}) {
  try {
    const { data } = await supabase.auth.getUser();
    const uid = data?.user?.id;
    if (!uid) return;
    await upsertRemoteDailyCycle(uid, {
      cycleKey: payload.cycleKey,
      vipLevel: payload.vipLevel,
      quota: payload.quota,
      completedCount: payload.completedCount,
      videos: payload.videos as never,
    });
  } catch {
    // ignore offline/network fallback
  }
}

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("AppErrorBoundary caught:", error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, color: "#fca5a5", background: "#0b1411", minHeight: "100vh", fontFamily: "monospace" }}>
          <h3>Render Error</h3>
          <pre style={{ whiteSpace: "pre-wrap" }}>{this.state.error.message}</pre>
          <button
            type="button"
            onClick={() => {
              try { localStorage.removeItem("vp_viewpass_state_v2"); localStorage.removeItem("viewpass_auth_session_v1"); } catch {}
              location.reload();
            }}
          >
            Reset State & Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppInner() {
  const [state, setState] = useState<PlatformState>(loadInitialState);
  const [hideBalance, setHideBalance] = useState(false);
  const [financeConfig] = useState<FinanceConfig>(loadFinanceConfig);
  const [screen, setScreen] = useState<ScreenView>(loadInitialState().activeTab);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(true);
  const [embedFallbackIdx, setEmbedFallbackIdx] = useState(0);
  const [useDirectVideoFallback, setUseDirectVideoFallback] = useState(false);
  const [taskFilter, setTaskFilter] = useState<'all' | 'pending' | 'done'>('all');
  const [balanceSubView, setBalanceSubView] = useState<'overview' | 'deposit' | 'withdraw'>('overview');
  const [teamSubView, setTeamSubView] = useState<"overview" | "missions">("overview");
  const [missionTab, setMissionTab] = useState<"direct" | "team">("direct");
  const [claimedMissions, setClaimedMissions] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem("vp_claimed_missions_v1") || "{}");
    } catch {
      return {};
    }
  });

    const [txFilter, setTxFilter] = useState<'all' | TransactionType>('all');
  const [teamTierFilter, setTeamTierFilter] = useState<'all' | ReferralTier>('all');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [depositAmount, setDepositAmount] = useState(String(Math.max(10, financeConfig.minDepositUsdt)));
  const [activeDepositInvoice, setActiveDepositInvoice] = useState<{ id: string; amountUsdt: number; network: 'TRC20' | 'BEP20'; createdAt: string } | null>(null);
    const [withdrawAddress, setWithdrawAddress] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadNotifs, setUnreadNotifs] = useState(2);

  const [whitelistTrc20, setWhitelistTrc20] = useState(() => {
    try { return window.localStorage.getItem('vp_whitelist_trc20') ?? ''; } catch { return ''; }
  });
  const [whitelistBep20, setWhitelistBep20] = useState(() => {
    try { return window.localStorage.getItem('vp_whitelist_bep20') ?? ''; } catch { return ''; }
  });
  const [savedWhitelists, setSavedWhitelists] = useState<{ TRC20: string; BEP20: string }>(() => {
    try {
      return {
        TRC20: window.localStorage.getItem('vp_saved_trc20') ?? '',
        BEP20: window.localStorage.getItem('vp_saved_bep20') ?? '',
      };
    } catch {
      return { TRC20: '', BEP20: '' };
    }
  });
  const [openSecPanel, setOpenSecPanel] = useState<'trc20' | 'bep20' | 'password' | null>(null);
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [securityNotice, setSecurityNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const langWrapRef = useRef<HTMLDivElement>(null);
  const [authSession, setAuthSession] = useState<VerifiedAuthSession | null>(loadAuthSession);

  const isKa = state.lang === 'ka';
  const t = COPY[state.lang] ?? COPY.en;
  const effectiveQuota = (state.cycle?.quota ?? 0) > 0 ? (state.cycle?.quota ?? 0) : (VIP_DAILY_VIDEO_QUOTA[(state.profile?.vipLevel ?? 1)] ?? 2);
  const currentLangMeta = LANG_OPTIONS.find((l) => l.code === state.lang) ?? LANG_OPTIONS[0];
  const currentVipPkg =
    VIP_PACKAGES.find((p) => p.level === (state.profile?.vipLevel ?? 1)) ?? VIP_PACKAGES[0];
  const rewardPerVideo = Number(
    (
      currentVipPkg.perViewUsdt ??
      currentVipPkg.dailyEarningsUsdt / Math.max(1, currentVipPkg.dailyVideos)
    ).toFixed(2)
  );

  useEffect(() => {
    let cancelled = false;
    const userId = authSession?.email || state.profile?.id || 'guest';

    (async () => {
      const rows = await fetchDailyVideosFromSupabase({
        userId,
        vipLevel: (state.profile?.vipLevel ?? 1),
        dailyQuota: effectiveQuota,
        antiRepeatDays: 7,
      });

      if (cancelled || !rows || rows.length === 0) return;

      setState((prev) => {
        const prevList = Array.isArray(prev.videos) ? prev.videos : [];
        const nextVideos = mapSupabaseRowsToVideoTasks(rows, prevList);
        const completedCount = nextVideos.filter((v) => v.confirmed).length;
        return {
          ...prev,
          cycle: {
            ...prev.cycle,
            cycleKey: rows[0].utc_day_key || prev.cycle.cycleKey,
            quota: rows.length,
            completedCount,
          },
          videos: nextVideos,
        };
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [authSession?.email, state.profile?.id, state.cycle.cycleKey, (state.profile?.vipLevel ?? 1), effectiveQuota]);

  const FALLBACK_VIDEO_KEYS = [
    'smartContract', 'web3Security', 'liquidity', 'stability',
    'crossChain', 'audit', 'oracles', 'fees',
  ] as const;

  const getVideoTitle = (video: DailyVideoTask) => {
    const key =
      video.titleKey ??
      FALLBACK_VIDEO_KEYS[(Math.max(1, video.slotIndex) - 1) % FALLBACK_VIDEO_KEYS.length];
    return t.videoTitles[key] ?? video.title;
  };

  const secText = {
    title: t.securityTitle,
    saveWhitelist: t.saveWhitelist,
    savedLabel: t.savedLabel,
    currentPass: t.currentPass,
    newPass: t.newPass,
    confirmPass: t.confirmPass,
    changePass: t.changePass,
    twoFaUpdated: vpT(state.lang, 'auto_MkZBIHN0', '2FA სტატუსი განახლდა.', '2FA status updated.'),
    whitelistOk: vpT(state.lang, 'whitelistOk', 'გატანის whitelist მისამართი შენახულია.', 'Withdrawal whitelist address updated.'),
    passShort: isKa ? 'მიმდინარე პაროლი სავალდებულოა; ახალი — მინ. 6 სიმბოლო.' : 'Current password required; new password min 6 chars.',
    passMismatch: vpT(state.lang, 'auto_TmV3IHBh', 'ახალი პაროლები არ ემთხვევა.', 'New passwords do not match.'),
    passOk: vpT(state.lang, 'auto_UGFzc3dv', 'პაროლი განახლდა მიმდინარე სესიისთვის.', 'Password updated for this session.'),
  };

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  };

  const toggleTwoFactor = () => {
    setState((prev) => ({
      ...prev,
      profile: { ...prev.profile, twoFactorEnabled: !prev.profile.twoFactorEnabled },
    }));
    setSecurityNotice({ ok: true, text: secText.twoFaUpdated });
  };

  const handleSaveNetworkWhitelist = (network: 'TRC20' | 'BEP20') => {
    const raw = network === 'TRC20' ? whitelistTrc20 : whitelistBep20;
    const trimmed = raw.trim();
    const valid =
      network === 'TRC20'
        ? /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(trimmed)
        : /^0x[a-fA-F0-9]{40}$/.test(trimmed);

    if (!valid) {
      setSecurityNotice({ ok: false, text: t.invalidAddr(network) });
      return;
    }

    setSavedWhitelists((prev) => ({ ...prev, [network]: trimmed }));
    try {
      window.localStorage.setItem(`vp_whitelist_${network.toLowerCase()}`, trimmed);
      window.localStorage.setItem(`vp_saved_${network.toLowerCase()}`, trimmed);
    } catch {}
    setSecurityNotice({ ok: true, text: `${network} · ${t.whitelistOk}` });
  };

  const handlePasswordChange = () => {
    if (!currentPass || newPass.length < 6) {
      setSecurityNotice({ ok: false, text: secText.passShort });
      return;
    }
    if (newPass !== confirmPass) {
      setSecurityNotice({ ok: false, text: secText.passMismatch });
      return;
    }
    setCurrentPass('');
    setNewPass('');
    setConfirmPass('');
    setSecurityNotice({ ok: true, text: secText.passOk });
  };

  const handleLogout = () => {
    try {
      window.localStorage.removeItem(SESSION_KEY);
      window.localStorage.removeItem('vp_demo_auth');
    } catch {}
    setLangMenuOpen(false);
    setNotificationsOpen(false);
    setState((prev) => ({ ...prev, burgerOpen: false, activeVideoModalId: null }));
    setAuthSession(null);
    showToast(t.logoutDone);
  };

  useEffect(() => {
    try {
      const { burgerOpen: _b, activeVideoModalId: _v, ...persistable } = state;
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(persistable));
    } catch {}
  }, [state]);

  useEffect(() => {
    const syncCycleOnReturn = () => {
      if (document.visibilityState === "hidden") return;
      const todayKey = getTodayCycleKey();
      setState((prev) => {
        const nextQuota = prev.cycle.quota > 0 ? prev.cycle.quota : (VIP_DAILY_VIDEO_QUOTA[prev.profile.vipLevel] ?? 2);
        const cycleChanged = prev.cycle.cycleKey !== todayKey;
        const quotaMismatch = !Array.isArray(prev.videos) || prev.videos.length !== nextQuota;
        if (!cycleChanged && !quotaMismatch) return prev;
        return { ...prev, cycle: { ...prev.cycle, cycleKey: todayKey } };
      });
    };
    syncCycleOnReturn();
    document.addEventListener("visibilitychange", syncCycleOnReturn);
    window.addEventListener("focus", syncCycleOnReturn);
    return () => {
      document.removeEventListener("visibilitychange", syncCycleOnReturn);
      window.removeEventListener("focus", syncCycleOnReturn);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = state.lang;
  }, [state.lang]);

  useEffect(() => {
    if (!langMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (langWrapRef.current && !langWrapRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [langMenuOpen]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setState((prev) => {
        const todayKey = getTodayCycleKey();
        const nextQuota = prev.cycle.quota > 0 ? prev.cycle.quota : (VIP_DAILY_VIDEO_QUOTA[prev.profile.vipLevel] ?? 2);
        const cycleChanged = prev.cycle.cycleKey !== todayKey;
        const quotaMismatch = !Array.isArray(prev.videos) || prev.videos.length !== nextQuota;
        if (!cycleChanged && !quotaMismatch && prev.cycle.secondsRemaining <= 1) {
          return { ...prev, cycle: { ...prev.cycle, secondsRemaining: getSecondsUntilNextMidnight() } };
        }
        if (cycleChanged || quotaMismatch) {
          return {
            ...prev,
            cycle: {
              ...prev.cycle,
              cycleKey: todayKey,
              quota: nextQuota,
              secondsRemaining: getSecondsUntilNextMidnight(),
              completedCount: 0,
            },
            videos: buildRotatingVideosForCycle(nextQuota, todayKey),
          };
        }
        return { ...prev, cycle: { ...prev.cycle, secondsRemaining: prev.cycle.secondsRemaining - 1 } };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!state.activeVideoModalId || !videoPlaying) return;
    const id = window.setInterval(() => {
      setState((prev) => ({
        ...prev,
        videos: prev.videos.map((v) =>
          v.id === prev.activeVideoModalId && v.watchedSec < v.durationSec
            ? { ...v, watchedSec: v.watchedSec + 1 }
            : v
        ),
      }));
    }, 1000);
    return () => window.clearInterval(id);
  }, [state.activeVideoModalId, videoPlaying]);

  const activeVideo = (Array.isArray(state.videos) ? state.videos : []).find((v) => v.id === state.activeVideoModalId) ?? null;

  const openScreen = (next: ScreenView) => {
    setLangMenuOpen(false);
    setNotificationsOpen(false);
    setScreen(next);
    setState((prev) => ({ ...prev, activeTab: next === 'team' ? prev.activeTab : next, burgerOpen: false }));
  };

  const selectLang = (lang: Lang) => {
    try { window.localStorage.setItem('vp_lang_manual', '1'); } catch {}
    setState((prev) => ({ ...prev, lang }));
    setLangMenuOpen(false);
  };

  const openVideoModal = (videoId: string) => {
    setEmbedFallbackIdx(0);
    setUseDirectVideoFallback(false);
    setVideoPlaying(true);
    setState((prev) => ({ ...prev, activeVideoModalId: videoId }));
  };

  const confirmVideoTask = (videoId: string) => {
    const reward = rewardPerVideo;
    setState((prev) => {
      const target = prev.videos.find((v) => v.id === videoId);
      if (!target || target.confirmed || target.watchedSec < target.durationSec) return prev;

      const updatedVideos = prev.videos.map((v) =>
        v.id === videoId ? { ...v, confirmed: true, confirmedAt: new Date().toISOString() } : v
      );
      const completedCount = updatedVideos.filter((v) => v.confirmed).length;
      void syncDailyCycleNow({
        cycleKey: prev.cycle.cycleKey || getTodayCycleKey(),
        vipLevel: Number(prev.profile?.vipLevel ?? 1),
        quota: Number(prev.cycle?.quota ?? updatedVideos.length),
        completedCount,
        videos: updatedVideos,
      });

      return {
        ...prev,
        videos: updatedVideos,
        cycle: { ...prev.cycle, completedCount },
        balance: { ...prev.balance, availableUsdt: Number((prev.balance.availableUsdt + reward).toFixed(2)) },
        transactions: [
          { id: `tx-${Date.now()}`, type: 'reward', network: 'INTERNAL', amountUsdt: reward, status: 'completed', createdAt: nowLabel() },
          ...prev.transactions,
        ],
        activeVideoModalId: null,
      };
    });
    showToast(`+${reward.toFixed(2)} USDT`);
  };

  const activateVip = (pkg: VipPackage) => {
    if (!pkg.active || pkg.comingSoon) return;
    const level = pkg.level as VipActiveLevel;
    if ((state.profile?.vipLevel ?? 1) === level) return;
    if ((state.balance?.availableUsdt ?? 0) < pkg.priceUsdt) {
      showToast(t.insufficientBalance);
      return;
    }
    const nextQuota = VIP_DAILY_VIDEO_QUOTA[level];
    const todayKey = getTodayCycleKey();
    const nextVideos = buildRotatingVideosForCycle(nextQuota, todayKey);

    setState((prev) => ({
      ...prev,
      profile: { ...prev.profile, vipLevel: level },
      balance: { ...prev.balance, availableUsdt: Number((prev.balance.availableUsdt - pkg.priceUsdt).toFixed(2)) },
      cycle: { ...prev.cycle, cycleKey: todayKey, quota: nextQuota, completedCount: 0 },
      videos: nextVideos,
      transactions: [
        { id: `tx-${Date.now()}`, type: 'withdrawal', network: 'INTERNAL', amountUsdt: pkg.priceUsdt, status: 'completed', createdAt: nowLabel() },
        ...prev.transactions,
      ],
    }));
    showToast(`${pkg.name} · OK`);
  };

  const handleCopyAddress = async () => {
    try { await navigator.clipboard.writeText(state.balance.depositAddress); } catch {}
    showToast(t.copied);
  };

  const handleCopyReferral = async () => {
    try { await navigator.clipboard.writeText(state.profile.referralCode); } catch {}
    showToast(t.copied);
  };

  const handleTestDeposit = () => {
    const parsed = Number(depositAmount);
    const amount = Number.isFinite(parsed) && parsed >= financeConfig.minDepositUsdt
      ? Number(parsed.toFixed(2))
      : Math.max(10, financeConfig.minDepositUsdt);
    const invoiceId = `dep-${Date.now()}`;
    const createdAt = nowLabel();
    const network = state.balance.network;
    setActiveDepositInvoice({ id: invoiceId, amountUsdt: amount, network, createdAt });
    setState((prev) => ({
      ...prev,
      transactions: [{ id: invoiceId, type: 'deposit', network, amountUsdt: amount, status: 'pending', createdAt }, ...prev.transactions],
    }));
    showToast(
      isKa
        ? `ინვოისი შეიქმნა (${amount.toFixed(2)} USDT) · მოლოდინში`
        : vpT(state.lang, 'invoiceCreatedPending', '', 'Invoice created ({amt} USDT) · Pending').replace('{amt}', amount.toFixed(2)),
    );
  };

  const handleCheckDepositStatus = async () => {
    if (!activeDepositInvoice) return;
    try {
      const resp = await fetch('/api/deposits/check-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoiceId: activeDepositInvoice.id,
          network: activeDepositInvoice.network,
          expectedAmountUsdt: activeDepositInvoice.amountUsdt,
          depositAddress: state.balance.depositAddress,
        }),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data) {
        showToast('Failed to check deposit status');
        return;
      }
      if (data.status === 'confirmed' && data.txHash) {
        const credited = typeof data.creditedUsdt === 'number' && data.creditedUsdt > 0 ? data.creditedUsdt : 0;
        setState((prev) => ({
          ...prev,
          balance: { ...prev.balance, availableUsdt: Number((prev.balance.availableUsdt + credited).toFixed(2)) },
          transactions: prev.transactions.map((tx) => tx.id === activeDepositInvoice.id ? { ...tx, status: 'completed' } : tx),
        }));
        setActiveDepositInvoice(null);
        showToast(`Deposit confirmed (${activeDepositInvoice.amountUsdt.toFixed(2)} USDT)`);
        return;
      }
      showToast(`Awaiting blockchain confirmation (${data.confirmations ?? 0} confirmations)`);
    } catch {
      showToast('Network error checking deposit status');
    }
  };

  const handleWithdrawSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(state.profile?.vipLevel ?? 1) || (state.profile?.vipLevel ?? 1) < 1) {
      showToast('Active VIP package required to withdraw');
      return;
    }
    const trimmedAddr = withdrawAddress.trim();
    if (!trimmedAddr) {
      showToast('Enter a withdrawal address');
      return;
    }
    const amount = Number(withdrawAmount);
    if (!Number.isFinite(amount) || amount < financeConfig.minWithdrawUsdt) {
      showToast(`Min withdraw: ${financeConfig.minWithdrawUsdt} USDT`);
      return;
    }
    const fee = Number((amount * (financeConfig.withdrawFeePercent / 100)).toFixed(2));
    if (amount > (state.balance?.availableUsdt ?? 0)) {
      showToast(t.insufficientBalance);
      return;
    }
    setState((prev) => ({
      ...prev,
      balance: {
        ...prev.balance,
        availableUsdt: Number((prev.balance.availableUsdt - amount).toFixed(2)),
        lockedUsdt: Number((prev.balance.lockedUsdt + amount).toFixed(2)),
      },
      transactions: [
        { id: `tx-${Date.now()}`, type: 'withdrawal', network: prev.balance.network, amountUsdt: amount, feeUsdt: fee, netAmountUsdt: amount, status: 'pending', createdAt: nowLabel() },
        ...prev.transactions,
      ],
    }));
    setWithdrawAmount('');
    setWithdrawAddress('');
    showToast(`${t.withdraw}: -${amount.toFixed(2)} USDT`);
  };

  const parsedWithdrawPreview = Number(withdrawAmount);
  const previewFee = Number.isFinite(parsedWithdrawPreview) && parsedWithdrawPreview > 0
    ? Number((parsedWithdrawPreview * (financeConfig.withdrawFeePercent / 100)).toFixed(2))
    : 0;
  const previewTotal = Number.isFinite(parsedWithdrawPreview) && parsedWithdrawPreview > 0
    ? Number((parsedWithdrawPreview + previewFee).toFixed(2))
    : 0;

  const safeTx = Array.isArray(state.transactions) ? state.transactions : [];
  const filteredTx = txFilter === 'all' ? safeTx : safeTx.filter((tx) => tx.type === txFilter);
  const visibleReferrals = teamTierFilter === 'all' ? DEMO_REFERRALS : DEMO_REFERRALS.filter((m) => m.tier === teamTierFilter);
  const tierCounts = {
    1: DEMO_REFERRALS.filter((m) => m.tier === 1).length,
    2: DEMO_REFERRALS.filter((m) => m.tier === 2).length,
    3: DEMO_REFERRALS.filter((m) => m.tier === 3).length,
  };

  const navItems: { id: NavTab; label: string; Icon: typeof Home }[] = [
    { id: 'dashboard', label: t.nav.dashboard, Icon: Home },
    { id: 'tasks', label: t.nav.tasks, Icon: Play },
    { id: 'vip', label: t.nav.vip, Icon: Crown },
    { id: 'balance', label: t.nav.balance, Icon: Wallet },
    { id: 'profile', label: t.nav.profile, Icon: User },
  ];

  const visibleVideos = (Array.isArray(state.videos) ? state.videos : [])
    .filter((v) => (taskFilter === 'pending' ? !v.confirmed : taskFilter === 'done' ? v.confirmed : true))
    .slice()
    .sort((a, b) => (Number(a.slotIndex) || 0) - (Number(b.slotIndex) || 0));

  const renderVideoList = (showProgress: boolean) => (
    <div className="vp-task-list">
      {visibleVideos.map((video) => {
        const pct = Math.min(100, (video.watchedSec / video.durationSec) * 100);
        return (
          <div className={`vp-task-card ${video.confirmed ? 'is-done' : ''}`} key={video.id}>
            <div
              className="vp-task-thumb"
              style={{ backgroundImage: `linear-gradient(180deg, rgba(10, 16, 13, 0.16), rgba(10, 16, 13, 0.58)), url(${resolveVideoThumbnail(video)})`, backgroundSize: 'cover', backgroundPosition: 'center' }}
            >
              <span className="vp-task-thumb-tag">VIP {(state.profile?.vipLevel ?? 1)}</span>
              <span className="vp-task-thumb-play"><Play size={18} fill="currentColor" /></span>
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="vp-task-title">{getVideoTitle(video)}</div>
              <div className="vp-task-meta">
                #{video.slotIndex} · {showProgress ? `${video.watchedSec}/${video.durationSec}s` : `${video.durationSec}s`} · {t.rewardLabel} +${rewardPerVideo.toFixed(2)}
              </div>
              {showProgress && (
                <div className="vp-task-mini-bar"><div style={{ width: `${video.confirmed ? 100 : pct}%` }} /></div>
              )}
            </div>
            <button className={`vp-pill-btn ${video.confirmed ? 'done' : ''}`} onClick={() => openVideoModal(video.id)} disabled={video.confirmed}>
              {video.confirmed ? t.completed : t.watch}
            </button>
          </div>
        );
      })}
    </div>
  );

  if (!authSession) {
    return (
      <AuthScreen
        lang={state.lang}
        onLangChange={selectLang}
        onAuthenticated={({ email, sessionToken, verifiedAt }) => {
          if (!sessionToken) return;
          const nextSession: VerifiedAuthSession = { email, sessionToken, verifiedAt: verifiedAt ?? Date.now() };
          try {
            window.localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
            window.localStorage.removeItem('vp_demo_auth');
          } catch {}
          setState((prev) => ({
            ...prev,
            profile: { ...prev.profile, handle: email.includes('@') ? `@${email.split('@')[0]}` : prev.profile.handle },
          }));
          setAuthSession(nextSession);
        }}
      />
    );
  }

  return (
    <div className="vp-shell">
      <header className="vp-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <button className="vp-icon-btn" aria-label="Menu" onClick={() => setState((prev) => ({ ...prev, burgerOpen: true }))}>
            <Menu size={18} />
          </button>
          <div className="vp-header-brand"><span className="vp-header-dot" /><span>{t.brand}</span></div>
        </div>

        <div className="vp-header-actions">
          <button
            className="vp-icon-btn vp-bell-btn"
            aria-label={t.notificationsTitle}
            onClick={() => { setLangMenuOpen(false); setNotificationsOpen(true); setUnreadNotifs(0); }}
          >
            <Bell size={18} />
            {unreadNotifs > 0 && <span className="vp-bell-dot" />}
          </button>

          <div className="vp-lang-wrap" ref={langWrapRef}>
            <button className="vp-lang-trigger" onClick={() => setLangMenuOpen((o) => !o)} aria-expanded={langMenuOpen}>
              <span>{currentLangMeta.flag}</span><span>{currentLangMeta.short}</span><ChevronDown size={14} />
            </button>
            {langMenuOpen && (
              <div className="vp-lang-menu" role="menu">
                {LANG_OPTIONS.map((opt) => (
                  <button key={opt.code} className={`vp-lang-option ${state.lang === opt.code ? 'active' : ''}`} onClick={() => selectLang(opt.code as Lang)}>
                    <span className="vp-lang-left"><span>{opt.flag}</span><span>{opt.native}</span></span>
                    <span>{opt.short}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="vp-layout">
        <aside className="vp-sidebar vp-card">
          <div className="vp-task-meta" style={{ marginTop: 0 }}>{state.profile.handle}</div>
          <div style={{ fontSize: '1.05rem', fontWeight: 800 }}>VIP {(state.profile?.vipLevel ?? 1)} · {(state.cycle?.completedCount ?? 0)}/{effectiveQuota}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
            {navItems.map(({ id, label, Icon }) => (
              <button key={id} className={`vp-nav-btn ${screen === id ? 'active' : ''}`} onClick={() => openScreen(id)}>
                <Icon size={18} /><span>{label}</span>
              </button>
            ))}
            <button className={`vp-nav-btn ${screen === 'team' ? 'active' : ''}`} onClick={() => openScreen('team')}>
              <Users size={18} /><span>{t.myTeam}</span>
            </button>
          </div>
        </aside>

        <main className="vp-main">
          {screen === 'dashboard' && (
            <>
              <div className="vp-banner"><img src={heroBanner} alt={t.brand} /></div>
              <section className="vp-card">
                <div className="vp-section-head">
                  <h2 className="vp-section-title">{t.dailyVideos}</h2>
                  <span className="vp-task-meta">{(state.cycle?.completedCount ?? 0)}/{effectiveQuota}</span>
                </div>
                {renderVideoList(false)}
              </section>
            </>
          )}

          {screen === 'tasks' && (
            <section className="vp-card">
              <div className="vp-tasks-hero">
                <div className="vp-section-head" style={{ marginBottom: 0 }}>
                  <h2 className="vp-section-title">{t.dailyVideos}</h2>
                  <span className="vp-tether-badge">{(state.cycle?.completedCount ?? 0)}/{effectiveQuota}</span>
                </div>
                <div className="vp-chips">
                  {(['all', 'pending', 'done'] as const).map((key) => (
                    <button key={key} type="button" className={`vp-chip ${taskFilter === key ? 'active' : ''}`} onClick={() => setTaskFilter(key)}>
                      {key === 'all' ? t.allTx : key === 'pending' ? t.watch : t.completed}
                    </button>
                  ))}
                </div>
              </div>
              {renderVideoList(true)}
            </section>
          )}

          {screen === 'vip' && (
            <section className="vp-card">
              <div className="vp-vip-grid">
                {VIP_PACKAGES.map((pkg) => {
                  const isCurrent = (state.profile?.vipLevel ?? 1) === pkg.level;
                  const isLocked = !pkg.active || Boolean(pkg.comingSoon);
                  return (
                    <div key={pkg.level} className={`vp-vip-card ${isCurrent ? 'current' : !isLocked ? 'active' : 'locked'}`}>
                      <div className="vp-vip-top">
                        <span style={{ fontWeight: 800 }}>{pkg.name}</span>
                        <span className={`vp-status ${isCurrent ? 'pending' : !isLocked ? 'completed' : 'rejected'}`}>
                          {isCurrent ? t.vipCurrentBadge : !isLocked ? t.vipActiveBadge : t.vipComingSoon}
                        </span>
                      </div>
                      <div className="vp-vip-price">${pkg.priceUsdt.toLocaleString()} USDT</div>
                      {!isLocked ? (
                        <button className={`vp-pill-btn ${isCurrent ? 'done' : ''}`} style={{ width: '100%' }} disabled={isCurrent} onClick={() => activateVip(pkg)}>
                          {isCurrent ? t.vipCurrentBadge : t.vipActivate}
                        </button>
                      ) : (
                        <div className="vp-vip-lock-pill">{t.lockedBadge}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {screen === 'balance' && (
            <section className="vp-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>{(state.balance?.availableUsdt ?? 0).toFixed(2)} USDT</strong>
                <button type="button" className="vp-pill-btn" onClick={() => setHideBalance((v) => !v)}>
                  {hideBalance ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              <div className="vp-actions-row" style={{ marginTop: 10 }}>
                <button type="button" className="vp-btn-primary" onClick={() => setBalanceSubView('deposit')}>{t.deposit}</button>
                <button type="button" className="vp-btn-secondary" onClick={() => setBalanceSubView('withdraw')}>{t.withdraw}</button>
              </div>
              {balanceSubView === 'deposit' && (
                <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
                  <input className="vp-input" type="number" value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} />
                  <button type="button" className="vp-btn-primary" onClick={handleTestDeposit}>{vpT(state.lang, 'genDepositAddr', '', 'Generate Deposit Address')}</button>
                  {activeDepositInvoice && (
                    <div style={{ display: 'grid', gap: 6 }}>
                      <div className="vp-addr-box">
                        <span className="vp-addr-text">{state.balance.depositAddress}</span>
                        <button type="button" className="vp-pill-btn" onClick={handleCopyAddress}><Copy size={13} /> {t.copyAddress}</button>
                      </div>
                      <button type="button" className="vp-btn-primary" onClick={handleCheckDepositStatus}>{vpT(state.lang, 'confirmDeposit', '', 'Confirm Deposit')}</button>
                    </div>
                  )}
                </div>
              )}
              {balanceSubView === 'withdraw' && (
                <form onSubmit={handleWithdrawSubmit} style={{ marginTop: 12, display: 'grid', gap: 8 }}>
                  <input className="vp-input" placeholder={t.withdrawAddress} value={withdrawAddress} onChange={(e) => setWithdrawAddress(e.target.value)} />
                  <input className="vp-input" type="number" placeholder={t.withdrawAmount} value={withdrawAmount} onChange={(e) => setWithdrawAmount(e.target.value)} />
                  <div className="vp-task-meta">Fee: {previewFee.toFixed(2)} · Total: {previewTotal.toFixed(2)} USDT</div>
                  <button className="vp-btn-primary" type="submit">{t.submitWithdraw}</button>
                </form>
              )}
              <div style={{ marginTop: 12 }}>
                <div className="vp-chips">
                  {(['all', 'deposit', 'withdrawal', 'reward'] as const).map((key) => (
                    <button key={key} type="button" className={`vp-chip ${txFilter === key ? 'active' : ''}`} onClick={() => setTxFilter(key)}>
                      {key === 'all' ? t.allTx : t.txType[key]}
                    </button>
                  ))}
                </div>
                {filteredTx.map((tx) => (
                  <div className="vp-tx-item" key={tx.id}>
                    <div><strong>{t.txType[tx.type]}</strong> · <span className="vp-task-meta">{tx.createdAt}</span></div>
                    <div><strong>${tx.amountUsdt.toFixed(2)}</strong> · <span className={`vp-status ${tx.status}`}>{t.txStatus[tx.status]}</span></div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {screen === 'team' && (
            <section className="vp-card">
              <div className="vp-section-head">
                <button type="button" className="vp-icon-btn" onClick={() => openScreen('dashboard')}><ArrowLeft size={16} /></button>
                <h2 className="vp-section-title">{t.myTeam}</h2>
                <button type="button" className="vp-pill-btn" onClick={handleCopyReferral}>Copy</button>
              </div>
              <div className="vp-team-tabs">
                {(['all', 1, 2, 3] as const).map((tier) => (
                  <button key={String(tier)} className={`vp-chip ${teamTierFilter === tier ? 'active' : ''}`} onClick={() => setTeamTierFilter(tier)}>
                    {tier === 'all' ? t.allTx : `L${tier} (${tierCounts[tier]})`}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <button type="button" className="vp-pill-btn" onClick={() => setTeamSubView(teamSubView === 'overview' ? 'missions' : 'overview')}>
                  {teamSubView === 'overview' ? vpT(state.lang, 'missionCenter', '', 'Mission Center') : vpT(state.lang, 'back', '', 'Back')}
                </button>
                {teamSubView === 'missions' && (
                  <>
                    <button type="button" className="vp-pill-btn" onClick={() => setMissionTab('direct')}>{vpT(state.lang, 'directL1', '', 'Direct (L1)')}</button>
                    <button type="button" className="vp-pill-btn" onClick={() => setMissionTab('team')}>{vpT(state.lang, 'teamL1L3', '', 'Team (L1–L3)')}</button>
                  </>
                )}
              </div>
              {teamSubView === 'missions' && (
                <div className="vp-ref-row">
                  <span>{vpMissionTitle(state.lang, `მოიწვიე 5 VIP წევრი (${missionTab})`)}</span>
                  <button type="button" className="vp-pill-btn" onClick={() => setClaimedMissions((p) => ({ ...p, m1: true }))}>
                    {claimedMissions.m1 ? vpT(state.lang, 'claimed', '', 'Claimed') : vpT(state.lang, 'claim', '', 'Claim')}
                  </button>
                </div>
              )}
              {visibleReferrals.map((m) => (
                <div className="vp-ref-row" key={m.id}>
                  <div>@{m.name} · L{m.tier} · VIP {m.vipLevel}</div>
                  <div>+${m.bonusEarnedUsdt.toFixed(2)}</div>
                </div>
              ))}
            </section>
          )}

          {screen === 'profile' && (
            <section className="vp-card">
              <div className="vp-profile-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ShieldCheck size={16} />
                  <strong>{state.profile.handle}</strong>
                </div>
                <button type="button" className="vp-pill-btn" onClick={toggleTwoFactor}>
                  {state.profile.twoFactorEnabled ? t.enabled : t.disabled}
                </button>
              </div>
              <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                <button type="button" className="vp-pill-btn" onClick={() => setOpenSecPanel(openSecPanel === 'trc20' ? null : 'trc20')}>TRC20 {savedWhitelists.TRC20 ? '✓' : ''}</button>
                {openSecPanel === 'trc20' && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input className="vp-input" value={whitelistTrc20} onChange={(e) => setWhitelistTrc20(e.target.value)} placeholder="T..." />
                    <button type="button" className="vp-pill-btn" onClick={() => handleSaveNetworkWhitelist('TRC20')}>{secText.saveWhitelist}</button>
                  </div>
                )}
                <button type="button" className="vp-pill-btn" onClick={() => setOpenSecPanel(openSecPanel === 'bep20' ? null : 'bep20')}>BEP20 {savedWhitelists.BEP20 ? '✓' : ''}</button>
                {openSecPanel === 'bep20' && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input className="vp-input" value={whitelistBep20} onChange={(e) => setWhitelistBep20(e.target.value)} placeholder="0x..." />
                    <button type="button" className="vp-pill-btn" onClick={() => handleSaveNetworkWhitelist('BEP20')}>{secText.saveWhitelist}</button>
                  </div>
                )}
                <button type="button" className="vp-pill-btn" onClick={() => setOpenSecPanel(openSecPanel === 'password' ? null : 'password')}>{secText.changePass}</button>
                {openSecPanel === 'password' && (
                  <div style={{ display: 'grid', gap: 6 }}>
                    <input className="vp-input" type="password" placeholder={secText.currentPass} value={currentPass} onChange={(e) => setCurrentPass(e.target.value)} />
                    <input className="vp-input" type="password" placeholder={secText.newPass} value={newPass} onChange={(e) => setNewPass(e.target.value)} />
                    <input className="vp-input" type="password" placeholder={secText.confirmPass} value={confirmPass} onChange={(e) => setConfirmPass(e.target.value)} />
                    <button type="button" className="vp-pill-btn" onClick={handlePasswordChange}>{secText.changePass}</button>
                  </div>
                )}
                {securityNotice && <div className="vp-task-meta">{securityNotice.text}</div>}
                <button type="button" className="vp-btn-danger-outline" onClick={handleLogout}><LogOut size={14} /> {t.logout}</button>
              </div>
            </section>
          )}
        </main>
      </div>

      <nav className="vp-dock">
        {navItems.map(({ id, label, Icon }) => (
          <button key={id} className={`vp-dock-item ${screen === id ? 'active' : ''}`} onClick={() => openScreen(id)}>
            <Icon size={19} /><span>{label}</span>
          </button>
        ))}
      </nav>

      {notificationsOpen && (
        <div
          className="vp-overlay"
          style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'grid', placeItems: 'center', padding: 16 }}
          onClick={() => setNotificationsOpen(false)}
        >
          <div className="vp-sheet" style={{ width: 'min(520px, 100%)', maxHeight: '85dvh', overflowY: 'auto', overflowAnchor: 'none' }} onClick={(e) => e.stopPropagation()}>
            <div className="vp-section-head">
              <h3 className="vp-section-title">{t.notificationsTitle}</h3>
              <button className="vp-icon-btn" onClick={() => setNotificationsOpen(false)}><X size={16} /></button>
            </div>
            <div className="vp-notif-item unread">{t.notifCycleActive}</div>
            <div className="vp-notif-item">{t.notifReferralBonus}</div>
          </div>
        </div>
      )}

      {state.burgerOpen && (
        <div
          className="vp-overlay"
          style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', justifyContent: 'flex-start' }}
          onClick={() => setState((prev) => ({ ...prev, burgerOpen: false }))}
        >
          <div className="vp-drawer" style={{ width: 'min(320px, 85vw)', height: '100dvh', overflowY: 'auto', overflowAnchor: 'none' }} onClick={(e) => e.stopPropagation()}>
            <div className="vp-drawer-head">
              <strong>{t.drawerTitle}</strong>
              <button type="button" className="vp-drawer-close" onClick={() => setState((prev) => ({ ...prev, burgerOpen: false }))}><X size={16} /></button>
            </div>
            <button type="button" className="vp-drawer-btn" onClick={() => openScreen('team')}>{t.myTeam}</button>
            <button type="button" className="vp-drawer-btn" onClick={() => openScreen('profile')}>{t.nav.profile}</button>
            <button type="button" className="vp-btn-danger-outline" onClick={handleLogout}><LogOut size={15} /> {t.logout}</button>
          </div>
        </div>
      )}

      {activeVideo && (
        <div
          className="vp-overlay"
          style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'grid', placeItems: 'center', padding: 16 }}
          onClick={() => setState((prev) => ({ ...prev, activeVideoModalId: null }))}
        >
          <div
            className="vp-sheet"
            style={{ width: 'min(560px, 100%)', maxHeight: '90dvh', overflowY: 'auto', overflowAnchor: 'none' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="vp-section-head" style={{ minHeight: 40, flexWrap: 'nowrap', gap: 8 }}>
              <h3 className="vp-section-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {activeVideo.slotIndex}. {getVideoTitle(activeVideo)}
              </h3>
              <button className="vp-icon-btn" onClick={() => setState((prev) => ({ ...prev, activeVideoModalId: null }))}><X size={16} /></button>
            </div>

            <div className="vp-task-meta">{t.videoModalHint}</div>

            <div
              className="vp-video-frame"
              style={{ position: 'relative', width: '100%', aspectRatio: '16 / 9', overflow: 'hidden', borderRadius: 12, background: '#050807' }}
            >
              {useDirectVideoFallback ? (
                <img
                  src={resolveVideoThumbnail(activeVideo)}
                  alt={getVideoTitle(activeVideo)}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              ) : (
                <iframe
                  key={`${activeVideo.id}-${embedFallbackIdx}`}
                  src={resolveVideoEmbedUrl(activeVideo, videoPlaying, embedFallbackIdx)}
                  title={getVideoTitle(activeVideo)}
                  referrerPolicy="strict-origin-when-cross-origin"
                  allow="autoplay; encrypted-media; picture-in-picture"
                  allowFullScreen
                  style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
                />
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 8, marginBottom: 6, flexWrap: 'nowrap' }}>
              <button type="button" className="vp-pill-btn" onClick={() => setUseDirectVideoFallback((v) => !v)}>
                {useDirectVideoFallback ? 'Back to player' : 'Preview fallback'}
              </button>
              <a
                href={activeVideo.videoUrl || 'https://www.youtube.com/watch?v=jNQXAC9IVRw'}
                target="_blank"
                rel="noreferrer"
                className="vp-pill-btn"
              >
                Open on YouTube
              </a>
            </div>

            <div className="vp-progress">
              <div style={{ width: `${Math.min(100, (activeVideo.watchedSec / activeVideo.durationSec) * 100)}%` }} />
            </div>

            <div className="vp-section-head" style={{ marginBottom: 12, minHeight: 40, flexWrap: 'nowrap', gap: 8 }}>
              <span className="vp-task-meta" style={{ whiteSpace: 'nowrap' }}>
                {activeVideo.watchedSec}s / {activeVideo.durationSec}s
              </span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'nowrap' }}>
                <button className="vp-pill-btn" onClick={() => setVideoPlaying((p) => !p)}>
                  {videoPlaying ? <Pause size={13} /> : <Play size={13} />} {videoPlaying ? t.pause : t.play}
                </button>
                <button type="button" className="vp-pill-btn" onClick={() => setEmbedFallbackIdx((i) => i + 1)}>
                  ↻ Next source
                </button>
              </div>
            </div>

            <button
              className="vp-btn-primary"
              style={{ width: '100%', opacity: activeVideo.watchedSec >= activeVideo.durationSec ? 1 : 0.5 }}
              disabled={activeVideo.watchedSec < activeVideo.durationSec}
              onClick={() => confirmVideoTask(activeVideo.id)}
            >
              <CheckCircle2 size={17} />
              {t.confirmTask}
            </button>
          </div>
        </div>
      )}

      {toast && <div className="vp-toast">{toast}</div>}
    </div>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <AppInner />
    </AppErrorBoundary>
  );
}
