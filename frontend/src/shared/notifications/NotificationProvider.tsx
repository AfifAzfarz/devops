import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Bell, X } from 'lucide-react';
import { getPreferences, getUnreadCount } from '@/api/notifications';
import type { Notification, NotificationPreferences } from '@/types';
import { useSocket } from '@/hooks/useSocket';
import { playNotificationChime, unlockNotificationSound } from '@/shared/lib/notificationSound';

/**
 * Live notifications.
 *
 * One socket for the tab; every `notification:new` frame updates the unread
 * badge and the list cache immediately, so the bell is no longer correct-only
 * after a 30-second poll. The polling is kept as a slow fallback for the case
 * where the websocket never connects (proxy in the way, browser suspended).
 *
 * Sound is synthesised, not shipped as an asset — see `notificationSound.ts` —
 * and obeys the user's preference from Digital Me.
 */

interface NotificationContextValue {
  unreadCount: number;
  /** Sound is on and the audio context has been unlocked by a gesture. */
  soundEnabled: boolean;
  setSoundEnabled: (next: boolean) => void;
  /** Chime once, e.g. from a "test sound" button in settings. */
  playTestChime: () => void;
  /** Show a sample popup (and chime) without waiting for a real event. */
  previewNotification: () => void;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

const FALLBACK_POLL_MS = 5 * 60 * 1000;

export function NotificationProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { socket } = useSocket();
  const [toasts, setToasts] = useState<Notification[]>([]);
  const toastTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const [soundOverride, setSoundOverride] = useState<boolean | null>(null);

  const { data: prefs } = useQuery<NotificationPreferences>({
    queryKey: ['notification-preferences'],
    queryFn: getPreferences,
    staleTime: 5 * 60 * 1000,
  });

  const { data: serverUnread = 0 } = useQuery<number>({
    queryKey: ['notifications', 'unread'],
    queryFn: getUnreadCount,
    refetchInterval: socket?.connected ? false : FALLBACK_POLL_MS,
    refetchOnWindowFocus: true,
  });

  // Local delta so a frame that arrives between refetches still shows at once.
  const [localUnread, setLocalUnread] = useState<number | null>(null);
  const unreadCount = localUnread ?? serverUnread;

  useEffect(() => {
    if (localUnread !== null && serverUnread === localUnread) setLocalUnread(null);
  }, [serverUnread, localUnread]);

  const soundEnabled = soundOverride ?? prefs?.sound ?? true;
  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;

  // Autoplay policies require a gesture before audio can play. Any first
  // interaction unlocks it for the rest of the session.
  useEffect(() => {
    const unlock = () => unlockNotificationSound();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const handleNew = useCallback(
    (notification: Notification) => {
      setLocalUnread((current) => (current ?? serverUnread) + 1);

      // Seed/refresh the bell's first page so the dropdown is right the moment
      // it is opened, rather than showing yesterday's list.
      queryClient.setQueryData<{ data: Notification[] }>(['notifications', 'recent'], (old) => {
        if (!old) return old;
        return { ...old, data: [notification, ...old.data].slice(0, 10) };
      });
      void queryClient.invalidateQueries({ queryKey: ['notifications', 'page'] });

      if (soundRef.current) playNotificationChime();

      // Bottom-right popup, governed by the same Digital Me preference as the
      // bell. The sound above is a separate toggle.
      if (prefs?.inApp !== false) {
        setToasts((current) => [notification, ...current].slice(0, 3));
        toastTimers.current[notification.id] = setTimeout(() => {
          setToasts((current) => current.filter((item) => item.id !== notification.id));
        }, 7000);
      }
    },
    [queryClient, serverUnread, prefs?.inApp]
  );

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  const dismissToast = useCallback((id: number) => {
    clearTimeout(toastTimers.current[id]);
    delete toastTimers.current[id];
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    if (!socket) return;
    socket.on('notification:new', handleNew);
    return () => {
      socket.off('notification:new', handleNew);
    };
  }, [socket, handleNew]);

  const setSoundEnabled = useCallback(
    (next: boolean) => {
      setSoundOverride(next);
      if (next) {
        unlockNotificationSound();
        playNotificationChime();
      }
    },
    []
  );

  const previewNotification = useCallback(() => {
    const preview = {
      id: -Date.now(),
      userId: 0,
      type: 'system',
      title: 'Preview notification',
      message: 'This is how a new notification appears — click it to open the related page.',
      link: '/notifications',
      isRead: false,
      createdAt: new Date().toISOString(),
    } as Notification;

    setToasts((current) => [preview, ...current].slice(0, 3));
    toastTimers.current[preview.id] = setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== preview.id));
    }, 7000);
    if (soundRef.current) playNotificationChime();
  }, []);

  const value = useMemo<NotificationContextValue>(
    () => ({
      unreadCount,
      soundEnabled,
      setSoundEnabled,
      playTestChime: () => playNotificationChime(),
      previewNotification,
    }),
    [unreadCount, soundEnabled, setSoundEnabled, previewNotification]
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}

      {/* Bottom-right live popups. Clicking opens the related page. */}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[80] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className="pointer-events-auto animate-in slide-in-from-right-full rounded-lg border bg-card p-3 shadow-lg dark:border-gray-700"
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Bell className="h-4 w-4" />
              </span>
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => {
                  dismissToast(toast.id);
                  navigate(toast.link || '/notifications');
                }}
              >
                <p className="truncate text-sm font-semibold">{toast.title}</p>
                <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                  {toast.message}
                </p>
              </button>
              <button
                type="button"
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </NotificationContext.Provider>
  );
}

export function useNotifications(): NotificationContextValue {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used inside <NotificationProvider>');
  }
  return context;
}
