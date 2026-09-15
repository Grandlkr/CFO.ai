import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

// expo-notifications doesn't support web at all (Expo's own docs: "Web
// platform is not supported") -- every call here is a no-op there, and the
// in-app Toast (useToastStore) is what carries the "done" signal on web.
// On native, this fires a real local/system notification immediately
// (trigger: null), landing in the OS notification tray the same way a
// remote push would -- no push token/backend infra needed for this
// "let the user know a report finished generating" use case.

let handlerSet = false;
function ensureHandler() {
  if (handlerSet || Platform.OS === 'web') return;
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
async function ensurePermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (askedPermission) return false; // don't nag every export if they said no once
  askedPermission = true;
  const requested = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: false, allowSound: false } });
  return requested.granted;
}

export async function notifyReportReady(title: string, body: string): Promise<void> {
  if (Platform.OS === 'web') return;
  ensureHandler();
  try {
    const granted = await ensurePermission();
    if (!granted) return;
    await Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: null });
  } catch {
    // Notification failing is never worth surfacing as an error -- the
    // report itself already succeeded by the time this is called.
  }
}
