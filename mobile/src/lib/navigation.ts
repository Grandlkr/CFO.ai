import { router } from 'expo-router';

type Href = Parameters<typeof router.replace>[0];

// router.back() assumes there's a previous screen in the history stack to
// pop to -- true when a screen is reached by pushing from within the app
// (the normal case), but not when it's the only entry in history: a hard
// refresh on web while sitting on e.g. /inventory/new?id=X, or a deep link
// straight into a form screen. router.back() then has nothing to go back
// to and Expo Router logs "GO_BACK was not handled by any navigator" and
// does nothing -- the close/back button just silently stops working.
// router.canGoBack() is Expo Router's own way to check first; fall back to
// replacing (not pushing, so this doesn't itself become a dead-end back
// target) with a sensible default screen instead.
export function goBackOrReplace(fallback: Href = '/dashboard'): void {
  if (router.canGoBack()) {
    router.back();
  } else {
    router.replace(fallback);
  }
}
