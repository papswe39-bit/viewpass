import { upsertRemoteDailyCycle } from './lib/dailyCycleSync';
import { vpT11 } from "./i18n/viewpass11";
import {
  supabase,
  fetchDailyVideosFromSupabase,
  type DailyVideoTaskRow,
} from './lib/supabase';
import { useEffect, useRef, useState, useMemo } from 'react';
import { ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, Bell, CheckCircle2, ChevronDown, Copy, Crown, Home, LogOut, Menu, Pause, Play, ShieldCheck, User, Users, Wallet, Eye, EyeOff, X, Check } from 'lucide-react';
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
      durationSec: Math.min(20, Number(item.durationSec) || 20),
      videoUrl: item.videoUrl,
      watchedSec: 0,
      confirmed: false,
      confirmedAt: undefined,
    };
  });
}

function mapSupabaseRowsToVideoTasks(
  rows: DailyVideoTaskRow[] | null | undefined,
  prevVideos: DailyVideoTask[] | null | undefined,
  allowPrevMerge = true
): DailyVideoTask[] {
  const safePrev = Array.isArray(prevVideos) ? prevVideos : [];
  if (!Array.isArray(rows) || rows.length === 0) return safePrev;
  const prevById = allowPrevMerge ? new Map(safePrev.map((v) => [v.id, v])) : new Map();

  const mapped = rows.map((row, idx) => {
    const prev = allowPrevMerge ? prevById.get(row.video_id) : undefined;
    const confirmed = Boolean(row.confirmed_at) || (allowPrevMerge && Boolean(prev?.confirmed));
    const watchedSec = allowPrevMerge
      ? Math.max(Number(row.watched_sec ?? 0) || 0, Number(prev?.watchedSec ?? 0) || 0)
      : Number(row.watched_sec ?? 0) || 0;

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
      durationSec: Math.min(20, Number(row.duration_sec) || Number(prev?.durationSec) || 20),
      watchedSec,
      confirmed,
      confirmedAt: row.confirmed_at ?? (allowPrevMerge ? prev?.confirmedAt : undefined),
    } as DailyVideoTask;
  });
  const byId = new Map<string, DailyVideoTask>();
  for (const item of mapped) {
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  const prevOrder = new Map(safePrev.map((v, i) => [v.id, i]));
  const sorted = Array.from(byId.values()).sort((a, b) => {
    const ia = prevOrder.has(a.id) ? prevOrder.get(a.id)! : Number.MAX_SAFE_INTEGER;
    const ib = prevOrder.has(b.id) ? prevOrder.get(b.id)! : Number.MAX_SAFE_INTEGER;
    if (ia !== ib) return ia - ib;
    return (Number(a.slotIndex) || 0) - (Number(b.slotIndex) || 0);
  });
  return sorted.map((item, i) => {
    const prev = prevById.get(item.id);
    return {
      ...item,
      slotIndex: i + 1,
      title: item.title || prev?.title || "Video",
      videoUrl: item.videoUrl || prev?.videoUrl || "",
    };
  });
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
  activeInvoiceBanner: { en: 'Active invoice: {amt} USDT · {net} · Pending', ru: 'Активный счёт: {amt} USDT · {net} · Ожидание', ka: 'აქტიური ინვოისი: {amt} USDT · {net} · მოლოდინში', tr: 'Aktif fatura: {amt} USDT · {net} · Beklemede', az: 'Aktiv invoys: {amt} USDT · {net} · Gözləmədə', de: 'Aktive Rechnung: {amt} USDT · {net} · Ausstehend', ar: 'فاتورة نشطة: {amt} USDT · {net} · قيد الانتظار', hi: 'सक्रिय इनवॉइस: {amt} USDT · {net} · लंबित', zh: '当前账单：{amt} USDT · {net} · 待确认', es: 'Factura activa: {amt} USDT · {net} · Pendiente', fr: 'Facture active : {amt} USDT · {net} · En attente' },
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
  network: { en: 'Network', ru: 'Сеть', ka: 'ქსელი', tr: 'Ağ', az: 'Şəbəkə', de: 'Netzwerk', ar: 'الشبكة', hi: 'नेटवर्क', zh: '网络', es: 'Red', fr: 'Réseau' },
  walletAddress: { en: 'Wallet address', ru: 'Адрес кошелька', ka: 'საფულის მისამართი', tr: 'Cüzdan adresi', az: 'Pul kisəsi ünvanı', de: 'Wallet-Adresse', ar: 'عنوان المحفظة', hi: 'वॉलेट पता', zh: '钱包地址', es: 'Dirección de billetera', fr: 'Adresse du portefeuille' },
  confirm: { en: 'Confirm', ru: 'Подтвердить', ka: 'დადასტურება', tr: 'Onayla', az: 'Təsdiqlə', de: 'Bestätigen', ar: 'تأكيد', hi: 'पुष्टि करें', zh: '确认', es: 'Confirmar', fr: 'Confirmer' },
  whitelistOk: { en: 'Withdrawal whitelist address updated.', ru: 'Адрес белого списка для вывода сохранён.', ka: 'გატანის whitelist მისამართი შენახულია.', tr: 'Çekim whitelist adresi güncellendi.', az: 'Çıxarış whitelist ünvanı yeniləndi.', de: 'Whitelist-Adresse für Auszahlungen aktualisiert.', ar: 'تم تحديث عنوان القائمة البيضاء للسحب.', hi: 'निकासी व्हाइटलिस्ट पता अपडेट किया गया।', zh: '提现白名单地址已更新。', es: 'Dirección de whitelist para retiro actualizada.', fr: 'Adresse whitelist de retrait mise à jour.' },
  availBal: { en: 'Available balance', ru: 'Доступный баланс', ka: 'ხელმისაწვდომი ბალანსი', tr: 'Kullanılabilir bakiye', az: 'Mövcud balans', de: 'Verfügbares Guthaben', ar: 'الرصيد المتاح', hi: 'उपलब्ध बैलेंस', zh: '可用余额', es: 'Saldo disponible', fr: 'Solde disponible' },
  walletAddr: { en: 'Wallet address', ru: 'Адрес кошелька', ka: 'საფულის მისამართი', tr: 'Cüzdan adresi', az: 'Pul kisəsi ünvanı', de: 'Wallet-Adresse', ar: 'عنوان المحفظة', hi: 'वॉलेट पता', zh: '钱包地址', es: 'Dirección de billetera', fr: 'Adresse du portefeuille' },
  feeReceive: { en: 'Fee: {fee} · Receive: {recv}', ru: 'Комиссия: {fee} · Получите: {recv}', ka: 'საკომისიო: {fee} · მიიღებს: {recv}', tr: 'Komisyon: {fee} · Alınacak: {recv}', az: 'Komissiya: {fee} · Alınacaq: {recv}', de: 'Gebühr: {fee} · Erhalt: {recv}', ar: 'الرسوم: {fee} · ستستلم: {recv}', hi: 'शुल्क: {fee} · प्राप्त होगा: {recv}', zh: '手续费：{fee} · 到账：{recv}', es: 'Comisión: {fee} · Recibirás: {recv}', fr: 'Frais : {fee} · Reçu : {recv}' },
  withdrawNote: { en: 'Processing: 5-30 min. Min withdrawal: 5 USDT. Verify address.', ru: 'Время обработки: 5–30 мин. Минимум вывода: 5 USDT. Проверьте адрес.', ka: 'დამუშავების დრო: 5-30 წუთი. მინიმალური გატანა: 5 USDT. გადაამოწმეთ მისამართი.', tr: 'İşlem süresi: 5–30 dk. Min. çekim: 5 USDT. Adresi kontrol edin.', az: 'Emal müddəti: 5–30 dəq. Min. çıxarış: 5 USDT. Ünvanı yoxlayın.', de: 'Dauer: 5–30 Min. Min. Auszahlung: 5 USDT. Adresse prüfen.', ar: 'مدة المعالجة: 5–30 دقيقة. الحد الأدنى للسحب: 5 USDT. تحقق من العنوان.', hi: 'प्रोसेसिंग: 5–30 मिनट। न्यूनतम निकासी: 5 USDT। पता जांचें।', zh: '处理时间：5–30分钟。最低提现：5 USDT。请核对地址。', es: 'Tiempo: 5–30 min. Mín. retiro: 5 USDT. Verifica la dirección.', fr: 'Délai : 5–30 min. Min. retrait : 5 USDT. Vérifiez l’adresse.' },
  minDepositNote: { en: 'Minimum deposit: 10 USDT', ru: 'Минимальный депозит: 10 USDT', ka: 'მინიმალური შევსება: 10 USDT', tr: 'Minimum yatırım: 10 USDT', az: 'Minimum depozit: 10 USDT', de: 'Mindesteinzahlung: 10 USDT', ar: 'الحد الأدنى للإيداع: 10 USDT', hi: 'न्यूनतम जमा: 10 USDT', zh: '最低充值：10 USDT', es: 'Depósito mínimo: 10 USDT', fr: 'Dépôt minimum : 10 USDT' },
  genDepositAddr: { en: 'Generate Deposit Address', ru: 'Создать адрес пополнения', ka: 'შევსების მისამართის გენერაცია', tr: 'Yatırım adresi oluştur', az: 'Depozit ünvanı yarat', de: 'Einzahlungsadresse erstellen', ar: 'إنشاء عنوان إيداع', hi: 'डिपॉज़िट पता बनाएं', zh: '生成充值地址', es: 'Generar dirección de depósito', fr: 'Générer une adresse de dépôt' },
  depositInfoNote: { en: 'Unique address is generated after amount', ru: 'Уникальный адрес создаётся после выбора суммы', ka: 'უნიკალური მისამართი გენერირდება თანხის შემდეგ', tr: 'Tutar sonrası benzersiz adres oluşur', az: 'Məbləğdən sonra unikal ünvan yaradılır', de: 'Einmalige Adresse nach Betrag', ar: 'يتم إنشاء عنوان فريد بعد المبلغ', hi: 'राशि के बाद यूनिक पता बनता है', zh: '输入金额后生成专属地址', es: 'Dirección única tras elegir el monto', fr: 'Adresse unique après le montant' },
  minWithdrawFee: { en: 'Min withdraw: {min} USDT · Fee: {fee}%', ru: 'Мин. вывод: {min} USDT · Комиссия: {fee}%', ka: 'მინ. გატანა: {min} USDT · საკომისიო: {fee}%', tr: 'Min. çekim: {min} USDT · Komisyon: %{fee}', az: 'Min. çıxarış: {min} USDT · Komissiya: {fee}%', de: 'Min. Auszahlung: {min} USDT · Gebühr: {fee}%', ar: 'الحد الأدنى للسحب: {min} USDT · الرسوم: {fee}%', hi: 'न्यूनतम निकासी: {min} USDT · शुल्क: {fee}%', zh: '最低提现：{min} USDT · 手续费：{fee}%', es: 'Mín. retiro: {min} USDT · Comisión: {fee}%', fr: 'Min. retrait : {min} USDT · Frais : {fee}%' },
  withdrawPreviewFull: { en: 'Fee: {fee} USDT · Amount: {amt} USDT · Total: {total} USDT', ru: 'Комиссия: {fee} USDT · Сумма: {amt} USDT · Итого: {total} USDT', ka: 'საკომისიო: {fee} USDT · თანხა: {amt} USDT · დაგერიცხებათ: {total} USDT', tr: 'Komisyon: {fee} USDT · Tutar: {amt} USDT · Toplam: {total} USDT', az: 'Komissiya: {fee} USDT · Məbləğ: {amt} USDT · Cəmi: {total} USDT', de: 'Gebühr: {fee} USDT · Betrag: {amt} USDT · Gesamt: {total} USDT', ar: 'الرسوم: {fee} USDT · المبلغ: {amt} USDT · الإجمالي: {total} USDT', hi: 'शुल्क: {fee} USDT · राशि: {amt} USDT · कुल: {total} USDT', zh: '手续费：{fee} USDT · 金额：{amt} USDT · 合计：{total} USDT', es: 'Comisión: {fee} USDT · Monto: {amt} USDT · Total: {total} USDT', fr: 'Frais : {fee} USDT · Montant : {amt} USDT · Total : {total} USDT' },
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
  out = out.replace(/\u10db\u10dd\u10d8\u10ec\u10d5\u10d8\u10d4\s+(\d+)\s+VIP\s+\u10ec\u10d4\u10d5\u10e0\u10d8/g, (_, n) => `${lbl.invite} ${n} ${lbl.vipMember}`);
  out = out.replace(/(\d+)\s+VIP\s+\u10d0\u10e5\u10e2\u10d8\u10d5\u10d0\u10ea\u10d8\u0430/g, (_, n) => `${n} ${lbl.activation}`);
  out = out.replace(/\(L1[-\u2013]L3\)/g, code === 'ru' ? '(L1\u2013L3)' : '(L1\u2013L3)');
  return out;
}

function formatTimer(totalSec: number) {
  const safe = Math.max(0, totalSec);
  const h = String(Math.floor(safe / 3600)).padStart(2, '0');
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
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


import type { ErrorInfo, ReactNode } from "react";
import { Component } from "react";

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

const UsdtBadge = ({ size = 15 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    aria-hidden="true"
    style={{ display: "inline-block", flexShrink: 0 }}
  >
    <circle cx="16" cy="16" r="16" fill="#26A17B" />
    <path
      fill="#FFFFFF"
      d="M17.922 17.383v-.002c-.11.008-.677.042-1.942.042-1.01 0-1.721-.03-1.971-.042v.003c-3.888-.171-6.79-.848-6.79-1.658 0-.809 2.902-1.486 6.79-1.66v2.644c.254.018.982.061 1.988.061 1.207 0 1.812-.05 1.925-.06v-2.643c3.88.173 6.775.85 6.775 1.658 0 .81-2.895 1.485-6.775 1.657m0-3.59v-2.366h5.414V7.819H8.595v3.608h5.414v2.365c-4.4.202-7.709 1.074-7.709 2.118 0 1.044 3.309 1.915 7.709 2.118v7.582h3.913v-7.584c4.393-.202 7.694-1.073 7.694-2.116 0-1.043-3.301-1.914-7.694-2.117"
    />
  </svg>
);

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

  const { todayEarnedUsdt, totalEarnedUsdt } = useMemo(() => {
    const todayUtc = new Date().toISOString().slice(0, 10);
    const earningTypes = new Set(["reward", "referral", "commission"]);
    let todaySum = 0;
    let totalSum = 0;

    for (const tx of (Array.isArray(state.transactions) ? state.transactions : [])) {
      const txType = String((tx as { type?: string }).type || "");
      const status = String((tx as { status?: string }).status || "completed");
      if (!earningTypes.has(txType)) continue;
      if (status === "failed" || status === "cancelled" || status === "pending") continue;

      const amt = Number((tx as { amountUsdt?: number }).amountUsdt ?? 0);
      if (!Number.isFinite(amt) || amt <= 0) continue;

      totalSum += amt;
      const createdAt = String((tx as { createdAt?: string }).createdAt || "");
      if (createdAt.startsWith(todayUtc)) {
        todaySum += amt;
      }
    }

    return {
      todayEarnedUsdt: Number(todaySum.toFixed(2)),
      totalEarnedUsdt: Number(totalSum.toFixed(2)),
    };
  }, [state.transactions]);

  const [txFilter, setTxFilter] = useState<'all' | TransactionType>('all');
  const [teamTierFilter, setTeamTierFilter] = useState<'all' | ReferralTier>('all');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [depositAmount, setDepositAmount] = useState(String(Math.max(10, financeConfig.minDepositUsdt)));
  const [activeDepositInvoice, setActiveDepositInvoice] = useState<{ id: string; amountUsdt: number; network: 'TRC20' | 'BEP20'; createdAt: string } | null>(null);
  const [copiedDepositAddr, setCopiedDepositAddr] = useState(false);
  const [withdrawAddress, setWithdrawAddress] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadNotifs, setUnreadNotifs] = useState(2);

  const [whitelistTrc20, setWhitelistTrc20] = useState(() => {
    try {
      return window.localStorage.getItem('vp_whitelist_trc20') ?? '';
    } catch {
      return '';
    }
  });
  const [whitelistBep20, setWhitelistBep20] = useState(() => {
    try {
      return window.localStorage.getItem('vp_whitelist_bep20') ?? '';
    } catch {
      return '';
    }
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
  const [loadedListKey, setLoadedListKey] = useState<string>('');
  const listKey = JSON.stringify([
    authSession?.email ?? '',
    state.profile?.id ?? '',
    state.profile?.vipLevel ?? 1,
    state.cycle?.cycleKey ?? '',
  ]);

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
    if (state.activeVideoModalId) return;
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
        if (prev.activeVideoModalId) return prev;
        const prevList = Array.isArray(prev.videos) ? prev.videos : [];
        const nextCycleKey = rows[0].utc_day_key || prev.cycle.cycleKey;
        const sameCycleForMerge = prev.cycle.cycleKey === nextCycleKey;
        const rawNextVideos = mapSupabaseRowsToVideoTasks(rows, prevList, sameCycleForMerge).map((v) => ({
          ...v,
          durationSec: Math.min(20, Number(v.durationSec) || 20),
        }));
        const prevOrder = new Map(prevList.map((v, idx) => [v.id, idx]));
        const nextVideos =
          sameCycleForMerge && prevList.length > 0
            ? [...rawNextVideos].sort((a, b) => {
                const ia = prevOrder.has(a.id) ? prevOrder.get(a.id)! : Number.MAX_SAFE_INTEGER;
                const ib = prevOrder.has(b.id) ? prevOrder.get(b.id)! : Number.MAX_SAFE_INTEGER;
                return ia - ib;
              })
            : rawNextVideos;
        const completedCount = nextVideos.filter((v) => v.confirmed).length;
        const sameVideos =
          prevList.length === nextVideos.length &&
          prevList.every((v, i) => {
            const n = nextVideos[i];
            return (
              n &&
              v.id === n.id &&
              (v.videoUrl || '') === (n.videoUrl || '') &&
              v.confirmed === n.confirmed &&
              v.watchedSec === n.watchedSec &&
              v.durationSec === n.durationSec
            );
          });
        if (
          sameVideos &&
          prev.cycle.cycleKey === nextCycleKey &&
          prev.cycle.quota === rows.length &&
          prev.cycle.completedCount === completedCount
        ) {
          return prev;
        }
        const sameIdsAndProgress =
          prevList.length === nextVideos.length &&
          prevList.every((v, i) => {
            const n = nextVideos[i];
            return (
              n &&
              v.id === n.id &&
              v.confirmed === n.confirmed &&
              v.watchedSec === n.watchedSec &&
              v.durationSec === n.durationSec
            );
          });
        if (
          sameIdsAndProgress &&
          prev.cycle.cycleKey === nextCycleKey &&
          prev.cycle.quota === rows.length &&
          prev.cycle.completedCount === completedCount
        ) {
          return prev;
        }
        return {
          ...prev,
          cycle: {
            ...prev.cycle,
            cycleKey: nextCycleKey,
            quota: rows.length,
            completedCount,
          },
          videos: nextVideos,
        };
      });
      if (!cancelled) setLoadedListKey(listKey);
    })();

    return () => {
      cancelled = true;
    };
  }, [authSession?.email, state.profile?.id, state.cycle.cycleKey, (state.profile?.vipLevel ?? 1), effectiveQuota]);

  useEffect(() => {
    const checkRollover = () => {
      const nowKey = getTodayCycleKey();
      setState((prev) => {
        if (prev.cycle.cycleKey === nowKey) return prev;
        if (prev.activeVideoModalId) return prev;
        const quota = Math.max(1, Number(prev.cycle.quota || effectiveQuota || 2));
        const nextVideos = buildRotatingVideosForCycle(quota, nowKey).map((v) => ({
          ...v,
          durationSec: Math.min(20, Number(v.durationSec) || 20),
          watchedSec: 0,
          confirmed: false,
          confirmedAt: undefined,
        }));
        const uid = state.profile?.id || state.profile?.id;
        if (uid) {
          void upsertRemoteDailyCycle(uid, {
            cycleKey: nowKey,
            vipLevel: Number(state.profile?.vipLevel ?? 1),
            quota,
            completedCount: 0,
            videos: nextVideos,
          });
        }
        return {
          ...prev,
          cycle: {
            ...prev.cycle,
            cycleKey: nowKey,
            quota,
            completedCount: 0,
          },
          videos: nextVideos,
        };
      });
    };

    const timer = window.setInterval(checkRollover, 60000);
    const onFocus = () => checkRollover();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [state.profile?.id, state.profile?.id, state.profile?.vipLevel, effectiveQuota]);

  const FALLBACK_VIDEO_KEYS = [
    'smartContract',
    'web3Security',
    'liquidity',
    'stability',
    'crossChain',
    'audit',
    'oracles',
    'fees',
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
    passShort: isKa
      ? 'მიმდინარე პაროლი სავალდებულოა; ახალი — მინ. 6 სიმბოლო.'
      : 'Current password required; new password min 6 chars.',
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
      profile: {
        ...prev.profile,
        twoFactorEnabled: !prev.profile.twoFactorEnabled,
      },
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
    } catch {
      // Ignore storage errors
    }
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
    } catch {
      // Ignore storage error
    }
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
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  const syncCycleOnReturn = () => {
    if (document.visibilityState === "hidden") return;
    const todayKey = getTodayCycleKey();
    setState((prev) => {
      const nextQuota = prev.cycle.quota > 0 ? prev.cycle.quota : (VIP_DAILY_VIDEO_QUOTA[prev.profile.vipLevel] ?? 2);
      const cycleChanged = prev.cycle.cycleKey !== todayKey;
      const quotaMismatch = !Array.isArray(prev.videos) || prev.videos.length !== nextQuota;
      if (!cycleChanged && !quotaMismatch) return prev;
      return {
        ...prev,
        cycle: { ...prev.cycle, cycleKey: todayKey },
      } as typeof prev;
    });
  };

  useEffect(() => {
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
    const updateTimer = () => {
      const now = new Date();
      const next = new Date(now.getTime());
      next.setUTCHours(24, 0, 0, 0);

      const secondsRemaining = Math.max(
        1,
        Math.ceil((next.getTime() - now.getTime()) / 1000)
      );

      setState((prev) => {
        if (prev.cycle.secondsRemaining === secondsRemaining) {
          return prev;
        }

        return {
          ...prev,
          cycle: {
            ...prev.cycle,
            secondsRemaining,
          },
        };
      });
    };

    updateTimer();

    const id = window.setInterval(updateTimer, 1000);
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
  const activeEmbedUrl = useMemo(() => {
    if (!activeVideo) return '';
    return resolveVideoEmbedUrl(activeVideo, true, embedFallbackIdx);
  }, [activeVideo?.id, embedFallbackIdx]);

  const openScreen = (next: ScreenView) => {
    setLangMenuOpen(false);
    setNotificationsOpen(false);
    setScreen(next);
    setState((prev) => ({
      ...prev,
      activeTab: next === 'team' ? prev.activeTab : next,
      burgerOpen: false,
    }));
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
    setState((prev) => (prev.activeVideoModalId === videoId ? prev : { ...prev, activeVideoModalId: videoId }));
  };

  const confirmVideoTask = (videoId: string) => {
    const reward = rewardPerVideo;
    setState((prev) => {
      const target = prev.videos.find((v) => v.id === videoId);
      if (!target || target.confirmed || target.watchedSec < target.durationSec) {
        return prev;
      }

      const updatedVideos = prev.videos.map((v) =>
        v.id === videoId ? { ...v, confirmed: true, confirmedAt: new Date().toISOString() } : v
      );
      const completedCount = updatedVideos.filter((v) => v.confirmed).length;
      void syncDailyCycleNow({
        cycleKey: prev.cycle.cycleKey || getTodayCycleKey(),
        vipLevel: Number((prev as { vip?: { level?: number } }).vip?.level ?? 1),
        quota: Number((prev as { vip?: { dailyQuota?: number } }).vip?.dailyQuota ?? updatedVideos.length),
        completedCount,
        videos: updatedVideos,
      });

      return {
        ...prev,
        videos: updatedVideos,
        cycle: { ...prev.cycle, completedCount },
        balance: {
          ...prev.balance,
          availableUsdt: Number((prev.balance.availableUsdt + reward).toFixed(2)),
        },
        transactions: [
          {
            id: `tx-${Date.now()}`,
            type: 'reward',
            network: 'INTERNAL',
            amountUsdt: reward,
            status: 'completed',
            createdAt: nowLabel(),
          },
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
      balance: {
        ...prev.balance,
        availableUsdt: Number((prev.balance.availableUsdt - pkg.priceUsdt).toFixed(2)),
      },
      cycle: {
        ...prev.cycle,
        cycleKey: todayKey,
        quota: nextQuota,
        completedCount: 0,
      },
      videos: nextVideos,
      transactions: [
        {
          id: `tx-${Date.now()}`,
          type: 'withdrawal',
          network: 'INTERNAL',
          amountUsdt: pkg.priceUsdt,
          status: 'completed',
          createdAt: nowLabel(),
        },
        ...prev.transactions,
      ],
    }));
    showToast(`${pkg.name} · OK`);
  };

  const handleCopyAddress = async () => {
    try {
      await navigator.clipboard.writeText(state.balance.depositAddress);
    } catch {
      // Fallback ignored in restricted frames
    }
    showToast(t.copied);
  };

  const handleCopyReferral = async () => {
    try {
      await navigator.clipboard.writeText(state.profile.referralCode);
    } catch {
      // Fallback ignored in restricted frames
    }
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
      transactions: [
        {
          id: invoiceId,
          type: 'deposit',
          network,
          amountUsdt: amount,
          status: 'pending',
          createdAt,
        },
        ...prev.transactions,
      ],
    }));
    showToast(
      isKa
        ? `ინვოისი შეიქმნა (${amount.toFixed(2)} USDT) · მოლოდინში`
        : vpT(state.lang, 'invoiceCreatedPending', 'ინვოისი შეიქმნა ({amt} USDT) · მოლოდინში', 'Invoice created ({amt} USDT) · Pending').replace('{amt}', String(amount.toFixed(2))),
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
          userEmail:
            (state as { currentUserEmail?: string; email?: string }).currentUserEmail ??
            (state as { email?: string }).email ??
            undefined,
        }),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data) {
        showToast(vpT(state.lang, 'auto_RmFpbGVk', 'სტატუსის შემოწმება ვერ მოხერხდა', 'Failed to check deposit status'));
        return;
      }
      if (data.status === 'confirmed' && data.txHash) {
        const credited = typeof data.creditedUsdt === 'number' && data.creditedUsdt > 0 ? data.creditedUsdt : 0;
        setState((prev) => ({
          ...prev,
          balance: {
            ...prev.balance,
            availableUsdt: Number((prev.balance.availableUsdt + credited).toFixed(2)),
          },
          transactions: prev.transactions.map((tx) =>
            tx.id === activeDepositInvoice.id ? { ...tx, status: 'completed' } : tx
          ),
        }));
        setActiveDepositInvoice(null);
        showToast(
          isKa
            ? `დეპოზიტი დადასტურდა (${activeDepositInvoice.amountUsdt.toFixed(2)} USDT)`
            : vpT(state.lang, 'depositConfirmed', 'დეპოზიტი დადასტურდა ({amt} USDT)', 'Deposit confirmed ({amt} USDT)').replace('{amt}', String(activeDepositInvoice.amountUsdt.toFixed(2))),
        );
        return;
      }
      showToast(
        isKa
          ? `მოლოდინშია ბლოკჩეინის დადასტურება (${data.confirmations ?? 0} დადასტურება)`
          : vpT(state.lang, 'awaitingConfirmations', 'ბლოკჩეინის დადასტურების მოლოდინში ({count} დადასტურება)', 'Awaiting blockchain confirmation ({count} confirmations)').replace('{count}', String(data.confirmations ?? 0))
      );
    } catch {
      showToast(vpT(state.lang, 'auto_TmV0d29y', 'ქსელის შეცდომა სტატუსის შემოწმებისას', 'Network error checking deposit status'));
    }
  };

  const handleWithdrawSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(state.profile?.vipLevel ?? 1) || (state.profile?.vipLevel ?? 1) < 1) {
      showToast(vpT(state.lang, 'auto_QWN0aXZl', 'გატანისთვის საჭიროა აქტიური VIP პაკეტი', 'Active VIP package required to withdraw'));
      return;
    }
    const trimmedAddr = withdrawAddress.trim();
    if (!trimmedAddr) {
      showToast(vpT(state.lang, 'auto_RW50ZXIg', 'შეიყვანეთ გატანის მისამართი', 'Enter a withdrawal address'));
      return;
    }
    const amount = Number(withdrawAmount);
    if (!Number.isFinite(amount) || amount < financeConfig.minWithdrawUsdt) {
      showToast(
        isKa
          ? `მინიმალური გატანა: ${financeConfig.minWithdrawUsdt} USDT`
          : `Min withdraw: ${financeConfig.minWithdrawUsdt} USDT`
      );
      return;
    }

    const fee = Number((amount * (financeConfig.withdrawFeePercent / 100)).toFixed(2));
    const grossWithdrawUsdt = Number((amount).toFixed(2));

    if (grossWithdrawUsdt > (state.balance?.availableUsdt ?? 0)) {
      showToast(t.insufficientBalance);
      return;
    }

    setState((prev) => ({
      ...prev,
      balance: {
        ...prev.balance,
        availableUsdt: Number((prev.balance.availableUsdt - grossWithdrawUsdt).toFixed(2)),
        lockedUsdt: Number((prev.balance.lockedUsdt + grossWithdrawUsdt).toFixed(2)),
      },
      transactions: [
        {
          id: `tx-${Date.now()}`,
          type: 'withdrawal',
          network: prev.balance.network,
          amountUsdt: amount,
          feeUsdt: fee,
          netAmountUsdt: amount,
          status: 'pending',
          createdAt: nowLabel(),
        },
        ...prev.transactions,
      ],
    }));
    setWithdrawAmount('');
    setWithdrawAddress('');
    showToast(
      `${t.withdraw}: -${grossWithdrawUsdt.toFixed(2)} USDT (${financeConfig.withdrawFeePercent}% fee: ${fee.toFixed(2)})`
    );
  };

  const parsedWithdrawPreview = Number(withdrawAmount);
  const previewFee =
    Number.isFinite(parsedWithdrawPreview) && parsedWithdrawPreview > 0
      ? Number((parsedWithdrawPreview * (financeConfig.withdrawFeePercent / 100)).toFixed(2))
      : 0;
  const previewTotal =
    Number.isFinite(parsedWithdrawPreview) && parsedWithdrawPreview > 0
      ? Number((parsedWithdrawPreview + previewFee).toFixed(2))
      : 0;

  const safeTx = Array.isArray(state.transactions) ? state.transactions : [];
  const filteredTx =
    txFilter === 'all'
      ? safeTx
      : safeTx.filter((tx) => tx.type === txFilter);

  const visibleReferrals =
    teamTierFilter === 'all'
      ? DEMO_REFERRALS
      : DEMO_REFERRALS.filter((m) => m.tier === teamTierFilter);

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
    .filter((v) => {
    if (taskFilter === 'pending') return !v.confirmed;
    if (taskFilter === 'done') return v.confirmed;
    return true;
  })
    .slice()
    .sort((a, b) => (Number(a.slotIndex) || 0) - (Number(b.slotIndex) || 0));

  const renderVideoList = (showProgress: boolean) => (
    <div className="vp-task-list">
      {loadedListKey !== listKey ? (
  <div className="vp-task-card" style={{ opacity: 0.65, padding: 16 }}>Loading tasks...</div>
) : (visibleVideos ?? []).map((video) => {
        const pct = Math.min(100, (video.watchedSec / video.durationSec) * 100);
        return (
          <div className={`vp-task-card ${video.confirmed ? 'is-done' : ''}`} key={video.id}>
            <div className="vp-task-thumb" style={{ position: 'relative', overflow: 'hidden' }}>
              <img
                src={resolveVideoThumbnail(video)}
                alt={getVideoTitle(video)}
                loading="eager"
                decoding="async"
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none' }}
              />
              <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(10, 16, 13, 0.16), rgba(10, 16, 13, 0.58))', pointerEvents: 'none' }} />
              <span className="vp-task-thumb-tag">VIP {(state.profile?.vipLevel ?? 1)}</span>
              <span className="vp-task-thumb-play">
                <Play size={18} fill="currentColor" />
              </span>
            </div>

            <div style={{ minWidth: 0 }}>
              <div className="vp-task-title">{getVideoTitle(video)}</div>
              <div className="vp-task-meta">
                #{video.slotIndex} ·{' '}
                {showProgress ? `${video.watchedSec}/${video.durationSec}s` : `${video.durationSec}s`} ·{' '}
                <span className="vp-task-reward-inline">{t.rewardLabel} <UsdtBadge size={13} /> +{rewardPerVideo.toFixed(2)}</span>
              </div>
              {showProgress && (
                <div className="vp-task-mini-bar">
                  <div style={{ width: `${video.confirmed ? 100 : pct}%` }} />
                </div>
              )}
            </div>

            <button
              type="button"
              className={`vp-pill-btn ${video.confirmed ? 'done' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                openVideoModal(video.id);
              }}
              disabled={video.confirmed}
            >
              {video.confirmed ? t.completed : t.watch}
            </button>
          </div>
        );
      })}
    </div>
  );

  const renderBalanceControls = (showAmount: boolean) => (
    <>
      {showAmount && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="vp-balance-amount">
              {hideBalance ? "$••••" : `${(state.balance?.availableUsdt ?? 0).toFixed(2)}`}
            </div>
            <button
              type="button"
              className="vp-eye-toggle"
              onClick={() => setHideBalance((v) => !v)}
              aria-label="Toggle balance visibility"
              style={{ background: "rgba(255, 255, 255, 0.06)", border: "1px solid rgba(255, 255, 255, 0.12)", color: "#cbd5e1", borderRadius: 10, width: 34, height: 34, display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
            >
              {hideBalance ? "●" : "◉"}
            </button>
          </div>
          <div
            style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 10 }}
          >
            <div
              style={{ background: "rgba(255, 255, 255, 0.04)", border: "1px solid rgba(255, 255, 255, 0.08)", borderRadius: 12, padding: "8px 10px" }}
            >
              <div style={{ fontSize: 11, color: "#94a3b8" }}>{vpT11(state.lang, "dailyEarnings")}</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#e2e8f0", marginTop: 2 }}>
                {hideBalance ? "$••••" : "$0.00"}
              </div>
            </div>
            <div
              style={{ background: "rgba(255, 255, 255, 0.04)", border: "1px solid rgba(255, 255, 255, 0.08)", borderRadius: 12, padding: "8px 10px" }}
            >
              <div style={{ fontSize: 11, color: "#94a3b8" }}>ჯამური შემოსავალი</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#e2e8f0", marginTop: 2 }}>
                {hideBalance ? "$••••" : "$0.00"}
              </div>
            </div>
          </div>
          <div className="vp-balance-sub">
            {t.available}
          </div>
        </>
      )}

      {balanceSubView === 'overview' && (
        <div className="vp-seg">
          <button
            type="button"
            className="vp-seg-btn active"
            onClick={() => {
              setBalanceSubView('deposit');
            }}
          >
            <ArrowDownLeft size={15} />
            {t.deposit}
          </button>
          <button
            type="button"
            className="vp-seg-btn"
            onClick={() => {
              setBalanceSubView('withdraw');
            }}
          >
            <ArrowUpRight size={15} />
            {t.withdraw}
          </button>
        </div>
      )}

      {balanceSubView === 'deposit' && (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <button type="button" className="vp-pill-btn" onClick={() => setBalanceSubView('overview')}>
              ← {vpT(state.lang, 'auto_QmFsYW5j', 'ბალანსი', 'Balance')}
            </button>
            <span className="vp-sec-sub">
              {activeDepositInvoice
                ? (vpT(state.lang, 'auto_U3RlcCAy', 'ნაბიჯი 2 / 2 · გადახდა', 'Step 2/2 · Payment'))
                : (vpT(state.lang, 'auto_U3RlcCAx', 'ნაბიჯი 1 / 2 · თანხა და ქსელი', 'Step 1/2 · Amount & Network'))}
            </span>
          </div>
          <div className="vp-net-row">
            <button
              type="button"
              className={`vp-net-chip ${state.balance.network === 'TRC20' ? 'active' : ''}`}
              onClick={() =>
                setState((prev) => ({ ...prev, balance: { ...prev.balance, network: 'TRC20' } }))
              }
            >
              TRC20
            </button>
            <button
              type="button"
              className={`vp-net-chip ${state.balance.network === 'BEP20' ? 'active' : ''}`}
              onClick={() =>
                setState((prev) => ({ ...prev, balance: { ...prev.balance, network: 'BEP20' } }))
              }
            >
              BEP20
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input
              className="vp-input"
              type="number"
              step="0.01"
              min={financeConfig.minDepositUsdt}
              placeholder={vpT(state.lang, 'auto_QW1vdW50', 'თანხა (მინ. ${financeConfig.minDepositUsdt} USDT)', 'Amount (min ${financeConfig.minDepositUsdt} USDT)')}
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {[10, 25, 50, 100].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="vp-pill-btn"
                  onClick={() => setDepositAmount(String(preset))}
                >
                  {preset} USDT
                </button>
              ))}
            </div>
          </div>
          <div className="vp-addr-box">
            <span className="vp-addr-text">{state.balance.depositAddress}</span>
            <button type="button" className="vp-pill-btn" onClick={handleCopyAddress}>
              <Copy size={13} /> {t.copyAddress}
            </button>
          </div>
          <div className="vp-sec-sub">
            {isKa
              ? `მინ. შეტანა: ${financeConfig.minDepositUsdt} USDT`
              : `Min deposit: ${financeConfig.minDepositUsdt} USDT`}
          </div>
          <button type="button" className="vp-btn-primary" style={{ width: '100%' }} onClick={handleTestDeposit}>
            {vpT(state.lang, 'auto_Q3JlYXRl', 'ინვოისის შექმნა', 'Create Invoice')}
          </button>
          {activeDepositInvoice && (
            <div
              style={{ padding: 10, borderRadius: 12, border: '1px solid rgba(255, 255, 255, 0.12)', display: 'flex', flexDirection: 'column', gap: 6 }}
            >
              <div className="vp-sec-sub">
                {isKa
                  ? `აქტიური ინვოისი: ${activeDepositInvoice.amountUsdt.toFixed(2)} USDT · ${activeDepositInvoice.network} · მოლოდინში`
                  : `Active invoice: ${activeDepositInvoice.amountUsdt.toFixed(2)} USDT · ${activeDepositInvoice.network} · Pending`}
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                <button type="button" className="vp-pill-btn" style={{ padding: "8px 14px", fontSize: 12 }} onClick={() => { navigator.clipboard?.writeText(state.balance.depositAddress).catch(() => {}); setCopiedDepositAddr(true); setTimeout(() => setCopiedDepositAddr(false), 1800); }}>{copiedDepositAddr ? vpT(state.lang, 'copied', 'დაკოპირდა', 'Copied') : vpT(state.lang, 'copyAddress', 'კოპირება', 'Copy')}</button>
              </div>
              <button
                type="button"
                className="vp-pill-btn"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={handleCheckDepositStatus}
              >
                {vpT(state.lang, 'auto_Q2hlY2sg', 'სტატუსის შემოწმება', 'Check Status')}
              </button>
            </div>
          )}
          <div className="vp-muted" style={{ fontSize: 12 }}>
            {isKa
              ? 'ინვოისი ჩაიწერება მოლოდინის სტატუსით; ბალანსი ავტომატურად შეივსება ბლოკჩეინის დადასტურების შემდეგ.'
              : 'Recorded as pending; balance updates once confirmed on the blockchain.'}
          </div>
        </div>
      )}

      {balanceSubView === 'withdraw' && (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <button type="button" className="vp-pill-btn" onClick={() => setBalanceSubView('overview')}>
              ← {vpT(state.lang, 'auto_QmFsYW5j', 'ბალანსი', 'Balance')}
            </button>
            <span className="vp-sec-sub">{state.balance.network}</span>
          </div>
          <div className="vp-net-row">
            <button
              type="button"
              className={`vp-net-chip ${state.balance.network === 'TRC20' ? 'active' : ''}`}
              onClick={() =>
                setState((prev) => ({ ...prev, balance: { ...prev.balance, network: 'TRC20' } }))
              }
            >
              TRC20
            </button>
            <button
              type="button"
              className={`vp-net-chip ${state.balance.network === 'BEP20' ? 'active' : ''}`}
              onClick={() =>
                setState((prev) => ({ ...prev, balance: { ...prev.balance, network: 'BEP20' } }))
              }
            >
              BEP20
            </button>
          </div>
          <form onSubmit={handleWithdrawSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="vp-input"
                style={{ flex: 1 }}
                type="text"
                placeholder={t.withdrawAddress}
                value={withdrawAddress}
                onChange={(e) => setWithdrawAddress(e.target.value)}
              />
              <button
                type="button"
                className="vp-pill-btn"
                onClick={async () => {
                  try {
                    const txt = await navigator.clipboard.readText();
                    if (txt) {
                      setWithdrawAddress(txt.trim());
                      showToast(vpT(state.lang, 'auto_QWRkcmVz', 'მისამართი ჩაისვა', 'Address pasted'));
                    }
                  } catch {
                    showToast(vpT(state.lang, 'auto_Q2xpcGJv', 'ბუფერიდან ჩასმა ვერ მოხერხდა', 'Clipboard read failed'));
                  }
                }}
              >
                {vpT(state.lang, 'auto_UGFzdGU=', 'ჩასმა', 'Paste')}
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="vp-input"
                style={{ flex: 1 }}
                type="number"
                step="0.01"
                min={financeConfig.minWithdrawUsdt}
                placeholder={`${t.withdrawAmount} (min ${financeConfig.minWithdrawUsdt} USDT)`}
                value={withdrawAmount}
                onChange={(e) => setWithdrawAmount(e.target.value)}
              />
              <button
                type="button"
                className="vp-pill-btn"
                onClick={() => {
                  const factor = 1 + financeConfig.withdrawFeePercent / 100;
                  const maxAmt = Math.max(0, Number(((state.balance?.availableUsdt ?? 0) / factor).toFixed(2)));
                  setWithdrawAmount(maxAmt > 0 ? String(maxAmt) : '');
                }}
              >
                MAX
              </button>
            </div>
            <div
              style={{ padding: 10, borderRadius: 12, border: '1px solid rgba(255, 255, 255, 0.12)', display: 'flex', flexDirection: 'column', gap: 4 }}
            >
              <div className="vp-sec-sub">
                {isKa
                  ? `მინ. გატანა: ${financeConfig.minWithdrawUsdt} USDT · საკომისიო: ${financeConfig.withdrawFeePercent}%`
                  : `Min withdraw: ${financeConfig.minWithdrawUsdt} USDT · Fee: ${financeConfig.withdrawFeePercent}%`}
              </div>
              <div className="vp-sec-sub">
                {isKa
                  ? `საკომისიო: ${previewFee.toFixed(2)} USDT · მიიღებს: ${Math.max(0, (Number(withdrawAmount) || 0)).toFixed(2)} USDT · დაგერიცხებათ: ${previewTotal.toFixed(2)} USDT`
                  : `Fee: ${previewFee.toFixed(2)} USDT · Receive: ${Math.max(0, (Number(withdrawAmount) || 0)).toFixed(2)} USDT · Total debit: ${previewTotal.toFixed(2)} USDT`}
              </div>
            </div>
            {(!(state.profile?.vipLevel ?? 1) || (state.profile?.vipLevel ?? 1) < 1) && (
              <div className="vp-muted" style={{ fontSize: 12 }}>
                {isKa
                  ? 'გატანისთვის საჭიროა აქტიური VIP პაკეტი.'
                  : 'Active VIP package required to withdraw.'}
              </div>
            )}
            <button className="vp-btn-primary" type="submit">
              {t.submitWithdraw}
            </button>
          </form>
        </div>
      )}
    </>
  );

  if (!authSession) {
    return (
      <AuthScreen
        lang={state.lang}
        onLangChange={selectLang}
        onAuthenticated={({ email, sessionToken, verifiedAt }) => {
          if (!sessionToken) return;
          const nextSession: VerifiedAuthSession = {
            email,
            sessionToken,
            verifiedAt: verifiedAt ?? Date.now(),
          };
          try {
            window.localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
            window.localStorage.removeItem('vp_demo_auth');
          } catch {
            // ignore
          }
          setState((prev) => ({
            ...prev,
            profile: {
              ...prev.profile,
              handle: email.includes('@') ? `@${email.split('@')[0]}` : prev.profile.handle,
            },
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
          <button
            className="vp-icon-btn"
            aria-label="Menu"
            onClick={() => setState((prev) => ({ ...prev, burgerOpen: true }))}
          >
            <Menu size={18} />
          </button>

          <div className="vp-header-brand">
            <span className="vp-header-dot" />
            <span>{t.brand}</span>
          </div>
        </div>

        <div className="vp-header-actions">
          <button
            className="vp-icon-btn vp-bell-btn"
            aria-label={t.notificationsTitle}
            onClick={() => {
              setLangMenuOpen(false);
              setNotificationsOpen(true);
              setUnreadNotifs(0);
            }}
          >
            <Bell size={18} />
            {unreadNotifs > 0 && <span className="vp-bell-dot" />}
          </button>

          <div className="vp-lang-wrap" ref={langWrapRef}>
            <button
              className="vp-lang-trigger"
              onClick={() => setLangMenuOpen((o) => !o)}
              aria-expanded={langMenuOpen}
            >
              <span>{currentLangMeta.flag}</span>
              <span>{currentLangMeta.short}</span>
              <ChevronDown size={14} />
            </button>

            {langMenuOpen && (
              <div className="vp-lang-menu" role="menu">
                {LANG_OPTIONS.map((opt) => (
                  <button
                    key={opt.code}
                    className={`vp-lang-option ${state.lang === opt.code ? 'active' : ''}`}
                    onClick={() => selectLang(opt.code as Lang)}
                  >
                    <span className="vp-lang-left">
                      <span>{opt.flag}</span>
                      <span>{opt.native}</span>
                    </span>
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
          <div className="vp-task-meta" style={{ marginTop: 0 }}>
            {state.profile.handle}
          </div>
          <div style={{ fontSize: '1.05rem', fontWeight: 800 }}>
            VIP {(state.profile?.vipLevel ?? 1)} · {(state.cycle?.completedCount ?? 0)}/{effectiveQuota}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
            {navItems.map(({ id, label, Icon }) => (
              <button
                key={id}
                className={`vp-nav-btn ${screen === id ? 'active' : ''}`}
                onClick={() => openScreen(id)}
              >
                <Icon size={18} />
                <span>{label}</span>
              </button>
            ))}
            <button
              className={`vp-nav-btn ${screen === 'team' ? 'active' : ''}`}
              onClick={() => openScreen('team')}
            >
              <Users size={18} />
              <span>{t.myTeam}</span>
            </button>
          </div>
        </aside>

        <main className="vp-main">
          {screen === 'dashboard' && (
            <>
              <div className="vp-banner">
                <img src={heroBanner} alt={t.brand} />
              </div>

              <section
                className="vp-card vp-balance-card vp-mobile-only-balance"
                style={{ backgroundColor: "#0b4f3d", backgroundImage: "radial-gradient(circle at 28% 12%, rgba(52, 211, 153, 0.34), transparent 62%), linear-gradient(155deg, rgba(16, 185, 129, 0.45) 0%, rgba(5, 150, 105, 0.52) 52%, rgba(6, 78, 59, 0.92) 100%)", border: "1px solid rgba(110, 231, 183, 0.45)", boxShadow: "0 14px 36px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.16)", borderRadius: 16, padding: "14px 14px 12px 14px" }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <Wallet size={16} style={{ color: "#34d399" }} />
                    <span style={{ fontSize: 13, fontWeight: 500, color: "#e2e8f0" }}>
                      {vpT(state.lang, 'myBalance', 'ჩემი ბალანსი', 'My Balance')}
                    </span>
                  </div>
                  <span
                    style={{ background: "rgba(212, 175, 55, 0.12)", border: "1px solid rgba(243, 210, 122, 0.35)", color: "#f3d27a", borderRadius: 999, padding: "3px 10px", fontSize: 12, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 4, letterSpacing: 0.3 }}
                  >
                    <Crown size={11} style={{ fill: "#f3d27a" }} />
                    VIP {(state as { vipLevel?: number; currentVip?: number; vip?: { level?: number } }).vipLevel ?? (state as { currentVip?: number }).currentVip ?? (state as { vip?: { level?: number } }).vip?.level ?? 1}
                  </span>
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    <span style={{ fontSize: 32, fontWeight: 800, color: "#ffffff", lineHeight: 1 }}>
                      {hideBalance ? "••••" : (state.balance?.availableUsdt ?? 0).toFixed(2)}
                    </span>
                    <span style={{ fontSize: 16, fontWeight: 700, color: "#ffffff", marginLeft: 2 }}>USDT</span>
                    <button
                      type="button"
                      onClick={() => setHideBalance((v) => !v)}
                      aria-label="Toggle balance visibility"
                      style={{ background: "rgba(255, 255, 255, 0.08)", border: "1px solid rgba(255, 255, 255, 0.12)", color: "#cbd5e1", borderRadius: 8, width: 30, height: 30, display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0, marginLeft: 4 }}
                    >
                      {hideBalance ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>

                  <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                      <svg
                        width="34"
                        height="34"
                        viewBox="0 0 36 36"
                        fill="none"
                        aria-label="USDT TRC20"
                        style={{ borderRadius: "50%", boxShadow: "0 0 10px rgba(38, 161, 123, 0.35)" }}
                      >
                        <defs>
                          <radialGradient id="vpTrcGrad" cx="32%" cy="24%" r="72%">
                            <stop offset="0%" stopColor="#5eead4" />
                            <stop offset="62%" stopColor="#26a17b" />
                            <stop offset="100%" stopColor="#0f5132" />
                          </radialGradient>
                        </defs>
                        <circle cx="18" cy="18" r="17" fill="url(#vpTrcGrad)" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
                        <path
                          d="M19.75 19.65v-.02c-.12.01-.74.05-2.15.05-1.12 0-1.91-.03-2.19-.05v.03c-4.33-.19-7.56-.94-7.56-1.84s3.23-1.65 7.56-1.84v2.93c.29.02 1.1.07 2.21.07 1.33 0 1.99-.05 2.13-.07v-2.93c4.32.19 7.54.94 7.54 1.84s-3.22 1.65-7.54 1.84Zm0-4.08v-2.62h6.03V9.97H10.22v2.98h6.03v2.62c-4.9.22-8.58 1.2-8.58 2.38s3.68 2.16 8.58 2.38v8.51h3.5v-8.51c4.89-.22 8.56-1.2 8.56-2.38s-3.67-2.16-8.56-2.38Z"
                          fill="#ffffff"
                        />
                      </svg>
                      <span style={{ fontSize: 9, fontWeight: 700, color: "#94a3b8", marginTop: 4 }}>TRC20</span>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                      <svg
                        width="34"
                        height="34"
                        viewBox="0 0 36 36"
                        fill="none"
                        aria-label="USDT BEP20"
                        style={{ borderRadius: "50%", boxShadow: "0 0 10px rgba(240, 185, 11, 0.28)" }}
                      >
                        <defs>
                          <radialGradient id="vpBepGrad" cx="32%" cy="24%" r="72%">
                            <stop offset="0%" stopColor="#5eead4" />
                            <stop offset="62%" stopColor="#26a17b" />
                            <stop offset="100%" stopColor="#0f5132" />
                          </radialGradient>
                        </defs>
                        <circle cx="18" cy="18" r="17" fill="url(#vpBepGrad)" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
                        <path
                          d="M19.75 19.65v-.02c-.12.01-.74.05-2.15.05-1.12 0-1.91-.03-2.19-.05v.03c-4.33-.19-7.56-.94-7.56-1.84s3.23-1.65 7.56-1.84v2.93c.29.02 1.1.07 2.21.07 1.33 0 1.99-.05 2.13-.07v-2.93c4.32.19 7.54.94 7.54 1.84s-3.22 1.65-7.54 1.84Zm0-4.08v-2.62h6.03V9.97H10.22v2.98h6.03v2.62c-4.9.22-8.58 1.2-8.58 2.38s3.68 2.16 8.58 2.38v8.51h3.5v-8.51c4.89-.22 8.56-1.2 8.56-2.38s-3.67-2.16-8.56-2.38Z"
                          fill="#ffffff"
                        />
                        <circle cx="28.5" cy="27.5" r="6.3" fill="#f0b90b" stroke="#061d16" strokeWidth="1.6" />
                        <path
                          d="M28.5 23.6 30.8 25.9 29.5 27.2 28.5 26.2 27.5 27.2 26.2 25.9 28.5 23.6Zm-3.6 3.9 1.3-1.3 1 1-1.3 1.3-1-1Zm7.2 0 1.3 1.3-1 1-1.3-1.3 1-1ZM28.5 31.4l-2.3-2.3 1.3-1.3 1 1 1-1 1.3 1.3-2.3 2.3Zm0-4.9 1 1-1 1-1-1 1-1Z"
                          fill="#0b1411"
                        />
                      </svg>
                      <span style={{ fontSize: 9, fontWeight: 700, color: "#94a3b8", marginTop: 4 }}>BEP20</span>
                    </div>
                  </div>
                </div>

                <div
                  style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 8px", marginBottom: 12 }}
                >
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 11, color: "#94a3b8" }}>
                      {vpT(state.lang, 'todayEarnings', 'დღევანდელი შემოსავალი', "Today's Earnings")}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#ffffff", marginTop: 1 }}>
                      {hideBalance ? "•••• USDT" : `${todayEarnedUsdt.toFixed(2)} USDT`}
                    </div>
                  </div>
                  <div style={{ width: 1, height: 22, backgroundColor: "rgba(255, 255, 255, 0.15)", margin: "0 10px" }} />
                  <div style={{ flex: 1, paddingLeft: 4 }}>
                    <div style={{ fontSize: 11, color: "#94a3b8" }}>
                      {vpT(state.lang, 'totalEarnings', 'ჯამური შემოსავალი', 'Total Earnings')}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#ffffff", marginTop: 1 }}>
                      {hideBalance ? "•••• USDT" : `${totalEarnedUsdt.toFixed(2)} USDT`}
                    </div>
                  </div>
                </div>

                <div className="vp-actions-row" style={{ marginTop: 8 }}>
                  <button
                    className="vp-btn-primary"
                    onClick={() => {
                      setBalanceSubView('deposit');
                      openScreen('balance');
                    }}
                  >
                    ↓ {t.deposit}
                  </button>
                  <button
                    className="vp-btn-secondary"
                    onClick={() => {
                      setBalanceSubView('withdraw');
                      openScreen('balance');
                    }}
                  >
                    ↗ {t.withdraw}
                  </button>
                </div>

                <div className="vp-cycle-bar" style={{ marginTop: 10 }}>
                  <span>● {t.cycleActive}</span>
                  <span>{formatTimer((state.cycle?.secondsRemaining ?? 0))}</span>
                </div>
              </section>

              <button
                type="button"
                className="vp-team-cta-card"
                onClick={() => openScreen('team')}
              >
                <div className="vp-team-cta-left">
                  <div className="vp-team-cta-icon">
                    <Users size={18} />
                  </div>
                  <span className="vp-team-cta-title">{t.myTeam}</span>
                </div>
                <span className="vp-team-cta-arrow">
                  <ArrowRight size={16} />
                </span>
              </button>

              <section className="vp-card">
                <div className="vp-section-head">
                  <h2 className="vp-section-title">{t.dailyVideos}</h2>
                  <span className="vp-task-meta">
                    {(state.cycle?.completedCount ?? 0)}/{effectiveQuota}
                  </span>
                </div>
                {renderVideoList(false)}
              </section>

              <section className="vp-card">
                <button
                  type="button"
                  className="vp-team-cta-card"
                  onClick={() => openScreen('balance')}
                  style={{ width: '100%' }}
                >
                  <div className="vp-team-cta-left">
                    <span className="vp-team-cta-title">
                      {(Array.isArray(state.transactions) ? (Array.isArray(state.transactions) ? state.transactions.length : 0) : 0) > 0
                        ? `${t.recentTx}: ${(Array.isArray(state.transactions) ? (Array.isArray(state.transactions) ? state.transactions.length : 0) : 0)} · +${(Array.isArray(state.transactions) ? state.transactions : []).reduce((sum, tx) => sum + (tx.type === 'withdrawal' ? -(Number(tx.amountUsdt) || 0) : (Number(tx.amountUsdt) || 0)), 0).toFixed(2)} USDT`
                        : t.recentTx}
                    </span>
                  </div>
                  <span className="vp-team-cta-arrow">{vpT(state.lang, 'all', 'ყველა', 'All')}<ArrowRight size={16} /></span>
                </button>
              </section>
            </>
          )}

          {screen === 'team' && (
            <section className="vp-card">
              <div className="vp-section-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className="vp-icon-btn"
                    onClick={() => openScreen('dashboard')}
                    aria-label="Back"
                  >
                    <ArrowLeft size={16} />
                  </button>
                  <h2 className="vp-section-title">{t.myTeam}</h2>
                </div>
                <span className="vp-status completed">L1–L3</span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8, marginTop: 10 }}>
                {[
                  { label: "Level 1", count: tierCounts[1], sub: "Direct L1" },
                  { label: "Level 2", count: tierCounts[2], sub: "Team L2" },
                  { label: "Level 3", count: tierCounts[3], sub: "Team L3" },
                ].map((col) => (
                  <div
                    key={col.label}
                    style={{ background: "rgba(4, 24, 18, 0.82)", border: "1px solid rgba(110, 231, 183, 0.24)", borderRadius: 14, padding: "10px 10px", display: "flex", flexDirection: "column", gap: 3 }}
                  >
                    <span style={{ fontSize: 11, color: "#6ee7b7", fontWeight: 700 }}>● {col.label}</span>
                    <strong style={{ fontSize: 15, color: "#f8fafc" }}>{t.membersCount(col.count)}</strong>
                    <span style={{ fontSize: 10, color: "#94a3b8" }}>{col.sub}</span>
                  </div>
                ))}
              </div>

              <div className="vp-team-invite-bar">
                <div className="vp-team-invite-meta">
                  <span className="vp-team-invite-label">Invite Link</span>
                  <span className="vp-team-code">
                    {`${window.location.origin}/?ref=${state.profile.referralCode || 'VIEWPASS'}`}
                  </span>
                </div>
                <button
                  type="button"
                  className="vp-invite-copy-btn"
                  onClick={handleCopyReferral}
                  aria-label="Copy invite link"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                  <span>Copy</span>
                </button>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8, marginTop: 10 }}>
                <div style={{ background: "rgba(4, 24, 18, 0.78)", border: "1px solid rgba(110, 231, 183, 0.2)", borderRadius: 12, padding: "10px 12px" }}>
                  <div style={{ fontSize: 11, color: "#94a3b8" }}>{t.totalLabel}</div>
                  <strong style={{ fontSize: 16, color: "#f8fafc" }}>{DEMO_REFERRALS.length}</strong>
                </div>
                <div style={{ background: "rgba(4, 24, 18, 0.78)", border: "1px solid rgba(110, 231, 183, 0.2)", borderRadius: 12, padding: "10px 12px" }}>
                  <div style={{ fontSize: 11, color: "#94a3b8" }}>{t.volumeLabel}</div>
                  <strong style={{ fontSize: 16, color: "#f8fafc" }}>$1,840</strong>
                </div>
                <div style={{ background: "rgba(4, 24, 18, 0.78)", border: "1px solid rgba(110, 231, 183, 0.2)", borderRadius: 12, padding: "10px 12px" }}>
                  <div style={{ fontSize: 11, color: "#94a3b8" }}>{t.bonusLabel}</div>
                  <strong style={{ fontSize: 16, color: "#34d399" }}>+$94.50</strong>
                </div>
              </div>

              <div
                style={{ background: "rgba(4, 24, 18, 0.78)", border: "1px solid rgba(110, 231, 183, 0.22)", borderRadius: 12, padding: "9px 12px", marginTop: 10, marginBottom: 10, fontSize: 12, color: "#a7f3d0", display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 6 }}
              >
                <span>{vpT11(state.lang, 'depositLabel')}: <strong style={{ color: "#ecfdf5" }}>L1 7% · L2 3%</strong></span>
                <span style={{ opacity: 0.45 }}>|</span>
                <span>{vpT11(state.lang, 'dailyLabel')}: <strong style={{ color: "#ecfdf5" }}>L1 8% · L2 4% · L3 2%</strong></span>
              </div>

              {teamSubView === "overview" && (
                <section
                  onClick={() => setTeamSubView("missions")}
                  style={{ marginTop: 10, marginBottom: 10, background: "linear-gradient(155deg, rgba(16, 185, 129, 0.18) 0%, rgba(5, 46, 36, 0.88) 60%, rgba(4, 22, 17, 0.98) 100%)", border: "1px solid rgba(110, 231, 183, 0.34)", borderRadius: 16, padding: "12px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, cursor: "pointer" }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span
                      style={{ width: 34, height: 34, borderRadius: 10, display: "grid", placeItems: "center", background: "rgba(16, 185, 129, 0.2)", border: "1px solid rgba(110, 231, 183, 0.35)", color: "#6ee7b7", fontSize: 15, fontWeight: 800 }}
                    >
                      ◎
                    </span>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: "#f0fdf4" }}>
                        {vpT(state.lang, 'missionCenter', 'მისიების ცენტრი', 'Mission Center')}
                      </div>
                      <div style={{ fontSize: 11, color: "#a7f3d0", marginTop: 1 }}>
                        {(state as { lang?: string }).lang === "en"
                          ? "Direct & Team VIP milestones · Claim rewards"
                          : vpT11(state.lang, 'missionCenterSub')}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "#6ee7b7", whiteSpace: "nowrap" }}>
                      {vpT(state.lang, 'open', 'გახსნა', 'Open') + ' →'}
                    </span>
                    <span
                      style={{ background: "rgba(16, 185, 129, 0.16)", border: "1px solid rgba(110, 231, 183, 0.32)", color: "#a7f3d0", borderRadius: 999, padding: "1px 8px", fontSize: 10, fontWeight: 700 }}
                    >
                      +USDT
                    </span>
                  </div>
                </section>
              )}

              {teamSubView === "missions" && (
                <section
                  style={{ marginTop: 10, background: "linear-gradient(160deg, rgba(16, 185, 129, 0.15) 0%, rgba(5, 46, 36, 0.9) 55%, rgba(4, 22, 17, 0.98) 100%)", border: "1px solid rgba(110, 231, 183, 0.32)", borderRadius: 18, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => setTeamSubView("overview")}
                      style={{ background: "rgba(16, 185, 129, 0.16)", border: "1px solid rgba(110, 231, 183, 0.36)", color: "#d1fae5", borderRadius: 999, padding: "6px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                    >
                      ← {vpT(state.lang, 'back', 'უკან', 'Back')}
                    </button>
                    <span style={{ fontSize: 15, fontWeight: 700, color: "#f0fdf4" }}>
                      {vpT(state.lang, 'missionCenter', 'მისიების ცენტრი', 'Mission Center')}
                    </span>
                    <span
                      style={{ background: "rgba(16, 185, 129, 0.16)", border: "1px solid rgba(110, 231, 183, 0.32)", color: "#a7f3d0", borderRadius: 999, padding: "4px 10px", fontSize: 11, fontWeight: 700 }}
                    >
                      L1–L3
                    </span>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => setMissionTab("direct")}
                      style={{ padding: "9px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: "pointer", border: missionTab === "direct" ? "1px solid #34d399" : "1px solid rgba(110, 231, 183, 0.22)", background: missionTab === "direct" ? "rgba(16, 185, 129, 0.28)" : "rgba(4, 24, 18, 0.7)", color: "#ecfdf5" }}
                    >
                      {vpT(state.lang, 'directL1', 'პირდაპირი (L1)', 'Direct (L1)')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMissionTab("team")}
                      style={{ padding: "9px 10px", borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: "pointer", border: missionTab === "team" ? "1px solid #34d399" : "1px solid rgba(110, 231, 183, 0.22)", background: missionTab === "team" ? "rgba(16, 185, 129, 0.28)" : "rgba(4, 24, 18, 0.7)", color: "#ecfdf5" }}
                    >
                      {vpT(state.lang, 'teamL1L3', 'გუნდური (L1–L3)', 'Team (L1–L3)')}
                    </button>
                  </div>

                  {(missionTab === "direct"
                    ? [
                        { id: "d5", target: 5, reward: 3 },
                        { id: "d10", target: 10, reward: 7 },
                        { id: "d20", target: 20, reward: 14 },
                        { id: "d30", target: 30, reward: 21 },
                        { id: "d50", target: 50, reward: 36 },
                        { id: "d70", target: 70, reward: 50 },
                        { id: "d90", target: 90, reward: 64 },
                        { id: "d110", target: 110, reward: 78 },
                        { id: "d130", target: 130, reward: 92 },
                        { id: "d150", target: 150, reward: 105 },
                        { id: "d200", target: 200, reward: 140 },
                        { id: "d250", target: 250, reward: 175 },
                        { id: "d300", target: 300, reward: 210 },
                        { id: "d350", target: 350, reward: 245 },
                        { id: "d400", target: 400, reward: 280 },
                        { id: "d450", target: 450, reward: 315 },
                        { id: "d500", target: 500, reward: 350 },
                        { id: "d560", target: 560, reward: 390 },
                        { id: "d650", target: 650, reward: 450 },
                        { id: "d720", target: 720, reward: 500 },
                      ]
                    : [
                        { id: "t10", target: 10, reward: 6 },
                        { id: "t20", target: 20, reward: 12 },
                        { id: "t40", target: 40, reward: 25 },
                        { id: "t80", target: 80, reward: 50 },
                        { id: "t150", target: 150, reward: 90 },
                        { id: "t250", target: 250, reward: 150 },
                        { id: "t400", target: 400, reward: 250 },
                        { id: "t700", target: 700, reward: 400 },
                        { id: "t1200", target: 1200, reward: 700 },
                        { id: "t2000", target: 2000, reward: 1200 },
                        { id: "t3000", target: 3000, reward: 1800 },
                        { id: "t5000", target: 5000, reward: 3000 },
                        { id: "t8000", target: 8000, reward: 5000 },
                        { id: "t12000", target: 12000, reward: 8000 },
                        { id: "t20000", target: 20000, reward: 15000 },
                      ]
                  ).map((m) => {
                    const refObj = (state as { referral?: { directVipCount?: number; directCount?: number; teamVipCount?: number; teamCount?: number } }).referral || {};
                    const current =
                      missionTab === "direct"
                        ? Number(refObj.directVipCount ?? refObj.directCount ?? 0)
                        : Number(refObj.teamVipCount ?? refObj.teamCount ?? 0);
                    const pct = Math.min(100, Math.round((current / m.target) * 100));
                    const done = current >= m.target;
                    const claimed = !!claimedMissions[m.id];

                    return (
                      <div
                        key={m.id}
                        style={{ background: "rgba(4, 24, 18, 0.78)", border: "1px solid rgba(110, 231, 183, 0.22)", borderRadius: 14, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: "#f8fafc" }}>
                            {missionTab === "direct"
                              ? ((state as { lang?: string }).lang === "en"
                                  ? `Invite ${m.target} VIP members`
                                  : vpMissionTitle(state.lang, `\u10db\u10dd\u10d8\u10ec\u10d5\u10d8\u10d4 ${m.target} VIP \u10ec\u10d4\u10d5\u10e0\u10d8`))
                              : ((state as { lang?: string }).lang === "en"
                                  ? `${m.target} VIP activations (L1–L3)`
                                  : `${m.target} VIP აქტივაცია (L1–L3)`)}
                          </div>
                          <span
                            style={{ background: "rgba(16, 185, 129, 0.16)", border: "1px solid rgba(110, 231, 183, 0.34)", color: "#a7f3d0", borderRadius: 999, padding: "3px 10px", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}
                          >
                            +${m.reward} USDT
                          </span>
                        </div>

                        <div style={{ height: 6, borderRadius: 999, background: "rgba(148, 163, 184, 0.18)", overflow: "hidden" }}>
                          <div style={{ width: `${pct}%`, height: "100%", background: "#34d399", borderRadius: 999 }} />
                        </div>

                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "#94a3b8" }}>
                          <span>{current} / {m.target}</span>
                          <button
                            type="button"
                            disabled={!done || claimed}
                            onClick={() => {
                              setClaimedMissions((prev) => {
                                if (prev[m.id]) return prev;
                                const next = { ...prev, [m.id]: true };
                                try {
                                  const cur = Number(localStorage.getItem("vp_mission_bonus_total_v1") || "0") || 0;
                                  localStorage.setItem("vp_mission_bonus_total_v1", String(Number((cur + m.reward).toFixed(2))));
                                } catch {}
                                try {
                                  localStorage.setItem("vp_claimed_missions_v1", JSON.stringify(next));
                                } catch {}
                                return next;
                              });
                            }}
                            style={{ borderRadius: 999, padding: "5px 12px", fontSize: 12, fontWeight: 700, cursor: done && !claimed ? "pointer" : "default", border: claimed
                                ? "1px solid rgba(52, 211, 153, 0.4)"
                                : done
                                ? "1px solid #34d399"
                                : "1px solid rgba(148, 163, 184, 0.25)", background: claimed
                                ? "rgba(16, 185, 129, 0.2)"
                                : done
                                ? "#10b981"
                                : "rgba(15, 23, 42, 0.5)", color: claimed ? "#a7f3d0" : done ? "#041d16" : "#94a3b8" }}
                          >
                            {claimed
                              ? (vpT(state.lang, 'claimed', 'მიღებულია', 'Claimed'))
                              : done
                              ? (vpT(state.lang, 'claim', 'აღება', 'Claim'))
                              : (vpT(state.lang, 'inProgress', 'მიმდინარეობს', 'In progress'))}
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  <div style={{ fontSize: 11, color: "#94a3b8", lineHeight: 1.45 }}>
                    {(state as { lang?: string }).lang === "en"
                      ? "Direct = L1 VIP referrals · Team = L1–L3 VIP activations · One claim per milestone."
                      : "პირდაპირი = L1 VIP რეფერალები · გუნდური = L1–L3 VIP აქტივაციები · თითო საფეხურზე ერთი მიღება."}
                  </div>
                </section>
              )}

              <div className="vp-team-tabs">
                {(['all', 1, 2, 3] as const).map((tier) => (
                  <button
                    key={String(tier)}
                    className={`vp-chip ${teamTierFilter === tier ? 'active' : ''}`}
                    onClick={() => setTeamTierFilter(tier)}
                  >
                    {tier === 'all' ? t.allTx : `L${tier}`}
                  </button>
                ))}
              </div>

              <div className="vp-ref-list">
                {visibleReferrals.map((member) => (
                  <div className="vp-ref-row" key={member.id}>
                    <div>
                      <div className="vp-ref-name">@{member.name}</div>
                      <div className="vp-ref-meta">
                        L{member.tier} · VIP {member.vipLevel} · ${member.volumeUsdt}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className="vp-tx-amt plus">+${member.bonusEarnedUsdt.toFixed(2)}</div>
                      <span className={`vp-status ${member.active ? (vpT(state.lang, 'active', 'აქტიური', 'Active')) : (vpT(state.lang, 'inactive', 'არააქტიური', 'Inactive'))}`}>
                        {member.active ? (vpT(state.lang, 'active', 'აქტიური', 'Active')) : (vpT(state.lang, 'inactive', 'არააქტიური', 'Inactive'))}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {screen === 'tasks' && (
            <section className="vp-card">
              <div className="vp-tasks-hero">
                <div className="vp-section-head" style={{ marginBottom: 0 }}>
                  <h2 className="vp-section-title">{t.dailyVideos}</h2>
                  <span className="vp-tether-badge" style={{ flexShrink: 0, fontSize: 10.5, padding: "4px 8px", gap: 4, whiteSpace: "nowrap" }}>
                    {(state.cycle?.completedCount ?? 0)}/{effectiveQuota}
                  </span>
                </div>

                <div className="vp-progress" style={{ margin: 0 }}>
                  <div
                    style={{ width: `${
                        (state.cycle?.quota ?? 0) > 0
                          ? Math.min(100, ((state.cycle?.completedCount ?? 0) / (state.cycle?.quota ?? 0)) * 100)
                          : 0
                      }%` }}
                  />
                </div>

                <div className="vp-tasks-stats">
                  <div className="vp-stat-box vp-stat-box--vip">
                    <div className="vp-stat-label">Tier</div>
                    <div className="vp-stat-value vp-stat-value--vip">
                      <Crown size={15} color="#facc15" />
                      <span>VIP {(state.profile?.vipLevel ?? 1)}</span>
                    </div>
                  </div>
                  <div className="vp-stat-box">
                    <div className="vp-stat-label">{t.cycleRemaining}</div>
                    <div className="vp-stat-value">{formatTimer((state.cycle?.secondsRemaining ?? 0))}</div>
                  </div>
                  <div className="vp-stat-box vp-stat-box--reward">
                    <div className="vp-stat-label">{t.rewardLabel}</div>
                    <div className="vp-stat-value vp-stat-value--reward">
                      <UsdtBadge size={15} />
                      <span>+{rewardPerVideo.toFixed(2)}</span>
                    </div>
                  </div>
                </div>

                <div className="vp-chips">
                  {(['all', 'pending', 'done'] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={`vp-chip ${taskFilter === key ? 'active' : ''}`}
                      onClick={() => setTaskFilter(key)}
                    >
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
                    <div
                      key={pkg.level}
                      className={`vp-vip-card ${isCurrent ? 'current' : !isLocked ? 'active' : 'locked'}`}
                    >
                      <div>
                        <div className="vp-vip-top">
                          <span style={{ fontWeight: 800, fontSize: '0.96rem' }}>{pkg.name}</span>
                          <span
                            className={`vp-status ${
                              isCurrent ? 'pending' : !isLocked ? 'completed' : 'rejected'
                            }`}
                          >
                            {isCurrent
                              ? t.vipCurrentBadge
                              : !isLocked
                                ? t.vipActiveBadge
                                : t.vipComingSoon}
                          </span>
                        </div>

                        <div className="vp-vip-price">${pkg.priceUsdt.toLocaleString()} USDT</div>

                        <div className="vp-vip-metrics">
                          <div className="vp-vip-metric-row">
                            <span>{t.dailyQuotaLabel}</span>
                            <span>{pkg.dailyVideos}</span>
                          </div>
                          <div className="vp-vip-metric-row">
                            <span>{t.dailyEarnings}</span>
                            <strong>+${pkg.dailyEarningsUsdt.toFixed(2)}</strong>
                          </div>
                          <div className="vp-vip-metric-row">
                            <span>{t.monthlyEarnings}</span>
                            <strong>+${pkg.monthlyEarningsUsdt.toLocaleString()}</strong>
                          </div>
                          <div className="vp-vip-metric-row">
                            <span>{t.validDays}</span>
                            <span>{pkg.validityDays}</span>
                          </div>
                        </div>
                      </div>

                      {!isLocked ? (
                        <button
                          className={`vp-pill-btn ${isCurrent ? 'done' : ''}`}
                          style={{ width: '100%' }}
                          disabled={isCurrent}
                          onClick={() => activateVip(pkg)}
                        >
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
            <>
              {balanceSubView === "overview" && (
                <>
                  <section
                    className="vp-card vp-balance-card vp-balance-screen-card"
                    style={{ backgroundColor: "#07281f", backgroundImage:
                        "radial-gradient(circle at 26% 12%, rgba(52, 211, 153, 0.24), transparent 60%), linear-gradient(155deg, rgba(16, 185, 129, 0.28) 0%, rgba(5, 120, 87, 0.36) 52%, rgba(4, 29, 22, 0.94) 100%)", border: "1px solid rgba(110, 231, 183, 0.34)", boxShadow: "0 14px 36px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.12)", borderRadius: 16, padding: "16px" }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                        <Wallet size={17} style={{ color: "#34d399" }} />
                        <span style={{ fontSize: 14, fontWeight: 600, color: "#e2e8f0" }}>
                          {vpT(state.lang, 'myBalance', 'ჩემი ბალანსი', 'My Balance')}
                        </span>
                      </div>
                      <span
                        style={{ background: "rgba(16, 185, 129, 0.16)", border: "1px solid rgba(110, 231, 183, 0.36)", color: "#a7f3d0", borderRadius: 999, padding: "4px 12px", fontSize: 12, fontWeight: 700, letterSpacing: 0.4 }}
                      >
                        USDT
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 14 }}>
                      <span style={{ fontSize: 34, fontWeight: 800, color: "#ffffff", lineHeight: 1 }}>
                        {(state.balance?.availableUsdt ?? 0).toFixed(2)}
                      </span>
                      <span style={{ fontSize: 16, fontWeight: 700, color: "#d1fae5" }}>USDT</span>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 14 }}>
                      <div style={{ background: "rgba(4, 24, 18, 0.55)", border: "1px solid rgba(110, 231, 183, 0.18)", borderRadius: 12, padding: "10px 12px" }}>
                        <div style={{ fontSize: 11, color: "#94a3b8" }}>
                          {vpT(state.lang, 'todayEarnings', 'დღევანდელი შემოსავალი', "Today's Earnings")}
                        </div>
                        <div style={{ fontSize: 16, fontWeight: 700, color: "#ffffff", marginTop: 4 }}>
                          ${todayEarnedUsdt.toFixed(2)}
                        </div>
                      </div>
                      <div style={{ background: "rgba(4, 24, 18, 0.55)", border: "1px solid rgba(110, 231, 183, 0.18)", borderRadius: 12, padding: "10px 12px" }}>
                        <div style={{ fontSize: 11, color: "#94a3b8" }}>
                          {vpT(state.lang, 'totalEarnings', 'ჯამური შემოსავალი', 'Total Earnings')}
                        </div>
                        <div style={{ fontSize: 16, fontWeight: 700, color: "#ffffff", marginTop: 4 }}>
                          ${totalEarnedUsdt.toFixed(2)}
                        </div>
                      </div>
                    </div>
                    <div className="vp-actions-row">
                      <button type="button" className="vp-btn-primary" onClick={() => setBalanceSubView("deposit")}>
                        ↓ {t.deposit}
                      </button>
                      <button type="button" className="vp-btn-secondary" onClick={() => setBalanceSubView("withdraw")}>
                        ↗ {t.withdraw}
                      </button>
                    </div>
                  </section>
                  <section className="vp-card">
                    <div className="vp-chips">
                      {(['all', 'deposit', 'withdrawal', 'reward'] as const).map((key) => (
                        <button
                          key={key}
                          type="button"
                          className={`vp-chip ${txFilter === key ? 'active' : ''}`}
                          onClick={() => setTxFilter(key)}
                        >
                          {key === 'all' ? t.allTx : t.txType[key]}
                        </button>
                      ))}
                    </div>
                    {(filteredTx ?? []).map((tx) => (
                      <div className="vp-tx-item" key={tx.id}>
                        <div className="vp-tx-left">
                          <div className={`vp-tx-icon ${tx.type}`}>
                            {tx.type === 'deposit' ? (
                              <ArrowDownLeft size={16} />
                            ) : tx.type === 'withdrawal' ? (
                              <ArrowUpRight size={16} />
                            ) : (
                              <Crown size={15} />
                            )}
                          </div>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>{t.txType[tx.type]}</div>
                            <div className="vp-task-meta">{tx.network} · {tx.createdAt}</div>
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div className={`vp-tx-amt ${tx.type === 'withdrawal' ? 'minus' : 'plus'}`}>
                            {tx.type === 'withdrawal' ? '-' : '+'}${tx.amountUsdt.toFixed(2)}
                          </div>
                          <span className={`vp-status ${tx.status}`}>{t.txStatus[tx.status]}</span>
                        </div>
                      </div>
                    ))}
                  </section>
                </>
              )}

              {balanceSubView === "deposit" && (
                <section
                  style={{ background: "linear-gradient(160deg, rgba(16, 185, 129, 0.16) 0%, rgba(5, 46, 36, 0.85) 55%, rgba(4, 22, 17, 0.98) 100%)", border: "1px solid rgba(110, 231, 183, 0.32)", borderRadius: 18, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <button
                        type="button"
                        onClick={() => setBalanceSubView("overview")}
                        style={{ background: "rgba(16, 185, 129, 0.14)", border: "1px solid rgba(110, 231, 183, 0.34)", color: "#d1fae5", borderRadius: 999, padding: "6px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
                      >
                        ← {vpT(state.lang, 'back', 'უკან', 'Back')}
                      </button>
                      <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#f0fdf4" }}>{t.deposit}</h3>
                    </div>
                    <span
                      style={{ background: "rgba(16, 185, 129, 0.14)", border: "1px solid rgba(110, 231, 183, 0.32)", color: "#a7f3d0", borderRadius: 999, padding: "5px 11px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap" }}
                    >
                      ● {(state.balance?.availableUsdt ?? 0).toFixed(2)} USDT
                    </span>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <label style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>
                      {vpT(state.lang, 'amountUsdt', 'თანხა (USDT)', 'Amount (USDT)')}
                    </label>
                    <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                      <input
                        type="number"
                        min={financeConfig.minDepositUsdt}
                        step="1"
                        value={depositAmount}
                        onChange={(e) => setDepositAmount(e.target.value)}
                        style={{ width: "100%", background: "rgba(4, 19, 14, 0.9)", border: "1px solid rgba(110, 231, 183, 0.28)", borderRadius: 12, color: "#ffffff", padding: "12px 58px 12px 14px", fontSize: 16, outline: "none" }}
                      />
                      <span style={{ position: "absolute", right: 14, color: "#94a3b8", fontSize: 13, fontWeight: 600 }}>
                        USDT
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: "#94a3b8" }}>
                      {(state as { lang?: string }).lang === "en"
                        ? `Minimum deposit amount: ${financeConfig.minDepositUsdt} USDT`
                        : vpT(state.lang, 'minDepositDynamic', `მინიმალური შევსება: ${financeConfig.minDepositUsdt} USDT`, `Minimum deposit: ${financeConfig.minDepositUsdt} USDT`).replace('{min}', String(financeConfig.minDepositUsdt))}
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
                    {[10, 50, 100, 500].map((preset) => {
                      const active = Number(depositAmount) === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setDepositAmount(String(preset))}
                          style={{ background: active ? "rgba(16, 185, 129, 0.28)" : "rgba(4, 24, 18, 0.72)", border: active ? "1px solid #34d399" : "1px solid rgba(110, 231, 183, 0.24)", color: active ? "#ffffff" : "#d1fae5", borderRadius: 999, padding: "9px 4px", fontSize: 12, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }}
                        >
                          {preset} USDT
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    className="vp-btn-primary"
                    onClick={() => {
                      const v = Math.max(financeConfig.minDepositUsdt, Number(depositAmount) || financeConfig.minDepositUsdt);
                      setDepositAmount(String(v));
                      handleTestDeposit();
                    }}
                    style={{ width: "100%", padding: "13px 16px", borderRadius: 13, fontWeight: 700, fontSize: 15 }}
                  >
                    {vpT(state.lang, 'genDepositAddr', 'შევსების მისამართის გენერაცია', 'Generate Deposit Address')}
                  </button>

                  <div
                    style={{ background: "rgba(15, 23, 42, 0.45)", border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 12, padding: "10px 12px", fontSize: 12, color: "#cbd5e1", lineHeight: 1.45 }}
                  >
                    {(state as { lang?: string }).lang === "en"
                      ? "Unique address is generated after entering amount"
                      : vpT(state.lang, 'depositNoHash', 'უნიკალური მისამართი გენერირდება თანხის შემდეგ', 'Unique address is generated after amount')}
                  </div>

                  {activeDepositInvoice && (
                    <div
                      style={{ padding: 14, borderRadius: 14, background: "rgba(16, 185, 129, 0.14)", border: "1px solid rgba(110, 231, 183, 0.34)", display: "flex", flexDirection: "column", gap: 10 }}
                    >
                      <div style={{ fontWeight: 700, color: "#ffffff", fontSize: 14 }}>
                        {activeDepositInvoice.amountUsdt.toFixed(2)} USDT · {activeDepositInvoice.network}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 12px", borderRadius: 10, background: "rgba(4, 22, 17, 0.55)", border: "1px solid rgba(110, 231, 183, 0.22)" }}>
                        <div style={{ wordBreak: "break-all", overflowWrap: "anywhere", color: "#ecfdf5", fontSize: 13, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", letterSpacing: 0.2 }}>
                          {state.balance.depositAddress || "TViewPassDepositAddressDemoTRC20"}
                        </div>
                        <button
                          type="button"
                          className="vp-pill-btn"
                          onClick={() => {
                            const addr = state.balance.depositAddress || "TViewPassDepositAddressDemoTRC20";
                            navigator.clipboard?.writeText(addr).catch(() => {});
                            setCopiedDepositAddr(true);
                            setTimeout(() => setCopiedDepositAddr(false), 1800);
                          }}
                          style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "7px 12px", fontSize: 12, fontWeight: 600, alignSelf: "flex-start" }}
                        >
                          {copiedDepositAddr ? <Check size={14} /> : <Copy size={14} />}
                          <span>{copiedDepositAddr ? vpT(state.lang, 'copied', 'დაკოპირდა', 'Copied') : vpT(state.lang, 'copyAddress', 'კოპირება', 'Copy')}</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={handleCheckDepositStatus}
                        style={{ width: "100%", background: "linear-gradient(135deg, #10b981, #059669)", border: "1px solid rgba(110, 231, 183, 0.55)", color: "#ffffff", borderRadius: 12, padding: "13px 16px", fontSize: 15, fontWeight: 700, cursor: "pointer", display: "flex", justifyContent: "center", alignItems: "center" }}
                      >
                        {vpT(state.lang, 'confirmDeposit', 'შევსების დადასტურება', 'Confirm Deposit')}
                      </button>
                    </div>
                  )}
                </section>
              )}

              {balanceSubView === "withdraw" && (
                <section
                  style={{ background: "linear-gradient(160deg, rgba(16, 185, 129, 0.16) 0%, rgba(5, 46, 36, 0.85) 55%, rgba(4, 22, 17, 0.98) 100%)", border: "1px solid rgba(110, 231, 183, 0.32)", borderRadius: 18, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <button
                      type="button"
                      onClick={() => setBalanceSubView("overview")}
                      style={{ background: "rgba(16, 185, 129, 0.14)", border: "1px solid rgba(110, 231, 183, 0.34)", color: "#d1fae5", borderRadius: 999, padding: "6px 12px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}
                    >
                      ← {vpT(state.lang, 'back', 'უკან', 'Back')}
                    </button>
                    <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#f0fdf4" }}>{t.withdraw}</h3>
                  </div>

                  <div
                    style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "rgba(4, 24, 18, 0.72)", border: "1px solid rgba(110, 231, 183, 0.24)", borderRadius: 14, padding: "12px 14px" }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "#cbd5e1", fontSize: 14 }}>
                      <Wallet size={16} style={{ color: "#34d399" }} />
                      {vpT(state.lang, 'availBal', 'ხელმისაწვდომი ბალანსი', 'Available balance')}
                    </span>
                    <strong style={{ color: "#ffffff", fontSize: 16, fontWeight: 800 }}>
                      {(state.balance?.availableUsdt ?? 0).toFixed(2)} USDT
                    </strong>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <label style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>
                      {vpT(state.lang, 'walletAddr', 'საფულის მისამართი', 'Wallet address')}
                    </label>
                    <input
                      type="text"
                      value={withdrawAddress}
                      onChange={(e) => setWithdrawAddress(e.target.value)}
                      placeholder="TRC20 / BEP20 address"
                      style={{ width: "100%", background: "rgba(4, 19, 14, 0.9)", border: "1px solid rgba(110, 231, 183, 0.28)", borderRadius: 12, color: "#ffffff", padding: "12px 14px", fontSize: 15, outline: "none" }}
                    />
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <label style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>{t.withdrawAmount}</label>
                      <span style={{ fontSize: 12, color: "#94a3b8" }}>(min {financeConfig.minWithdrawUsdt} USDT)</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <input
                        type="number"
                        min={financeConfig.minWithdrawUsdt}
                        step="0.01"
                        value={withdrawAmount}
                        onChange={(e) => setWithdrawAmount(e.target.value)}
                        placeholder="0.00"
                        style={{ flex: 1, minWidth: 0, background: "rgba(4, 19, 14, 0.9)", border: "1px solid rgba(110, 231, 183, 0.28)", borderRadius: 12, color: "#ffffff", padding: "12px 14px", fontSize: 15, outline: "none" }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const maxAmt = Math.max(0, Number((state.balance?.availableUsdt ?? 0).toFixed(2)));
                          setWithdrawAmount(maxAmt > 0 ? String(maxAmt) : "");
                        }}
                        style={{ background: "rgba(16, 185, 129, 0.18)", border: "1px solid rgba(110, 231, 183, 0.38)", color: "#d1fae5", borderRadius: 10, padding: "11px 14px", fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}
                      >
                        MAX
                      </button>
                    </div>
                  </div>

                  <div style={{ fontSize: 13, color: "#a7f3d0" }}>
                    {(state as { lang?: string }).lang === "en"
                      ? `Fee: ${previewFee.toFixed(2)} USDT · Receive: ${Math.max(0, (Number(withdrawAmount) || 0) - previewFee).toFixed(2)} USDT`
                      : vpT(state.lang, 'withdrawFeeRecv', `საკომისიო: ${previewFee.toFixed(2)} USDT · მიიღებს: ${Math.max(0, (Number(withdrawAmount) || 0) - previewFee).toFixed(2)} USDT`, `Fee: ${previewFee.toFixed(2)} USDT · Receive: ${Math.max(0, (Number(withdrawAmount) || 0) - previewFee).toFixed(2)} USDT`).replace('{fee}', previewFee.toFixed(2)).replace('{recv}', Math.max(0, (Number(withdrawAmount) || 0) - previewFee).toFixed(2))}
                  </div>

                  <button
                    type="button"
                    className="vp-btn-primary"
                    onClick={handleWithdrawSubmit}
                    style={{ width: "100%", padding: "13px 16px", borderRadius: 13, fontWeight: 700, fontSize: 15 }}
                  >
                    {t.withdraw}
                  </button>

                  <div
                    style={{ background: "rgba(15, 23, 42, 0.45)", border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 12, padding: "10px 12px", fontSize: 12, color: "#cbd5e1", lineHeight: 1.45 }}
                  >
                    {(state as { lang?: string }).lang === "en"
                      ? `Processing time: 5-30 minutes. Minimum withdrawal: ${financeConfig.minWithdrawUsdt} USDT. Please verify your address carefully.`
                      : vpT(state.lang, 'withdrawProcessing', `დამუშავების დრო: 5-30 წუთი. მინიმალური გატანა: ${financeConfig.minWithdrawUsdt} USDT. გადაამოწმეთ მისამართი.`, `Processing: 5-30 min. Min withdrawal: ${financeConfig.minWithdrawUsdt} USDT. Verify address.`).replace('{min}', String(financeConfig.minWithdrawUsdt))}
                  </div>
                </section>
              )}
            </>
          )}

          {screen === 'profile' && (
            <section className="vp-card">
              <div className="vp-profile-head">
                <div className="vp-profile-identity">
                  <div className="vp-avatar">
                    {((state.profile as { email?: string }).email || state.profile.handle || 'VP').replace(/^@/, '').slice(0, 2).toUpperCase()}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div className="vp-profile-handle" style={{ fontSize: 12, lineHeight: 1.25, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{(state.profile as { email?: string }).email || state.profile.handle}</div>
                    <div className="vp-profile-id" style={{ fontSize: 11, lineHeight: 1.2, marginTop: 2 }}>ID: {state.profile.id || "VP-10482"}</div>
                  </div>
                </div>

                <span className="vp-tether-badge">
                  <ShieldCheck size={14} />
                  {t.verifiedAccount}
                </span>
              </div>

              <div className="vp-profile-kpis">
                <div className="vp-stat-box">
                  <div className="vp-stat-label">{vpT(state.lang, 'tierStatus', 'დონის სტატუსი', 'Tier status')}</div>
                  <div className="vp-stat-value"><span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Crown size={15} color="#34d399" />VIP {(state.profile?.vipLevel ?? 1)}</span></div>
                </div>
                <div className="vp-stat-box">
                  <div className="vp-stat-label">{t.completedToday}</div>
                  <div className="vp-stat-value gold">
                    {(state.cycle?.completedCount ?? 0)}/{effectiveQuota}
                  </div>
                </div>
                <div className="vp-stat-box">
                  <div className="vp-stat-label">{t.available}</div>
                  <div className="vp-stat-value">${(state.balance?.availableUsdt ?? 0).toFixed(0)}</div>
                </div>
              </div>

              <div className="vp-profile-rows">
                <div className="vp-profile-row">
                  <div>
                    <div className="vp-task-meta" style={{ marginTop: 0 }}>
                      {t.twoFactor}
                    </div>
                    <div style={{ marginTop: 4 }}>
                      <span
                        className={`vp-status ${state.profile.twoFactorEnabled ? 'completed' : 'pending'}`}
                      >
                        {state.profile.twoFactorEnabled ? t.enabled : t.disabled}
                      </span>
                    </div>
                  </div>
                  <button className="vp-pill-btn" onClick={toggleTwoFactor}>
                    {t.toggle2fa}
                  </button>
                </div>
              </div>

              <div className="vp-sec-card">
                <div className="vp-sec-row">
                  <div>
                    <div className="vp-sec-label">{vpMissionTitle(state.lang, secText.title)}</div>
                    <div className="vp-sec-sub">
                      {state.profile.id} · TRC20 / BEP20
                    </div>
                  </div>
                </div>

                <div className="vp-sec-subcard">
                  <button
                    type="button"
                    className="vp-sec-net-head"
                    style={{ width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                    onClick={() => setOpenSecPanel((p) => (p === 'trc20' ? null : 'trc20'))}
                  >
                    <span className="vp-sec-label">{t.withdrawAddress}</span>
                    <span className="vp-sec-net-tag">
                      TRC20 {savedWhitelists.TRC20 ? '✓' : ''} {openSecPanel === 'trc20' ? '▴' : '▾'}
                    </span>
                  </button>
                  {openSecPanel === 'trc20' && (
                    <div className="vp-sec-panel-body">
                      <input
                        className="vp-sec-input"
                        type="text"
                        placeholder="T..."
                        value={whitelistTrc20}
                        onChange={(e) => setWhitelistTrc20(e.target.value)}
                      />
                      <button
                        type="button"
                        className="vp-pill-btn"
                        onClick={() => handleSaveNetworkWhitelist('TRC20')}
                      >
                        {secText.saveWhitelist} · TRC20
                      </button>
                      {savedWhitelists.TRC20 && (
                        <div className="vp-sec-saved-chip">
                          {secText.savedLabel}: {savedWhitelists.TRC20}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="vp-sec-subcard">
                  <button
                    type="button"
                    className="vp-sec-net-head"
                    style={{ width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                    onClick={() => setOpenSecPanel((p) => (p === 'bep20' ? null : 'bep20'))}
                  >
                    <span className="vp-sec-label">{t.withdrawAddress}</span>
                    <span className="vp-sec-net-tag">
                      BEP20 {savedWhitelists.BEP20 ? '✓' : ''} {openSecPanel === 'bep20' ? '▴' : '▾'}
                    </span>
                  </button>
                  {openSecPanel === 'bep20' && (
                    <div className="vp-sec-panel-body">
                      <input
                        className="vp-sec-input"
                        type="text"
                        placeholder="0x..."
                        value={whitelistBep20}
                        onChange={(e) => setWhitelistBep20(e.target.value)}
                      />
                      <button
                        type="button"
                        className="vp-pill-btn"
                        onClick={() => handleSaveNetworkWhitelist('BEP20')}
                      >
                        {secText.saveWhitelist} · BEP20
                      </button>
                      {savedWhitelists.BEP20 && (
                        <div className="vp-sec-saved-chip">
                          {secText.savedLabel}: {savedWhitelists.BEP20}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="vp-sec-subcard">
                  <button
                    type="button"
                    className="vp-sec-net-head"
                    style={{ width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                    onClick={() => setOpenSecPanel((p) => (p === 'password' ? null : 'password'))}
                  >
                    <span className="vp-sec-label">{secText.changePass}</span>
                    <span className="vp-sec-net-tag">{openSecPanel === 'password' ? '▴' : '▾'}</span>
                  </button>
                  {openSecPanel === 'password' && (
                    <div className="vp-sec-panel-body">
                      <input
                        className="vp-sec-input"
                        type="password"
                        placeholder={secText.currentPass}
                        value={currentPass}
                        onChange={(e) => setCurrentPass(e.target.value)}
                      />
                      <input
                        className="vp-sec-input"
                        type="password"
                        placeholder={secText.newPass}
                        value={newPass}
                        onChange={(e) => setNewPass(e.target.value)}
                      />
                      <input
                        className="vp-sec-input"
                        type="password"
                        placeholder={secText.confirmPass}
                        value={confirmPass}
                        onChange={(e) => setConfirmPass(e.target.value)}
                      />
                      <button type="button" className="vp-pill-btn" onClick={handlePasswordChange}>
                        {secText.changePass}
                      </button>
                    </div>
                  )}
                </div>

                {securityNotice && (
                  <div className={securityNotice.ok ? 'vp-sec-msg' : 'vp-sec-err'}>
                    {securityNotice.text}
                  </div>
                )}
              </div>

              <div className="vp-profile-actions">
                <button
                  className="vp-btn-danger-outline"
                  onClick={() => {
                    try {
                      window.localStorage.removeItem(STORAGE_KEY);
                    } catch {
                      // Ignore storage error
                    }
                    const todayKey = getTodayCycleKey();
                    setState({
                      ...INITIAL_STATE,
                      cycle: { ...INITIAL_STATE.cycle, cycleKey: todayKey },
                      videos: buildRotatingVideosForCycle(INITIAL_STATE.cycle.quota, todayKey),
                    });
                    setScreen('dashboard');
                    showToast(t.demoResetDone);
                  }}
                >
                  {t.resetDemo}
                </button>
              </div>
            </section>
          )}
        </main>

        <aside className="vp-desktop-rail">
          <section className="vp-card vp-balance-card">
            <div className="vp-balance-top">
              <span className="vp-network-pill">USDT · {state.balance.network}</span>
              <span className="vp-tether-badge">
                <span className="vp-tether-mark">T</span>
                USDT
              </span>
            </div>

            <div className="vp-balance-amount">${(state.balance?.availableUsdt ?? 0).toFixed(2)}</div>
            <div className="vp-balance-sub">
              {t.available}
            </div>

            <div className="vp-cycle-bar">
              <span>● {t.cycleActive}</span>
              <span>{formatTimer((state.cycle?.secondsRemaining ?? 0))}</span>
            </div>

            {renderBalanceControls(false)}
          </section>
        </aside>
      </div>

      <nav className="vp-dock">
        {navItems.map(({ id, label, Icon }) => (
          <button
            key={id}
            className={`vp-dock-item ${screen === id ? 'active' : ''}`}
            onClick={() => openScreen(id)}
          >
            <Icon size={19} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {notificationsOpen && (
        <div className="vp-overlay" onClick={() => setNotificationsOpen(false)}>
          <div className="vp-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="vp-section-head">
              <h3 className="vp-section-title">{t.notificationsTitle}</h3>
              <button className="vp-icon-btn" onClick={() => setNotificationsOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="vp-notif-item unread">
              <div className="vp-notif-title">{t.notifCycleActive}</div>
              <div className="vp-notif-time">{t.todayLabel}</div>
            </div>
            <div className="vp-notif-item">
              <div className="vp-notif-title">{t.notifReferralBonus}</div>
              <div className="vp-notif-time">{t.brand}</div>
            </div>
          </div>
        </div>
      )}

      {state.burgerOpen && (
        <div
          className="vp-overlay"
          onClick={() => setState((prev) => ({ ...prev, burgerOpen: false }))}
        >
          <div className="vp-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="vp-drawer-head">
              <div>
                <div className="vp-drawer-title">{t.drawerTitle}</div>
                <div className="vp-drawer-sub">
                  VIP {(state.profile?.vipLevel ?? 1)} · ${(state.balance?.availableUsdt ?? 0).toFixed(2)}
                </div>
              </div>
              <button
                type="button"
                className="vp-drawer-close"
                onClick={() => setState((prev) => ({ ...prev, burgerOpen: false }))}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div className="vp-drawer-nav">
              <button
                type="button"
                className="vp-drawer-btn"
                onClick={() => openScreen('team')}
              >
                <span>{t.myTeam}</span>
                <span className="vp-drawer-badge">L1–L3</span>
              </button>

              <button
                type="button"
                className="vp-drawer-btn"
                onClick={() => openScreen('profile')}
              >
                <span>{t.nav.profile}</span>
                <span>→</span>
              </button>

              <button
                type="button"
                className="vp-drawer-btn"
                onClick={() => {
                  setState((prev) => ({ ...prev, burgerOpen: false }));
                  showToast(t.rulesFaqToast);
                }}
              >
                <span>{t.rulesFaq}</span>
                <span>→</span>
              </button>

              <button
                type="button"
                className="vp-drawer-btn"
                onClick={() => {
                  setState((prev) => ({ ...prev, burgerOpen: false }));
                  showToast(t.supportToast);
                }}
              >
                <span>{t.support}</span>
                <span>→</span>
              </button>
            </div>

            <button
              type="button"
              className="vp-btn-danger-outline"
              style={{ width: '100%', marginTop: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'flex-start', textAlign: 'left', gap: 10, paddingLeft: 14 }}
              onClick={handleLogout}
            >
              <LogOut size={15} />
              <span>{t.logout}</span>
            </button>
          </div>
        </div>
      )}

      {activeVideo && (
        <div
          className="vp-overlay"
          onClick={() => setState((prev) => ({ ...prev, activeVideoModalId: null }))}
        >
          <div className="vp-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="vp-section-head">
              <h3 className="vp-section-title">
                {activeVideo.slotIndex}. {getVideoTitle(activeVideo)}
              </h3>
              <button
                className="vp-icon-btn"
                onClick={() => setState((prev) => ({ ...prev, activeVideoModalId: null }))}
              >
                <X size={16} />
              </button>
            </div>

            <div className="vp-task-meta">{t.videoModalHint}</div>
            <div className="vp-video-frame" style={{ position: 'relative', width: '100%', aspectRatio: '16 / 9', overflow: 'hidden', borderRadius: 12 }}>
              {useDirectVideoFallback ? (
                <img
                  src={resolveVideoThumbnail(activeVideo)}
                  alt={getVideoTitle(activeVideo)}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              ) : (
                <iframe
                  key={`${activeVideo.id}-${embedFallbackIdx}`}
                  src={activeEmbedUrl}
                  title={getVideoTitle(activeVideo)}
                  referrerPolicy="strict-origin-when-cross-origin"
                  allow="autoplay; encrypted-media; picture-in-picture"
                  allowFullScreen
                  style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
                />
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 10, marginBottom: 8 }}>
              <button
                type="button"
                className="vp-pill-btn"
                onClick={() => setUseDirectVideoFallback((v) => !v)}
              >
                {useDirectVideoFallback ? 'Back to player' : 'Preview fallback'}
              </button>
              <button
                type="button"
                className="vp-pill-btn"
                onClick={() => setEmbedFallbackIdx((i) => i + 1)}
              >
                ↻ Next source
              </button>
            </div>
            <div className="vp-progress" style={{ height: 6, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden', marginBottom: 10 }}>
              <div
                style={{
                  width: `${Math.min(100, (activeVideo.watchedSec / activeVideo.durationSec) * 100)}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: 'linear-gradient(90deg, #10b981, #eab308)',
                  transition: 'width 0.2s ease',
                }}
              />
            </div>

            <div className="vp-section-head" style={{ marginBottom: 12 }}>
              <span className="vp-task-meta">
                {activeVideo.watchedSec}s / {activeVideo.durationSec}s
              </span>
              <button
                type="button"
                className="vp-pill-btn"
                onClick={() => setVideoPlaying((p) => !p)}
              >
                {videoPlaying ? <Pause size={13} /> : <Play size={13} />}{' '}
                {videoPlaying ? t.pause : t.play}
              </button>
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
