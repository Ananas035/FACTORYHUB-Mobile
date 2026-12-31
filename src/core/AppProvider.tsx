import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View, type AppStateStatus } from 'react-native';

import { AppError, errorKey, errorParams } from '../domain/errors';
import type { AuthSnapshot, AutoLockTimeout, Language } from '../domain/types';
import { translate, type TranslateFn } from '../i18n';
import { openAppDatabase, type OpenedAppDatabase } from '../platform/database';
import type { BackupHost } from '../platform/backup';
import type { BrandingSource } from '../print/service';
import { AccountService } from '../services/accounts';
import { AttachmentService } from '../services/attachments';
import { AuthService } from '../services/auth';
import { CustomerService } from '../services/customers';
import { FactoryProfileService } from '../services/factoryProfile';
import { InventoryService } from '../services/inventory';
import { InvoiceService } from '../services/invoices';
import { nativeCrypto } from '../platform/nativeCrypto';
import { ProductService } from '../services/products';
import { ReportService } from '../services/reports';
import { ReturnService } from '../services/returns';
import { SequenceService, SettingsService } from '../services/settings';
import { palette, fonts } from '../ui/theme';
import { BrandWordmark, LogoMark } from '../ui/BrandMark';
import { isSessionExpired, reconcilePendingExit } from './sessionLock';
import { clearPendingExit, peekPendingExit } from './sessionLockNative';

export interface AppServices {
  auth: AuthService;
  settings: SettingsService;
  sequences: SequenceService;
  customers: CustomerService;
  products: ProductService;
  inventory: InventoryService;
  invoices: InvoiceService;
  returns: ReturnService;
  accounts: AccountService;
  reports: ReportService;
  factory: FactoryProfileService;
  attachments: AttachmentService;
}

export function buildServices(db: OpenedAppDatabase['db']): AppServices {
  const now = () => Date.now();
  const settings = new SettingsService(db, now);
  const sequences = new SequenceService(db, now);
  const customers = new CustomerService(db, now);
  const products = new ProductService(db, nativeCrypto, now);
  const inventory = new InventoryService(db, products);
  const invoices = new InvoiceService(db, now);
  const returns = new ReturnService(db, now);
  const accounts = new AccountService(db, customers, now);
  const reports = new ReportService(db, invoices, returns, customers, now);
  const factory = new FactoryProfileService(db, nativeCrypto, now);
  const attachments = new AttachmentService(db, nativeCrypto);
  const auth = new AuthService(db, nativeCrypto, now);
  return {
    auth,
    settings,
    sequences,
    customers,
    products,
    inventory,
    invoices,
    returns,
    accounts,
    reports,
    factory,
    attachments,
  };
}

export interface BackupStatus {
  due: boolean;
  neverBackedUp: boolean;
  lastBackupAt: number | null;
  reminderDays: number;
}

type Tone = 'success' | 'error' | 'info';

interface ToastState {
  id: number;
  text: string;
  tone: Tone;
}

export interface AppContextValue {
  ready: boolean;
  bootError: string | null;
  retryBoot: () => void;
  auth: AuthSnapshot | null;
  language: Language;
  isRTL: boolean;
  t: TranslateFn;
  services: AppServices;
  host: BackupHost;
  autoLockTimeout: AutoLockTimeout;
  backupStatus: BackupStatus | null;
  refreshAuth: () => Promise<AuthSnapshot>;
  refreshSettings: () => Promise<void>;
  refreshBackupStatus: () => Promise<void>;
  setLanguage: (language: Language) => Promise<void>;
  lockNow: () => Promise<void>;
  touchActivity: () => void;
  afterRestore: () => Promise<void>;
  showMessage: (text: string, tone?: Tone) => void;
  showError: (error: unknown) => void;
  getBranding: () => Promise<BrandingSource>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

const SESSION_TOUCH_INTERVAL_MS = 60_000;

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [auth, setAuth] = useState<AuthSnapshot | null>(null);
  const [language, setLanguageState] = useState<Language>('ar');
  const [services, setServices] = useState<AppServices | null>(null);
  const [autoLockTimeout, setAutoLockTimeout] = useState<AutoLockTimeout>(1);
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [bootNonce, setBootNonce] = useState(0);

  const handleRef = useRef<OpenedAppDatabase | null>(null);
  const servicesRef = useRef<AppServices | null>(null);
  const languageRef = useRef<Language>('ar');
  const authRef = useRef<AuthSnapshot | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const lastSessionTouchRef = useRef<number>(Date.now());
  const lastExitCheckRef = useRef<number>(0);

  const t = useCallback<TranslateFn>(
    (key, params) => translate(languageRef.current, key, params),
    []
  );

  const showMessage = useCallback((text: string, tone: Tone = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), text, tone });
    toastTimerRef.current = setTimeout(() => setToast(null), 3600);
  }, []);

  const showError = useCallback((error: unknown) => {
    const key = errorKey(error);
    const params = errorParams(error);
    showMessage(translate(languageRef.current, key, params), 'error');
  }, [showMessage]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const refreshBackupStatus = useCallback(async () => {
    const svc = servicesRef.current;
    if (!svc) return;
    try {
      const status = await svc.settings.isBackupDue();
      setBackupStatus(status);
    } catch {
      setBackupStatus(null);
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    const svc = servicesRef.current;
    if (!svc) throw new AppError('err_generic');
    const snapshot = await svc.auth.getAuthSnapshot();
    authRef.current = snapshot;
    setAuth(snapshot);
    if (snapshot.state === 'unlocked') {
      lastActivityRef.current = Date.now();
      await refreshBackupStatus();
    }
    return snapshot;
  }, [refreshBackupStatus]);

  const refreshSettings = useCallback(async () => {
    const svc = servicesRef.current;
    if (!svc) return;
    try {
      const [lang, timeout] = await Promise.all([
        svc.settings.getLanguage(),
        svc.settings.getAutoLockTimeout(),
      ]);
      languageRef.current = lang;
      setLanguageState(lang);
      setAutoLockTimeout(timeout);
    } catch {
      // Keep defaults if settings cannot be read.
    }
  }, []);

  const host = useMemo<BackupHost>(
    () => ({
      getHandle: () => {
        if (!handleRef.current) throw new Error('Database is not open');
        return handleRef.current;
      },
      closeMain: async () => {
        const current = handleRef.current;
        if (current) {
          await current.db.close();
        }
      },
      reopenMain: async () => {
        const opened = await openAppDatabase();
        handleRef.current = opened;
        const rebuilt = buildServices(opened.db);
        servicesRef.current = rebuilt;
        setServices(rebuilt);
        return opened;
      },
    }),
    []
  );

  // Bootstrap / retry
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setReady(false);
      setBootError(null);
      try {
        if (handleRef.current) {
          await handleRef.current.db.close().catch(() => undefined);
          handleRef.current = null;
        }
        const opened = await openAppDatabase();
        const built = buildServices(opened.db);
        const lang = await built.settings.getLanguage();
        const timeout = await built.settings.getAutoLockTimeout();
        // Apply any native genuine-exit marker before the app becomes ready,
        // so a fresh launch after an actual exit can never flash unlocked UI.
        // If locking fails, keep the native marker pending for retry and still
        // show the lock screen (fail closed) instead of stuck loading content.
        let snapshot: AuthSnapshot;
        try {
          snapshot = await reconcilePendingExit({
            peekPendingExit,
            clearPendingExit,
            getSnapshot: () => built.auth.getAuthSnapshot(),
            lockSession: () => built.auth.lock(),
          });
        } catch {
          const current = await built.auth.getAuthSnapshot().catch(() => null);
          snapshot = {
            state: 'locked',
            owner: current?.owner ?? null,
            session: current?.session ? { ...current.session, locked: true } : null,
          };
        }
        const status = await built.settings.isBackupDue();
        if (cancelled) {
          await opened.db.close().catch(() => undefined);
          return;
        }
        handleRef.current = opened;
        servicesRef.current = built;
        languageRef.current = lang;
        authRef.current = snapshot;
        lastActivityRef.current = Date.now();
        setServices(built);
        setLanguageState(lang);
        setAutoLockTimeout(timeout);
        setAuth(snapshot);
        setBackupStatus(status);
        setReady(true);
      } catch {
        if (!cancelled) {
          setBootError('boot');
          setReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bootNonce]);

  const retryBoot = useCallback(() => setBootNonce((n) => n + 1), []);

  const setLanguage = useCallback(async (next: Language) => {
    const svc = servicesRef.current;
    if (!svc) return;
    await svc.settings.setLanguage(next);
    languageRef.current = next;
    setLanguageState(next);
  }, []);

  const afterRestore = useCallback(async () => {
    const svc = servicesRef.current;
    if (!svc) return;
    const [lang, timeout] = await Promise.all([svc.settings.getLanguage(), svc.settings.getAutoLockTimeout()]);
    languageRef.current = lang;
    setLanguageState(lang);
    setAutoLockTimeout(timeout);
    const snapshot = await svc.auth.getAuthSnapshot();
    authRef.current = snapshot;
    setAuth(snapshot);
    await refreshBackupStatus();
  }, [refreshBackupStatus]);

  const lockNow = useCallback(async () => {
    const svc = servicesRef.current;
    if (!svc || authRef.current?.state !== 'unlocked') return;
    try {
      await svc.auth.lock();
    } catch {
      // Even if persisting the lock fails, hide app content immediately.
    }
    const snapshot = await svc.auth.getAuthSnapshot().catch(() => null);
    if (snapshot) {
      authRef.current = snapshot;
      setAuth(snapshot);
    } else {
      setAuth((prev) => (prev ? { ...prev, state: 'locked' } : prev));
    }
  }, []);

  const failClosedToLock = useCallback(() => {
    setAuth((prev) => {
      if (!prev || prev.state !== 'unlocked') return prev;
      const locked: AuthSnapshot = {
        ...prev,
        state: 'locked',
        session: prev.session ? { ...prev.session, locked: true } : null,
      };
      authRef.current = locked;
      return locked;
    });
  }, []);

  /**
   * Applies a native genuine-exit marker if present. Returns true when a
   * marker was found and handled (locked or already non-unlocked), false when
   * there was no marker. On any failure it hides unlocked content immediately
   * (fail closed) while leaving the native marker pending for a retry.
   */
  const applyPendingExit = useCallback(async (): Promise<boolean> => {
    const svc = servicesRef.current;
    if (!svc) return false;
    try {
      const pending = await peekPendingExit();
      if (!pending) return false;
      const next = await reconcilePendingExit({
        peekPendingExit,
        clearPendingExit,
        getSnapshot: () => svc.auth.getAuthSnapshot(),
        lockSession: () => svc.auth.lock(),
      });
      authRef.current = next;
      setAuth(next);
      return true;
    } catch {
      failClosedToLock();
      return false;
    }
  }, [failClosedToLock]);

  const touchActivity = useCallback(() => {
    const now = Date.now();
    lastActivityRef.current = now;
    if (authRef.current?.state === 'unlocked') {
      if (now - lastSessionTouchRef.current > SESSION_TOUCH_INTERVAL_MS) {
        lastSessionTouchRef.current = now;
        servicesRef.current?.auth.touchSession().catch(() => undefined);
      }
      // Safety net for the rare case where a new task attaches to a live JS
      // runtime without an AppState 'active' transition.
      if (now - lastExitCheckRef.current > 1_500) {
        lastExitCheckRef.current = now;
        void applyPendingExit();
      }
    }
  }, [applyPendingExit]);

  // Genuine-exit security policy (Android):
  // AppState 'background'/'inactive' is NEVER treated as proof of exit, so
  // Home, temporary app switching, system pickers, the share sheet, biometric
  // prompts and in-app navigation never lock or request fingerprint.
  // Instead, native SessionGuard records genuine exits / fresh task launches
  // (fresh task creation with no saved state, finishing activity, Recents
  // task removal). Bootstrap applies that marker above; this listener applies
  // it if a brand-new task attaches to an already-running JS runtime. Session
  // TTL is also enforced when returning to an expired unlocked session.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let running = false;
    const onForeground = async () => {
      if (running || cancelled) return;
      const svc = servicesRef.current;
      if (!svc) return;
      running = true;
      try {
        const applied = await applyPendingExit();
        if (cancelled || applied) return;
        // Safety net for the 7-day TTL when the session expired while the
        // app was merely backgrounded.
        const current = authRef.current;
        if (current && isSessionExpired(current, Date.now())) {
          const next = await svc.auth.getAuthSnapshot();
          if (cancelled) return;
          authRef.current = next;
          setAuth(next);
        }
      } finally {
        running = false;
      }
    };
    const subscription = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next === 'active') {
        void onForeground();
      }
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [ready, applyPendingExit]);

  const getBranding = useCallback(async (): Promise<BrandingSource> => {
    const svc = servicesRef.current;
    if (!svc) return { profile: null, logoDataUri: null };
    try {
      const profile = await svc.factory.getProfile();
      let logoDataUri: string | null = null;
      if (profile?.logoAttachmentId) {
        logoDataUri = await svc.attachments.getDataUri(profile.logoAttachmentId);
      }
      return { profile, logoDataUri };
    } catch {
      return { profile: null, logoDataUri: null };
    }
  }, []);

  const isRTL = language === 'ar';

  const value = useMemo<AppContextValue | null>(() => {
    if (!services) return null;
    return {
      ready,
      bootError,
      retryBoot,
      auth,
      language,
      isRTL,
      t: (key, params) => translate(language, key, params),
      services,
      host,
      autoLockTimeout,
      backupStatus,
      refreshAuth,
      refreshSettings,
      refreshBackupStatus,
      setLanguage,
      lockNow,
      touchActivity,
      afterRestore,
      showMessage,
      showError,
      getBranding,
    };
  }, [
    ready,
    bootError,
    retryBoot,
    auth,
    language,
    isRTL,
    services,
    host,
    autoLockTimeout,
    backupStatus,
    refreshAuth,
    refreshSettings,
    refreshBackupStatus,
    setLanguage,
    lockNow,
    touchActivity,
    afterRestore,
    showMessage,
    showError,
    getBranding,
  ]);

  if (!value) {
    return (
      <View style={styles.boot}>
        <LogoMark size={92} onDark />
        <View style={styles.bootBrandWrap}>
          <BrandWordmark onDark tagline={translate('ar', 'mob_app_tagline')} align="center" wordSize={27} />
        </View>
        <Text style={styles.bootText}>{translate('ar', 'mob_loading')}</Text>
      </View>
    );
  }

  if (!ready) {
    return (
      <View style={styles.boot}>
        <LogoMark size={92} onDark />
        <View style={styles.bootBrandWrap}>
          <BrandWordmark onDark tagline={value.t('mob_app_tagline')} align="center" wordSize={27} />
        </View>
        <Text style={styles.bootText}>{value.t('mob_loading')}</Text>
      </View>
    );
  }

  if (bootError) {
    return (
      <View style={styles.boot}>
        <LogoMark size={92} onDark />
        <View style={styles.bootBrandWrap}>
          <BrandWordmark onDark tagline={value.t('mob_app_tagline')} align="center" wordSize={27} />
        </View>
        <Text style={[styles.bootText, { color: palette.dangerBg }]}>{value.t('err_generic')}</Text>
        <Text style={styles.bootRetry} onPress={retryBoot}>
          {value.t('mob_retry')}
        </Text>
      </View>
    );
  }

  return (
    <AppContext.Provider value={value}>
      <View style={styles.root} onTouchStart={touchActivity}>
        {children}
        {toast ? (
          <View pointerEvents="none" style={styles.toastWrap}>
            <View
              style={[
                styles.toast,
                toast.tone === 'error' && styles.toastError,
                toast.tone === 'success' && styles.toastSuccess,
              ]}
            >
              <Text style={styles.toastText}>{toast.text}</Text>
            </View>
          </View>
        ) : null}
      </View>
    </AppContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.background },
  boot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: palette.navy950,
    padding: 24,
  },
  bootBrandWrap: { marginTop: 18 },
  bootText: {
    marginTop: 16,
    color: '#cbd5e1',
    fontFamily: fonts.regular,
    fontSize: 14,
    textAlign: 'center',
  },
  bootRetry: {
    marginTop: 18,
    color: '#ffffff',
    backgroundColor: palette.primary,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 12,
    overflow: 'hidden',
    fontFamily: fonts.bold,
  },
  toastWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 92,
    alignItems: 'center',
    zIndex: 999,
  },
  toast: {
    maxWidth: 520,
    width: '100%',
    backgroundColor: palette.navy900,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 14,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  toastError: { backgroundColor: '#991b1b' },
  toastSuccess: { backgroundColor: '#065f46' },
  toastText: {
    color: '#ffffff',
    fontFamily: fonts.semibold,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
  },
});
