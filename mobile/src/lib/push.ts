import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { pushApi } from './api';

// Same "Expo Go can't do this, load it lazily" situation as notify.ts --
// see that file's header comment for the full explanation (SDK 53 pulled
// push functionality from Expo Go; a static top-level import crashes the
// whole module graph of anything that imports this file there, regardless
// of whether the call below would have skipped it anyway).
const isExpoGo = Constants.appOwnership === 'expo';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let notificationsModule: any = null;
function getNotifications() {
  if (Platform.OS === 'web' || isExpoGo) return null;
  if (!notificationsModule) {
    try {
      notificationsModule = require('expo-notifications');
    } catch {
      return null;
    }
  }
  return notificationsModule;
}

const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;

let registering = false;

// Registers this device's Expo push token with the backend so
// push.py:send_push_to_user() can reach it -- e.g. a "you've been added to
// <business>" notification. Best-effort and silent on any failure (no
// physical device, permission denied, Expo Go, web, no projectId configured
// yet): a missing push registration should never surface as an error to the
// user, it just means this device won't get remote pushes.
export async function registerForPushNotifications(): Promise<void> {
  if (registering) return;
  registering = true;
  try {
    const Notifications = getNotifications();
    if (!Notifications || !projectId) return;

    const current = await Notifications.getPermissionsAsync();
    let granted = current.granted;
    if (!granted && current.canAskAgain !== false) {
      const requested = await Notifications.requestPermissionsAsync();
      granted = requested.granted;
    }
    if (!granted) return;

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    if (!token) return;
    await pushApi.subscribeExpo(token);
  } catch {
    // Never worth surfacing -- see comment above.
  } finally {
    registering = false;
  }
}
