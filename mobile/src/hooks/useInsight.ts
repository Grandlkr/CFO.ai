import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { chatApi } from '../lib/api';
import { buildInsightPrompt } from '../lib/chatContext';
import { insightStorage } from '../lib/storage';
import type { DashboardInsight, InventoryItem, Transaction } from '../types';
import { useBusiness } from './useBusiness';

// Powers the Dashboard's Insights card. Cached per business (not re-generated
// on every screen visit — a Gemini "thinking" call costs several seconds and
// real quota) and only regenerated when the user asks, or automatically
// once the very first time a business has real data to reason about.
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
    if (!userId || !businessId) return;
    insightStorage.get(userId, businessId).then((cached) => {
      setInsight(cached);
      setLoadedFor(businessId);
    });
  }, [userId, businessId]);

  const refresh = useCallback(async () => {
    if (!userId || !businessId || !profile || !hasData) return;
    setLoading(true);
    setError(null);
    try {
      const prompt = buildInsightPrompt(transactions, inventory, profile.name, profile.currency);
      const { reply } = await chatApi.send(prompt);
      const next: DashboardInsight = { text: reply.trim(), generatedAt: new Date().toISOString() };
      setInsight(next);
      await insightStorage.set(userId, businessId, next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't generate an insight right now.");
    } finally {
      setLoading(false);
    }
  }, [userId, businessId, profile, hasData, transactions, inventory]);

  // Auto-generate exactly once per business: the first time this business
  // has data but has never had an insight generated for it before.
  useEffect(() => {
    if (loadedFor !== businessId || !userId || !hasData || insight || loading) return;
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedFor, businessId, userId, hasData, insight]);

  return { insight, loading, error, hasData, refresh };
}
