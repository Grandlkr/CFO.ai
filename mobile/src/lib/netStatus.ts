import { useEffect, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';

export function useIsOnline(): boolean {
  const [isOnline, setIsOnline] = useState(true);

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      setIsOnline(Boolean(state.isConnected && state.isInternetReachable !== false));
    });
    return unsubscribe;
  }, []);

  return isOnline;
}

// Imperative one-shot check for callers that aren't components (can't use
// the useIsOnline hook) -- businessStore.ts and app/index.tsx's ledger
// prefetch, which need a connectivity read before deciding whether to hit
// the network or just serve cache.
export async function getIsOnline(): Promise<boolean> {
  const state = await NetInfo.fetch();
  return Boolean(state.isConnected && state.isInternetReachable !== false);
}

export function onReconnect(callback: () => void): () => void {
  let wasOnline = true;
  return NetInfo.addEventListener((state) => {
    const nowOnline = Boolean(state.isConnected && state.isInternetReachable !== false);
    if (nowOnline && !wasOnline) callback();
    wasOnline = nowOnline;
  });
}
