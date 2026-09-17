import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { chatApi } from '../lib/api';
import { buildFallbackInsight } from '../lib/insightFallback';
import { isLowStock } from '../lib/inventoryMatch';
import { insightStorage } from '../lib/storage';
import type { DashboardInsight, InventoryItem, Transaction } from '../types';
import { useBusiness } from './useBusiness';

// A cheap proxy for "has anything Òwò would comment on actually changed" --
// transaction/item counts alone would miss an edited amount with no new row,
// so the running total is folded in too. This is what makes the insight
// auto-refresh once there's something new to say, instead of the old
// behavior of generating exactly once per business ever and then sitting
// there stale no matter how many sales got logged afterward.
function computeFingerprint(transactions: Transaction[], inventory: InventoryItem[]): string {
  const txSum = transactions.reduce((s, t) => s + t.amount, 0);
  const lowStockCount = inventory.filter(isLowStock).length;
  return `${transactions.length}:${inventory.length}:${lowStockCount}:${Math.round(txSum * 100)}`;
}

// Powers the Dashboard's Insights card. Cached per business (not re-generated
// on every screen visit — a Gemini "thinking" call costs several seconds and
// real quota) and only regenerated when the user asks, or automatically once
// the data it was generated from is no longer current.
export function useInsight(transactions: Transaction[], inventory: InventoryItem[]) {
  const { session } = useAuth();
  const { profile } = useBusiness();
  const userId = session?.user.id;
  const businessId = profile?.businessId;

  const [insight, setInsight] = useState<DashboardInsight | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  const hasData = transactions.length > 0 || inventory.length > 0;

  useEffect(() => {
    // Cleared synchronously, before the (async) cached-insight read below
    // even starts -- otherwise the PREVIOUS business's insight text stays
    // rendered on screen for however long that read takes, under the
    // newly-active business. That's what "insight carries over between
    // businesses" actually was: not a storage-scoping bug (insightStorage
    // is correctly keyed by businessId), a state-timing one.
    setInsight(null);
    setLoadedFor(null);
    if (!userId || !businessId) return;
    let cancelled = false; // guards against an out-of-order resolution if businessId changes again before this read finishes
    insightStorage.get(userId, businessId).then((cached) => {
      if (cancelled) return;
      setInsight(cached);
      setLoadedFor(businessId);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, businessId]);

  // Runs the exact same agent/tools/model as the real chat (chatApi.
  // streamInsight -- see ai.py's chat_stream with insight=True), instead of
  // the old client-built context blob sent to the no-memory/no-tools /chat
  // endpoint. Grounded in live server-side data (get_transactions/
  // get_inventory/get_report), not a capped, hand-assembled snapshot.
  const refresh = useCallback(async () => {
    if (!userId || !businessId || !profile || !hasData) return;
    setLoading(true);
    setError(null);
    let streamed = '';
    let streamError: string | null = null;
    await chatApi.streamInsight(businessId, {
      onToken: (chunk) => {
        streamed += chunk;
      },
      onError: (message) => {
        streamError = message;
      },
    });
    // Always populated: if the agent call failed outright or came back
    // empty, fall back to a deterministic, locally-computed line instead of
    // leaving the card on a bare error -- less sharp, but never blank.
    const text = streamed.trim() || buildFallbackInsight(transactions, inventory, profile.currency);
    const next: DashboardInsight = {
      text,
      generatedAt: new Date().toISOString(),
      fingerprint: computeFingerprint(transactions, inventory),
    };
    setInsight(next);
    setError(streamed.trim() ? null : streamError);
    await insightStorage.set(userId, businessId, next);
    setLoading(false);
  }, [userId, businessId, profile, hasData, transactions, inventory]);

  // Auto-generate whenever this business has data but no insight cached for
  // it yet, OR the cached one's fingerprint no longer matches the current
  // transactions/inventory (new sale, new expense, an edited amount, stock
  // moving in or out of low-stock -- anything Òwò would actually have
  // something new to say about).
  useEffect(() => {
    if (loadedFor !== businessId || !userId || !hasData || loading) return;
    const fingerprint = computeFingerprint(transactions, inventory);
    if (insight?.fingerprint === fingerprint) return;
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedFor, businessId, userId, hasData, insight, transactions, inventory]);

  return { insight, loading, error, hasData, refresh };
}
