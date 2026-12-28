import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { LANG_OPTIONS } from '../i18n';
import { supabase } from '../lib/supabase';
import type { Lang } from '../types';

export interface AuthSuccessPayload {
  userId?: string;
  email: string;
  phone: string;
  referralCode?: string;
  sessionToken?: string;
  verifiedAt?: number;
}

interface AuthScreenProps {
  lang: Lang;
  onLangChange: (lang: Lang) => void;
  onAuthenticated: (payload: AuthSuccessPayload) => void;
}

type AuthMode =
  | 'login'
  | 'register'
  | 'verify-email'
  | 'forgot'
  | 'reset-otp'
  | 'reset-password';

interface AuthCopy {
  loginTitle: string;
  registerTitle: string;
  verifyTitle: string;
  forgotTitle: string;
  resetOtpTitle: string;
  resetPasswordTitle: string;
  subtitle: string;
  emailLabel: string;
  emailPlaceholder: string;
  phoneLabel: string;
  phonePlaceholder: string;
  passwordLabel: string;
  confirmPasswordLabel: string;
  newPasswordLabel: string;
  confirmNewPasswordLabel: string;
  referralLabel: string;
  otpLabel: string;
  loginBtn: string;
  registerBtn: string;
  verifyBtn: string;
  sendResetBtn: string;
  verifyResetBtn: string;
  savePasswordBtn: string;
  forgotLink: string;
  backToLogin: string;
  back: string;
  resendCode: string;
  showPassword: string;
  hidePassword: string;
  errEmail: string;
  errPhone: string;
  errPass: string;
  errMatch: string;
  errOtp: string;
  infoSent: string;
  infoResetSent: string;
  infoVerified: string;
  infoPasswordUpdated: string;
  secUnit: string;
}

const EN_AUTH: AuthCopy = {
  loginTitle: 'Sign In',
  registerTitle: 'Create Account',
  verifyTitle: 'Verify Email',
  forgotTitle: 'Reset Password',
  resetOtpTitle: 'Enter Recovery Code',
  resetPasswordTitle: 'Set New Password',
  subtitle: 'Secure access to your account',
  emailLabel: 'Email',
  emailPlaceholder: 'Email address',
  phoneLabel: 'Phone Number',
  phonePlaceholder: '+1 555 000 0000',
  passwordLabel: 'Password',
  confirmPasswordLabel: 'Confirm Password',
  newPasswordLabel: 'New Password',
  confirmNewPasswordLabel: 'Confirm New Password',
  referralLabel: 'Referral Code (optional)',
  otpLabel: '6-digit code from email',
  loginBtn: 'Sign In',
  registerBtn: 'Create Account',
  verifyBtn: 'Verify & Continue',
  sendResetBtn: 'Send 6-Digit Code',
  verifyResetBtn: 'Verify Code',
  savePasswordBtn: 'Update Password',
  forgotLink: 'Forgot password?',
  backToLogin: 'Back to Sign In',
  back: 'Back',
  resendCode: 'Resend Code',
  showPassword: 'Show password',
  hidePassword: 'Hide password',
  errEmail: 'Enter a valid email address.',
  errPhone: 'Enter a valid phone number.',
  errPass: 'Password must be at least 6 characters.',
  errMatch: 'Passwords do not match.',
  errOtp: 'Enter a valid 6-digit verification code.',
  infoSent: 'Verification code sent to email.',
  infoResetSent: 'If this email is registered, a 6-digit recovery code has been sent.',
  infoVerified: 'Email verified.',
  infoPasswordUpdated: 'Password updated. Sign in with your new password.',
  secUnit: 's',
};

const AUTH_COPY: Record<Lang, AuthCopy> = {
  ka: {
    ...EN_AUTH,
    loginTitle: 'შესვლა',
    registerTitle: 'რეგისტრაცია',
    verifyTitle: 'მეილის დადასტურება',
    forgotTitle: 'პაროლის აღდგენა',
    resetOtpTitle: 'აღდგენის კოდი',
    resetPasswordTitle: 'ახალი პაროლი',
    subtitle: 'უსაფრთხო წვდომა ანგარიშზე',
    emailLabel: 'ელ. ფოსტა',
    emailPlaceholder: 'ელ. ფოსტის მისამართი',
    phoneLabel: 'მობილურის ნომერი',
    phonePlaceholder: '+995 / +1 555 000 000',
    passwordLabel: 'პაროლი',
    confirmPasswordLabel: 'გაიმეორეთ პაროლი',
    newPasswordLabel: 'ახალი პაროლი',
    confirmNewPasswordLabel: 'გაიმეორეთ ახალი პაროლი',
    referralLabel: 'რეფერალ-კოდი (არჩევითი)',
    otpLabel: '6-ნიშნა კოდი მეილიდან',
    loginBtn: 'შესვლა',
    registerBtn: 'რეგისტრაცია',
    verifyBtn: 'დადასტურება და შესვლა',
    sendResetBtn: '6-ნიშნა კოდის გაგზავნა',
    verifyResetBtn: 'კოდის დადასტურება',
    savePasswordBtn: 'პაროლის განახლება',
    forgotLink: 'დაგავიწყდა პაროლი?',
    backToLogin: 'შესვლაზე დაბრუნება',
    back: 'უკან',
    resendCode: 'კოდის ხელახლა გაგზავნა',
    showPassword: 'პაროლის ჩვენება',
    hidePassword: 'პაროლის დამალვა',
    errEmail: 'შეიყვანეთ სწორი ელ. ფოსტა.',
    errPhone: 'შეიყვანეთ სწორი მობილურის ნომერი.',
    errPass: 'პაროლი უნდა იყოს მინიმუმ 6 სიმბოლო.',
    errMatch: 'პაროლები არ ემთხვევა.',
    errOtp: 'შეიყვანეთ სწორი 6-ნიშნა კოდი.',
    infoSent: 'დადასტურების კოდი გაგზავნილია მეილზე.',
    infoResetSent: 'თუ ელ. ფოსტა რეგისტრირებულია, 6-ნიშნა კოდი გაიგზავნა.',
    infoVerified: 'მეილი დადასტურებულია.',
    infoPasswordUpdated: 'პაროლი განახლდა. შედით ახალი პაროლით.',
    secUnit: 'წმ',
  },
  en: EN_AUTH,
  ru: {
    ...EN_AUTH,
    loginTitle: 'Вход',
    registerTitle: 'Регистрация',
    verifyTitle: 'Подтверждение почты',
    forgotTitle: 'Сброс пароля',
    resetOtpTitle: 'Код восстановления',
    resetPasswordTitle: 'Новый пароль',
    subtitle: 'Безопасный доступ к аккаунту',
    emailLabel: 'Эл. почта',
    emailPlaceholder: 'Адрес эл. почты',
    phoneLabel: 'Номер телефона',
    passwordLabel: 'Пароль',
    confirmPasswordLabel: 'Повторите пароль',
    newPasswordLabel: 'Новый пароль',
    confirmNewPasswordLabel: 'Повторите новый пароль',
    referralLabel: 'Реферальный код (необязательно)',
    otpLabel: '6-значный код из письма',
    loginBtn: 'Войти',
    registerBtn: 'Зарегистрироваться',
    verifyBtn: 'Подтвердить и войти',
    sendResetBtn: 'Отправить 6-значный код',
    verifyResetBtn: 'Подтвердить код',
    savePasswordBtn: 'Сохранить пароль',
    forgotLink: 'Забыли пароль?',
    backToLogin: 'Вернуться ко входу',
    back: 'Назад',
    resendCode: 'Отправить снова',
    errEmail: 'Введите корректный email.',
    errPhone: 'Введите корректный номер.',
    errPass: 'Пароль минимум 6 символов.',
    errMatch: 'Пароли не совпадают.',
    errOtp: 'Введите 6-значный код.',
    infoSent: 'Код подтверждения отправлен на email.',
    infoResetSent: 'Если email зарегистрирован, 6-значный код отправлен.',
    infoVerified: 'Email подтверждён.',
    infoPasswordUpdated: 'Пароль обновлён. Войдите с новым паролем.',
    secUnit: 'с',
  },
  tr: {
    ...EN_AUTH,
    loginTitle: 'Giriş Yap',
    registerTitle: 'Kayıt Ol',
    verifyTitle: 'E-postayı Doğrula',
    forgotTitle: 'Şifre Sıfırlama',
    resetOtpTitle: 'Kurtarma Kodu',
    resetPasswordTitle: 'Yeni Şifre',
    subtitle: 'Hesabınıza güvenli erişim',
    emailLabel: 'E-posta',
    phoneLabel: 'Telefon',
    passwordLabel: 'Şifre',
    confirmPasswordLabel: 'Şifreyi Onayla',
    newPasswordLabel: 'Yeni Şifre',
    confirmNewPasswordLabel: 'Yeni Şifreyi Onayla',
    loginBtn: 'Giriş Yap',
    forgotLink: 'Şifremi unuttum?',
    backToLogin: 'Girişe dön',
    back: 'Geri',
  },
  az: {
    ...EN_AUTH,
    loginTitle: 'Daxil ol',
    registerTitle: 'Qeydiyyat',
    verifyTitle: 'E-poçtu təsdiqlə',
    forgotTitle: 'Şifrəni sıfırla',
    resetOtpTitle: 'Bərpa kodu',
    resetPasswordTitle: 'Yeni şifrə',
    subtitle: 'Hesaba təhlükəsiz giriş',
    emailLabel: 'E-poçt',
    phoneLabel: 'Telefon',
    passwordLabel: 'Şifrə',
    confirmPasswordLabel: 'Şifrəni təkrarla',
    newPasswordLabel: 'Yeni şifrə',
    confirmNewPasswordLabel: 'Yeni şifrəni təkrarla',
    loginBtn: 'Daxil ol',
    forgotLink: 'Şifrəni unutmusunuz?',
    backToLogin: 'Girişə qayıt',
    back: 'Geri',
  },
  de: {
    ...EN_AUTH,
    loginTitle: 'Anmelden',
    registerTitle: 'Registrieren',
    verifyTitle: 'E-Mail bestätigen',
    forgotTitle: 'Passwort zurücksetzen',
    resetOtpTitle: 'Wiederherstellungscode',
    resetPasswordTitle: 'Neues Passwort',
    subtitle: 'Sicherer Zugriff auf Ihr Konto',
    emailLabel: 'E-Mail',
    phoneLabel: 'Telefonnummer',
    passwordLabel: 'Passwort',
    confirmPasswordLabel: 'Passwort bestätigen',
    newPasswordLabel: 'Neues Passwort',
    confirmNewPasswordLabel: 'Neues Passwort bestätigen',
    loginBtn: 'Anmelden',
    forgotLink: 'Passwort vergessen?',
    backToLogin: 'Zurück zur Anmeldung',
    back: 'Zurück',
  },
  ar: {
    ...EN_AUTH,
    loginTitle: 'تسجيل الدخول',
    registerTitle: 'إنشاء حساب',
    verifyTitle: 'تأكيد البريد الإلكتروني',
    forgotTitle: 'إعادة تعيين كلمة المرور',
    resetOtpTitle: 'رمز الاستعادة',
    resetPasswordTitle: 'كلمة مرور جديدة',
    subtitle: 'وصول آمن إلى حسابك',
    emailLabel: 'البريد الإلكتروني',
    phoneLabel: 'رقم الهاتف',
    passwordLabel: 'كلمة المرور',
    confirmPasswordLabel: 'تأكيد كلمة المرور',
    newPasswordLabel: 'كلمة مرور جديدة',
    confirmNewPasswordLabel: 'تأكيد كلمة المرور الجديدة',
    loginBtn: 'دخول',
    forgotLink: 'نسيت كلمة المرور؟',
    backToLogin: 'العودة لتسجيل الدخول',
    back: 'رجوع',
  },
  hi: {
    ...EN_AUTH,
    loginTitle: 'साइन इन',
    registerTitle: 'खाता बनाएं',
    verifyTitle: 'ईमेल सत्यापित करें',
    forgotTitle: 'पासवर्ड रीसेट करें',
    resetOtpTitle: 'रिकवरी कोड',
    resetPasswordTitle: 'नया पासवर्ड',
    subtitle: 'आपके खाते तक सुरक्षित पहुंच',
    emailLabel: 'ईमेल',
    phoneLabel: 'फ़ोन नंबर',
    passwordLabel: 'पासवर्ड',
    confirmPasswordLabel: 'पासवर्ड की पुष्टि करें',
    newPasswordLabel: 'नया पासवर्ड',
    confirmNewPasswordLabel: 'नया पासवर्ड पुष्टि करें',
    loginBtn: 'साइन इन',
    forgotLink: 'पासवर्ड भूल गए?',
    backToLogin: 'साइन इन पर वापस जाएं',
    back: 'वापस',
  },
  zh: {
    ...EN_AUTH,
    loginTitle: '登录',
    registerTitle: '注册',
    verifyTitle: '验证邮箱',
    forgotTitle: '重置密码',
    resetOtpTitle: '恢复验证码',
    resetPasswordTitle: '设置新密码',
    subtitle: '安全访问您的账户',
    emailLabel: '电子邮箱',
    phoneLabel: '手机号码',
    passwordLabel: '密码',
    confirmPasswordLabel: '确认密码',
    newPasswordLabel: '新密码',
    confirmNewPasswordLabel: '确认新密码',
    loginBtn: '登录',
    forgotLink: '忘记密码？',
    backToLogin: '返回登录',
    back: '返回',
  },
  es: {
    ...EN_AUTH,
    loginTitle: 'Iniciar sesión',
    registerTitle: 'Crear cuenta',
    verifyTitle: 'Verificar correo',
    forgotTitle: 'Restablecer contraseña',
    resetOtpTitle: 'Código de recuperación',
    resetPasswordTitle: 'Nueva contraseña',
    subtitle: 'Acceso seguro a tu cuenta',
    emailLabel: 'Correo',
    phoneLabel: 'Teléfono',
    passwordLabel: 'Contraseña',
    confirmPasswordLabel: 'Confirmar contraseña',
    newPasswordLabel: 'Nueva contraseña',
    confirmNewPasswordLabel: 'Confirmar nueva contraseña',
    loginBtn: 'Entrar',
    forgotLink: '¿Olvidaste tu contraseña?',
    backToLogin: 'Volver a iniciar sesión',
    back: 'Atrás',
  },
  fr: {
    ...EN_AUTH,
    loginTitle: 'Connexion',
    registerTitle: 'Créer un compte',
    verifyTitle: 'Vérifier l’e-mail',
    forgotTitle: 'Réinitialiser le mot de passe',
    resetOtpTitle: 'Code de récupération',
    resetPasswordTitle: 'Nouveau mot de passe',
    subtitle: 'Accès sécurisé à votre compte',
    emailLabel: 'E-mail',
    phoneLabel: 'Téléphone',
    passwordLabel: 'Mot de passe',
    confirmPasswordLabel: 'Confirmer le mot de passe',
    newPasswordLabel: 'Nouveau mot de passe',
    confirmNewPasswordLabel: 'Confirmer le nouveau mot de passe',
    loginBtn: 'Se connecter',
    forgotLink: 'Mot de passe oublié ?',
    backToLogin: 'Retour à la connexion',
    back: 'Retour',
  },
};

const COUNTRY_DIAL_CODES = [
  { code: "+1", flag: "🇺🇸", name: "US" },
  { code: "+44", flag: "🇬🇧", name: "UK" },
  { code: "+49", flag: "🇩🇪", name: "DE" },
  { code: "+33", flag: "🇫🇷", name: "FR" },
  { code: "+34", flag: "🇪🇸", name: "ES" },
  { code: "+39", flag: "🇮🇹", name: "IT" },
  { code: "+31", flag: "🇳🇱", name: "NL" },
  { code: "+41", flag: "🇨🇭", name: "CH" },
  { code: "+43", flag: "🇦🇹", name: "AT" },
  { code: "+32", flag: "🇧🇪", name: "BE" },
  { code: "+46", flag: "🇸🇪", name: "SE" },
  { code: "+47", flag: "🇳🇴", name: "NO" },
  { code: "+45", flag: "🇩🇰", name: "DK" },
  { code: "+358", flag: "🇫🇮", name: "FI" },
  { code: "+48", flag: "🇵🇱", name: "PL" },
  { code: "+420", flag: "🇨🇿", name: "CZ" },
  { code: "+351", flag: "🇵🇹", name: "PT" },
  { code: "+30", flag: "🇬🇷", name: "GR" },
  { code: "+353", flag: "🇮🇪", name: "IE" },
  { code: "+40", flag: "🇷🇴", name: "RO" },
  { code: "+36", flag: "🇭🇺", name: "HU" },
  { code: "+380", flag: "🇺🇦", name: "UA" },
  { code: "+7", flag: "🇰🇿", name: "KZ" },
  { code: "+995", flag: "🇬🇪", name: "GE" },
  { code: "+90", flag: "🇹🇷", name: "TR" },
  { code: "+994", flag: "🇦🇿", name: "AZ" },
  { code: "+374", flag: "🇦🇲", name: "AM" },
  { code: "+998", flag: "🇺🇿", name: "UZ" },
  { code: "+971", flag: "🇦🇪", name: "AE" },
  { code: "+966", flag: "🇸🇦", name: "SA" },
  { code: "+974", flag: "🇶🇦", name: "QA" },
  { code: "+965", flag: "🇰🇼", name: "KW" },
  { code: "+973", flag: "🇧🇭", name: "BH" },
  { code: "+968", flag: "🇴🇲", name: "OM" },
  { code: "+20", flag: "🇪🇬", name: "EG" },
  { code: "+91", flag: "🇮🇳", name: "IN" },
  { code: "+92", flag: "🇵🇰", name: "PK" },
  { code: "+880", flag: "🇧🇩", name: "BD" },
  { code: "+86", flag: "🇨🇳", name: "CN" },
  { code: "+852", flag: "🇭🇰", name: "HK" },
  { code: "+886", flag: "🇹🇼", name: "TW" },
  { code: "+81", flag: "🇯🇵", name: "JP" },
  { code: "+82", flag: "🇰🇷", name: "KR" },
  { code: "+65", flag: "🇸🇬", name: "SG" },
  { code: "+60", flag: "🇲🇾", name: "MY" },
  { code: "+66", flag: "🇹🇭", name: "TH" },
  { code: "+84", flag: "🇻🇳", name: "VN" },
  { code: "+62", flag: "🇮🇩", name: "ID" },
  { code: "+63", flag: "🇵🇭", name: "PH" },
  { code: "+61", flag: "🇦🇺", name: "AU" },
  { code: "+64", flag: "🇳🇿", name: "NZ" },
  { code: "+55", flag: "🇧🇷", name: "BR" },
  { code: "+52", flag: "🇲🇽", name: "MX" },
  { code: "+54", flag: "🇦🇷", name: "AR" },
  { code: "+57", flag: "🇨🇴", name: "CO" },
  { code: "+56", flag: "🇨🇱", name: "CL" },
  { code: "+27", flag: "🇿🇦", name: "ZA" },
  { code: "+234", flag: "🇳🇬", name: "NG" },
  { code: "+254", flag: "🇰🇪", name: "KE" },
  { code: "+212", flag: "🇲🇦", name: "MA" }
];

export function AuthScreen({ lang, onLangChange, onAuthenticated }: AuthScreenProps) {
  const t = AUTH_COPY[lang] ?? EN_AUTH;
  const currentLangMeta = LANG_OPTIONS.find((l) => l.code === lang) ?? LANG_OPTIONS[0];

  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
const [dialCode, setDialCode] = useState("+1");
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [resetOtpInput, setResetOtpInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resetCooldown, setResetCooldown] = useState(0);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langWrapRef = useRef<HTMLDivElement>(null);

  const [submitting, setSubmitting] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [recoveryVerified, setRecoveryVerified] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const timer = setInterval(() => {
      setResetCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resetCooldown]);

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

  const resetMessages = () => {
    setError(null);
    setInfo(null);
  };

  const isValidEmail = (val: string) => /\S+@\S+\.\S+/.test(val.trim());

  const syncProfilePhone = async (userId: string, cleanPhone: string) => {
    if (!cleanPhone) return;
    await supabase.from('profiles').update({ phone: cleanPhone }).eq('id', userId);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) return setError(t.errEmail);
    if (password.length < 6) return setError(t.errPass);

    setSubmitting(true);
    try {
      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (authError || !data.user || !data.session) {
        setError(authError?.message || 'Invalid credentials.');
        return;
      }

      const cleanPhone = phone.trim() ? dialCode + " " + phone.replace(/^\+\d+\s*/, "").trim() : "";
      await syncProfilePhone(data.user.id, cleanPhone);

      onAuthenticated({
        userId: data.user.id,
        email: data.user.email || cleanEmail,
        phone: cleanPhone,
        sessionToken: data.session.access_token,
        verifiedAt: Date.now(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    const cleanEmail = email.trim().toLowerCase();
      const cleanPhone = phone.trim() ? dialCode + " " + phone.replace(/^\+\d+\s*/, "").trim() : "";
    if (!isValidEmail(cleanEmail)) return setError(t.errEmail);
    if (cleanPhone.length < 7) return setError(t.errPhone);
    if (password.length < 6) return setError(t.errPass);
    if (password !== confirmPassword) return setError(t.errMatch);

    setSubmitting(true);
    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            phone: cleanPhone,
            referral_code: referralCode.trim() || undefined,
          },
        },
      });

      if (signUpError) {
        setError(signUpError.message);
        return;
      }

      if (data.session && data.user) {
        await syncProfilePhone(data.user.id, cleanPhone);
        onAuthenticated({
          userId: data.user.id,
          email: data.user.email || cleanEmail,
          phone: cleanPhone,
          referralCode: referralCode.trim() || undefined,
          sessionToken: data.session.access_token,
          verifiedAt: Date.now(),
        });
        return;
      }

      setOtpInput('');
      setEmailVerified(false);
      setResendCooldown(60);
      setInfo(t.infoSent);
      setMode('verify-email');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = otpInput.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setError(t.errOtp);
      return;
    }

    setSubmitting(true);
    try {
      const { data, error: otpError } = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: cleanCode,
        type: 'signup',
      });

      if (otpError || !data.user || !data.session) {
        setError(otpError?.message || t.errOtp);
        return;
      }

      const cleanPhone = phone.trim() ? dialCode + " " + phone.replace(/^\+\d+\s*/, "").trim() : "";
      await syncProfilePhone(data.user.id, cleanPhone);

      setEmailVerified(true);
      setInfo(t.infoVerified);
      onAuthenticated({
        userId: data.user.id,
        email: data.user.email || cleanEmail,
        phone: cleanPhone,
        referralCode: referralCode.trim() || undefined,
        sessionToken: data.session.access_token,
        verifiedAt: Date.now(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (resendCooldown > 0 || submitting) return;
    resetMessages();
    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) return setError(t.errEmail);

    setSubmitting(true);
    try {
      const { error: resendError } = await supabase.auth.resend({
        type: 'signup',
        email: cleanEmail,
      });
      if (resendError) {
        setError(resendError.message);
        return;
      }
      setResendCooldown(60);
      setInfo(t.infoSent);
    } finally {
      setSubmitting(false);
    }
  };

  const sendRecoveryCode = async (cleanEmail: string) => {
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail);
    if (resetError) {
      setError(resetError.message);
      return false;
    }
    setResetCooldown(60);
    setInfo(t.infoResetSent);
    return true;
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) return setError(t.errEmail);

    setSubmitting(true);
    try {
      const ok = await sendRecoveryCode(cleanEmail);
      if (!ok) return;
      setResetOtpInput('');
      setRecoveryVerified(false);
      setMode('reset-otp');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendResetCode = async () => {
    if (resetCooldown > 0 || submitting) return;
    resetMessages();
    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) return setError(t.errEmail);

    setSubmitting(true);
    try {
      await sendRecoveryCode(cleanEmail);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyResetOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = resetOtpInput.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setError(t.errOtp);
      return;
    }

    setSubmitting(true);
    try {
      const { error: otpError } = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: cleanCode,
        type: 'recovery',
      });

      if (otpError) {
        setError(otpError.message || t.errOtp);
        return;
      }

      setRecoveryVerified(true);
      setNewPassword('');
      setConfirmNewPassword('');
      setMode('reset-password');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    if (newPassword.length < 6) return setError(t.errPass);
    if (newPassword !== confirmNewPassword) return setError(t.errMatch);

    setSubmitting(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (updateError) {
        setError(updateError.message);
        return;
      }

      await supabase.auth.signOut();
      setRecoveryVerified(false);
      setResetOtpInput('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPassword('');
      setInfo(t.infoPasswordUpdated);
      setMode('login');
    } finally {
      setSubmitting(false);
    }
  };

  const switchMode = (next: AuthMode) => {
    resetMessages();
    setMode(next);
  };

  return (
    <div className="vp-auth-shell">
      <div className="vp-auth-card">
        <div className="vp-auth-top">
          <div className="vp-auth-brand">
            <ShieldCheck size={18} />
            <span>VIEWPASS</span>
          </div>

          <div className="vp-lang-wrap" ref={langWrapRef}>
            <button
              type="button"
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
                    type="button"
                    className={`vp-lang-option ${lang === opt.code ? 'active' : ''}`}
                    onClick={() => {
                      onLangChange(opt.code as Lang);
                      setLangMenuOpen(false);
                    }}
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

        <h1 className="vp-auth-title">
          {mode === 'login' && t.loginTitle}
          {mode === 'register' && t.registerTitle}
          {mode === 'verify-email' && t.verifyTitle}
          {mode === 'forgot' && t.forgotTitle}
          {mode === 'reset-otp' && t.resetOtpTitle}
          {mode === 'reset-password' && t.resetPasswordTitle}
        </h1>
        <p className="vp-auth-sub">{t.subtitle}</p>

        {(mode === 'login' || mode === 'register') && (
          <div className="vp-seg" style={{ marginBottom: 14 }}>
            <button
              type="button"
              className={`vp-seg-btn ${mode === 'login' ? 'active' : ''}`}
              onClick={() => switchMode('login')}
            >
              {t.loginTitle}
            </button>
            <button
              type="button"
              className={`vp-seg-btn ${mode === 'register' ? 'active' : ''}`}
              onClick={() => switchMode('register')}
            >
              {t.registerTitle}
            </button>
          </div>
        )}

        {mode === 'login' && (
          <form onSubmit={handleLogin} className="vp-auth-form">
            <label className="vp-auth-label">
              <span>{t.emailLabel}</span>
              <div className="vp-auth-input-wrap">
                <Mail size={15} />
                <input
                  className="vp-input"
                  type="email"
                  placeholder={t.emailPlaceholder}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </label>

            <label className="vp-auth-label">
              <span>{t.passwordLabel}</span>
              <div className="vp-auth-input-wrap">
                <KeyRound size={15} />
                <input
                  className="vp-input"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="vp-auth-eye-btn"
                  aria-label={showPassword ? t.hidePassword : t.showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>

            <button
              type="button"
              className="vp-link-btn"
              style={{ alignSelf: 'flex-end', fontSize: '0.8rem' }}
              onClick={() => switchMode('forgot')}
            >
              {t.forgotLink}
            </button>

            {info && <div className="vp-sec-msg">{info}</div>}
            {error && <div className="vp-sec-err">{error}</div>}

            <button
              type="submit"
              className="vp-btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
            >
              {submitting ? '...' : t.loginBtn}
            </button>
          </form>
        )}

        {mode === 'register' && (
          <form onSubmit={handleRegister} className="vp-auth-form">
            <label className="vp-auth-label">
              <span>{t.emailLabel}</span>
              <div className="vp-auth-input-wrap">
                <Mail size={15} />
                <input
                  className="vp-input"
                  type="email"
                  placeholder={t.emailPlaceholder}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setEmailVerified(false);
                  }}
                />
              </div>
            </label>

            <label className="vp-auth-label">
              <span>{t.phoneLabel}</span>
              <div className="vp-auth-input-wrap">
                <Phone size={15} />
                <select
  aria-label="Country code"
  className="vp-input"
  style={{ width: 96, minWidth: 96, flexShrink: 0, paddingLeft: 8, paddingRight: 4, colorScheme: "dark", backgroundColor: "transparent", color: "#eef5f2", border: "none", borderRight: "1px solid rgba(255,255,255,0.12)", borderRadius: 0 }}
  value={dialCode}
  onChange={(e) => {
    const code = e.target.value;
    setDialCode(code);
    const digits = phone.replace(/^\+\d+\s*/, '');
    setPhone(`${code} ${digits}`.trim());
  }}
>
  {COUNTRY_DIAL_CODES.map((c) => (
                    <option key={c.name + c.code} value={c.code} style={{ backgroundColor: "#111917", color: "#eef5f2" }}>
                      {c.flag} {c.code}
                    </option>
                  ))}
                </select>
<input
  className="vp-input"
  type="tel"
  placeholder={t.phonePlaceholder}
  value={phone} onChange={(e) => setPhone(e.target.value.replace(/^\+\d+\s*/, ""))}
/>
              </div>
            </label>

            <label className="vp-auth-label">
              <span>{t.passwordLabel}</span>
              <div className="vp-auth-input-wrap">
                <KeyRound size={15} />
                <input
                  className="vp-input"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="vp-auth-eye-btn"
                  aria-label={showPassword ? t.hidePassword : t.showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>

            <label className="vp-auth-label">
              <span>{t.confirmPasswordLabel}</span>
              <div className="vp-auth-input-wrap">
                <KeyRound size={15} />
                <input
                  className="vp-input"
                  type={showConfirmPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="vp-auth-eye-btn"
                  aria-label={showConfirmPassword ? t.hidePassword : t.showPassword}
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                >
                  {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>

            <label className="vp-auth-label">
              <span>{t.referralLabel}</span>
              <div className="vp-auth-input-wrap">
                <input
                  className="vp-input"
                  type="text"
                  placeholder="VP-2026-XX"
                  value={referralCode}
                  onChange={(e) => setReferralCode(e.target.value)}
                />
              </div>
            </label>

            {error && <div className="vp-sec-err">{error}</div>}

            <button
              type="submit"
              className="vp-btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
            >
              {submitting ? '...' : t.registerBtn}
            </button>
          </form>
        )}

        {mode === 'verify-email' && (
          <form onSubmit={handleVerifyOtp} className="vp-auth-form">
            <div className="vp-auth-otp-box">
              <Mail size={15} />
              <span>{email.trim().toLowerCase()}</span>
              {emailVerified && <CheckCircle2 size={15} />}
            </div>

            <label className="vp-auth-label">
              <span>{t.otpLabel}</span>
              <div className="vp-auth-input-wrap">
                <input
                  className="vp-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000000"
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
                />
              </div>
            </label>

            {info && <div className="vp-sec-msg">{info}</div>}
            {error && <div className="vp-sec-err">{error}</div>}

            <button
              type="submit"
              className="vp-btn-primary"
              style={{ width: '100%' }}
              disabled={submitting || otpInput.trim().length !== 6}
            >
              <CheckCircle2 size={16} />
              {submitting ? '...' : t.verifyBtn}
            </button>

            <div className="vp-auth-footer-links">
              <button
                type="button"
                className="vp-link-btn"
                disabled={resendCooldown > 0 || submitting}
                style={{
                  opacity: resendCooldown > 0 || submitting ? 0.55 : 1,
                  cursor: resendCooldown > 0 || submitting ? 'not-allowed' : 'pointer',
                }}
                onClick={handleResend}
              >
                {resendCooldown > 0
                  ? `${t.resendCode} (${resendCooldown}${t.secUnit})`
                  : t.resendCode}
              </button>
              <button type="button" className="vp-link-btn" onClick={() => switchMode('register')}>
                <ArrowLeft size={14} /> {t.back}
              </button>
            </div>
          </form>
        )}

        {mode === 'forgot' && (
          <form onSubmit={handleForgot} className="vp-auth-form">
            <label className="vp-auth-label">
              <span>{t.emailLabel}</span>
              <div className="vp-auth-input-wrap">
                <Mail size={15} />
                <input
                  className="vp-input"
                  type="email"
                  placeholder={t.emailPlaceholder}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </label>

            {error && <div className="vp-sec-err">{error}</div>}

            <button
              type="submit"
              className="vp-btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
            >
              {submitting ? '...' : t.sendResetBtn}
            </button>

            <button
              type="button"
              className="vp-link-btn"
              style={{ alignSelf: 'center', marginTop: 4 }}
              onClick={() => switchMode('login')}
            >
              <ArrowLeft size={14} /> {t.backToLogin}
            </button>
          </form>
        )}

        {mode === 'reset-otp' && (
          <form onSubmit={handleVerifyResetOtp} className="vp-auth-form">
            <div className="vp-auth-otp-box">
              <Mail size={15} />
              <span>{email.trim().toLowerCase()}</span>
              {recoveryVerified && <CheckCircle2 size={15} />}
            </div>

            <label className="vp-auth-label">
              <span>{t.otpLabel}</span>
              <div className="vp-auth-input-wrap">
                <input
                  className="vp-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000000"
                  value={resetOtpInput}
                  onChange={(e) => setResetOtpInput(e.target.value.replace(/\D/g, ''))}
                />
              </div>
            </label>

            {info && <div className="vp-sec-msg">{info}</div>}
            {error && <div className="vp-sec-err">{error}</div>}

            <button
              type="submit"
              className="vp-btn-primary"
              style={{ width: '100%' }}
              disabled={submitting || resetOtpInput.trim().length !== 6}
            >
              <CheckCircle2 size={16} />
              {submitting ? '...' : t.verifyResetBtn}
            </button>

            <div className="vp-auth-footer-links">
              <button
                type="button"
                className="vp-link-btn"
                disabled={resetCooldown > 0 || submitting}
                style={{
                  opacity: resetCooldown > 0 || submitting ? 0.55 : 1,
                  cursor: resetCooldown > 0 || submitting ? 'not-allowed' : 'pointer',
                }}
                onClick={handleResendResetCode}
              >
                {resetCooldown > 0
                  ? `${t.resendCode} (${resetCooldown}${t.secUnit})`
                  : t.resendCode}
              </button>
              <button type="button" className="vp-link-btn" onClick={() => switchMode('forgot')}>
                <ArrowLeft size={14} /> {t.back}
              </button>
            </div>
          </form>
        )}

        {mode === 'reset-password' && (
          <form onSubmit={handleSaveNewPassword} className="vp-auth-form">
            <label className="vp-auth-label">
              <span>{t.newPasswordLabel}</span>
              <div className="vp-auth-input-wrap">
                <KeyRound size={15} />
                <input
                  className="vp-input"
                  type={showNewPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="vp-auth-eye-btn"
                  aria-label={showNewPassword ? t.hidePassword : t.showPassword}
                  onClick={() => setShowNewPassword((prev) => !prev)}
                >
                  {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>

            <label className="vp-auth-label">
              <span>{t.confirmNewPasswordLabel}</span>
              <div className="vp-auth-input-wrap">
                <KeyRound size={15} />
                <input
                  className="vp-input"
                  type={showConfirmPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="vp-auth-eye-btn"
                  aria-label={showConfirmPassword ? t.hidePassword : t.showPassword}
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                >
                  {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>

            {error && <div className="vp-sec-err">{error}</div>}

            <button
              type="submit"
              className="vp-btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
            >
              {submitting ? '...' : t.savePasswordBtn}
            </button>

            <button
              type="button"
              className="vp-link-btn"
              style={{ alignSelf: 'center', marginTop: 4 }}
              onClick={() => switchMode('login')}
            >
              <ArrowLeft size={14} /> {t.backToLogin}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
