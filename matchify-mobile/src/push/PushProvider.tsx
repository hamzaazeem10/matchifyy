import { useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { createContext, use, useCallback, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { api } from '@/api/client';
import { useUser } from '@/auth/session';
import { appPath } from '@/lib/links';
import { disablePush, enablePush, onNewToken, postponePush, pushData, syncPush, type PushStatus } from './push';

interface PushValue {
  /** null until it is known. */
  status: PushStatus | null;
  enable: () => Promise<PushStatus>;
  disable: () => Promise<PushStatus>;
  postpone: () => Promise<PushStatus>;
}

const PushContext = createContext<PushValue>({ status: null, enable: async () => 'missing', disable: async () => 'off', postpone: async () => 'off' });
export const usePush = () => use(PushContext);

/** Lives inside the signed-in part of the app, so a tapped notification waits until someone is signed in. */
export function PushProvider({ children }: PropsWithChildren) {
  const { id, role } = useUser();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<PushStatus | null>(null);

  useEffect(() => {
    let active = true;
    const sync = () => void syncPush().then((s) => active && setStatus(s)).catch(() => undefined);
    sync();
    // Coming back from Android's settings, where notifications may have been allowed or blocked.
    const appState = AppState.addEventListener('change', (next) => next === 'active' && sync());
    const stopTokens = onNewToken();
    return () => {
      active = false;
      appState.remove();
      stopTokens();
    };
  }, [id]);

  useEffect(() => {
    const subscription = Notifications.addNotificationReceivedListener(() => {
      // What just happened is probably on screen somewhere: a booking, a match, the bell.
      void queryClient.invalidateQueries();
    });
    return () => subscription.remove();
  }, [queryClient]);

  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!response) return;
    Notifications.clearLastNotificationResponse();
    const data = pushData(response.notification);
    router.push(appPath(data.path, role) as Href);
    if (typeof data.notificationId === 'string' && /^\d+$/.test(data.notificationId)) {
      void api
        .patch(`/notifications/${data.notificationId}/read`)
        .then(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }))
        .catch(() => undefined);
    }
  }, [response, role, queryClient]);

  const run = useCallback(async (action: () => Promise<PushStatus>) => {
    const next = await action();
    setStatus(next);
    return next;
  }, []);
  const value = useMemo<PushValue>(
    () => ({ status, enable: () => run(enablePush), disable: () => run(disablePush), postpone: () => run(postponePush) }),
    [status, run],
  );
  return <PushContext value={value}>{children}</PushContext>;
}
