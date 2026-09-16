import Constants from 'expo-constants';
import { Platform } from 'react-native';

// expo-notifications doesn't support web at all (Expo's own docs: "Web
// platform is not supported") -- every call here is a no-op there, and the
// in-app Toast (useToastStore) is what carries the "done" signal on web.
// On native, this fires a real local/system notification immediately
// (trigger: null), landing in the OS notification tray the same way a
// remote push would -- no push token/backend infra needed for this
// "let the user know a report finished generating" use case.
//
// Loaded lazily via require(), NOT a static top-level import: as of SDK 53,
// Android push functionality was pulled from Expo Go entirely, and
// expo-notifications throws right at import evaluation there (not just when
// a notification API is called) -- confirmed directly (Expo Go: "Route
// .../reports.tsx is missing the required default export", because the
// screen that imports this file never finished evaluating). A static
// import crashes the whole module graph of anything that imports this file,
// in Expo Go, regardless of whether isExpoGo below would have skipped the
// call anyway -- only a deferred require() inside a function avoids that.

const isExpoGo = Constants.appOwnership === 'expo';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let notificationsModule: any = null;
function getNotifications() {
  if (Platform.OS === 'web' || isExpoGo) return null;
  if (!notificationsModule) {
    try {
      notificationsModule = require('expo-notifications');
    } catch {
      return null; // native module genuinely unavailable -- treat like Expo Go
    }
  }
  return notificationsModule;
}

let handlerSet = false;
function ensureHandler(Notifications: NonNullable<ReturnType<typeof getNotifications>>) {
  if (handlerSet) return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

let askedPermission = false;
async function ensurePermission(Notifications: NonNullable<ReturnType<typeof getNotifications>>): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (askedPermission) return false; // don't nag every export if they said no once
  askedPermission = true;
  const requested = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: false, allowSound: false } });
  return requested.granted;
}

export async function notifyReportReady(title: string, body: string): Promise<void> {
  const Notifications = getNotifications();
  if (!Notifications) return; // web, Expo Go, or the native module isn't there -- Toast still carries the signal
  try {
    ensureHandler(Notifications);
    const granted = await ensurePermission(Notifications);
    if (!granted) return;
    await Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: null });
  } catch {
    // Notification failing is never worth surfacing as an error -- the
    // report itself already succeeded by the time this is called.
  }
}
