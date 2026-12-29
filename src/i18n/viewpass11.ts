export type VpLang11 =
  | "en"
  | "ru"
  | "ka"
  | "tr"
  | "az"
  | "de"
  | "ar"
  | "hi"
  | "zh"
  | "es"
  | "fr";

export const VP_LANGS_11: VpLang11[] = [
  "en",
  "ru",
  "ka",
  "tr",
  "az",
  "de",
  "ar",
  "hi",
  "zh",
  "es",
  "fr",
];

export type VpTranslationMap = Record<VpLang11, string>;

export const VP_UI_11 = {
  inviteLink: {
    en: "INVITE LINK",
    ru: "ССЫЛКА ПРИГЛАШЕНИЯ",
    ka: "მოწვევის ბმული",
    tr: "DAVET BAĞLANTISI",
    az: "DƏVƏT LİNKİ",
    de: "EINLADUNGSLINK",
    ar: "رابط الدعوة",
    hi: "आमंत्रण लिंक",
    zh: "邀请链接",
    es: "ENLACE DE INVITACIÓN",
    fr: "LIEN D'INVITATION",
  },
  levelN: {
    en: "Level {n}",
    ru: "Уровень {n}",
    ka: "დონე {n}",
    tr: "Seviye {n}",
    az: "Səviyyə {n}",
    de: "Level {n}",
    ar: "المستوى {n}",
    hi: "स्तर {n}",
    zh: "第 {n} 级",
    es: "Nivel {n}",
    fr: "Niveau {n}",
  },
  directLn: {
    en: "Direct L{n}",
    ru: "Прямые L{n}",
    ka: "პირდაპირი L{n}",
    tr: "Doğrudan L{n}",
    az: "Birbaşa L{n}",
    de: "Direkt L{n}",
    ar: "مباشر L{n}",
    hi: "सीधे L{n}",
    zh: "直推 L{n}",
    es: "Directo L{n}",
    fr: "Direct L{n}",
  },
  teamLn: {
    en: "Team L{n}",
    ru: "Команда L{n}",
    ka: "გუნდი L{n}",
    tr: "Ekip L{n}",
    az: "Komanda L{n}",
    de: "Team L{n}",
    ar: "الفريق L{n}",
    hi: "टीम L{n}",
    zh: "团队 L{n}",
    es: "Equipo L{n}",
    fr: "Équipe L{n}",
  },
  missionCenterSub: {
    en: "Direct and team VIP goals",
    ru: "Прямые и командные VIP-цели",
    ka: "პირდაპირი და გუნდური VIP მიზნები",
    tr: "Doğrudan ve ekip VIP hedefleri",
    az: "Birbaşa və komanda VIP hədəfləri",
    de: "Direkte und Team-VIP-Ziele",
    ar: "أهداف VIP المباشرة والجماعية",
    hi: "सीधे और टीम VIP लक्ष्य",
    zh: "直推与团队 VIP 目标",
    es: "Objetivos VIP directos y de equipo",
    fr: "Objectifs VIP directs et d'équipe",
  },
  depositLabel: {
    en: "Deposit",
    ru: "Депозит",
    ka: "დეპოზიტი",
    tr: "Yatırım",
    az: "Depozit",
    de: "Einzahlung",
    ar: "الإيداع",
    hi: "जमा",
    zh: "充值",
    es: "Depósito",
    fr: "Dépôt",
  },
  dailyLabel: {
    en: "Daily",
    ru: "Ежедневно",
    ka: "დღიური",
    tr: "Günlük",
    az: "Günlük",
    de: "Täglich",
    ar: "يومي",
    hi: "दैनिक",
    zh: "每日",
    es: "Diario",
    fr: "Quotidien",
  },
  dailyEarnings: {
    en: "Daily Earnings",
    ru: "??????? ?????",
    ka: "?????????? ??????????",
    tr: "G?nl?k Kazan?",
    az: "G?nl?k Qazanc",
    de: "Tagesverdienst",
    ar: "??????? ???????",
    hi: "????? ????",
    zh: "????",
    es: "Ganancias diarias",
    fr: "Revenus quotidiens",
  },
  totalEarnings: {
    en: "Total Earnings",
    ru: "????? ?????",
    ka: "?????? ??????????",
    tr: "Toplam Kazan?",
    az: "?mumi Qazanc",
    de: "Gesamtverdienst",
    ar: "?????? ???????",
    hi: "??? ????",
    zh: "???",
    es: "Ganancias totales",
    fr: "Revenus totaux",
  },
} as const satisfies Record<string, VpTranslationMap>;

export type VpUiKey = keyof typeof VP_UI_11;

export function normalizeVpLang11(lang?: string): VpLang11 {
  const code = (lang || "en").toLowerCase().split("-")[0] as VpLang11;
  return VP_LANGS_11.includes(code) ? code : "en";
}

export function vpT11(
  lang: string | undefined,
  key: VpUiKey,
  vars?: Record<string, string | number>
): string {
  const code = normalizeVpLang11(lang);
  let text: string = VP_UI_11[key][code] ?? VP_UI_11[key].en;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}
