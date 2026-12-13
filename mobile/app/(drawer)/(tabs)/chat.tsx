import { MaterialIcons } from '../../../src/components/icons/MaterialIcons';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { BusinessSwitcherButton } from '../../../src/components/BusinessSwitcherButton';
import { EmptyState } from '../../../src/components/EmptyState';
import { GeometricBadge } from '../../../src/components/GeometricBadge';
import { InvoiceCard } from '../../../src/components/InvoiceCard';
import { MessageBubble } from '../../../src/components/MessageBubble';
import { OfflineBanner } from '../../../src/components/OfflineBanner';
import { ProposalCard } from '../../../src/components/ProposalCard';
import { ReportCard } from '../../../src/components/ReportCard';
import { useAuth } from '../../../src/context/AuthContext';
import { useBusiness } from '../../../src/hooks/useBusiness';
import { useLedger } from '../../../src/hooks/useLedger';
import { chatApi } from '../../../src/lib/api';
import { useToastStore } from '../../../src/store/toastStore';
import { colors, radius, spacing, typography } from '../../../src/lib/theme';
import type { ChatInvoiceReady, ChatMessage, ChatProposal, ChatReportReady } from '../../../src/types';

// Server-side memory (chat_messages, via chatApi.history/stream) replaces
// the old per-device chatHistoryStorage -- a conversation now follows the
// business across devices instead of staying local. buildChatPrompt's
// client-built context blob is gone too: the agent fetches its own data via
// tools now, rather than the app guessing what to hand it up front.
type ChatItem =
  | { id: string; kind: 'text'; message: ChatMessage }
  | { id: string; kind: 'proposal'; proposal: ChatProposal }
  | { id: string; kind: 'report'; report: ChatReportReady }
  | { id: string; kind: 'invoice'; invoice: ChatInvoiceReady };

export default function ChatScreen() {
  const { session } = useAuth();
  const { profile } = useBusiness();
  const { transactions, inventory, isOnline, lastSyncedAt } = useLedger();
  const [items, setItems] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const listRef = useRef<FlatList<ChatItem>>(null);

  const businessId = profile?.businessId;

  useEffect(() => {
    // Cleared synchronously up front, same fix as useInsight.ts's -- without
    // this, the FlatList below renders `items` regardless of `loaded`, so
    // the PREVIOUS business's whole conversation stayed on screen for
    // however long chatApi.history() took to resolve for the new one.
    setItems([]);
    if (!businessId) {
      setLoaded(true);
      return;
    }
    setLoaded(false);
    let cancelled = false; // guards an out-of-order resolution if businessId changes again before this finishes
    Promise.all([chatApi.history(businessId), chatApi.pending(businessId).catch(() => null)])
      .then(([rows, pending]) => {
        if (cancelled) return;
        const next: ChatItem[] = rows.map((r) => ({
          id: r.id,
          kind: 'text' as const,
          message: { id: r.id, role: r.role === 'user' ? 'user' : ('ai' as const), text: r.content, createdAt: r.created_at },
        }));
        // Restores the confirm/cancel card if one was left unresolved --
        // see chatApi.pending's own comment for the exact scope (still
        // lost on a server restart or past the 30-min TTL).
        if (pending) {
          next.push({
            id: pending.proposal_id,
            kind: 'proposal',
            proposal: { proposalId: pending.proposal_id, items: pending.items || [], resolved: null },
          });
        }
        setItems(next);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [businessId]);

  const hasData = transactions.length > 0 || inventory.length > 0;

  function updateProposal(proposalId: string, updated: ChatProposal) {
    setItems((prev) => prev.map((it) => (it.kind === 'proposal' && it.proposal.proposalId === proposalId ? { ...it, proposal: updated } : it)));
  }

  async function handleSend() {
    const text = input.trim();
    // businessId guard mirrors a real bug found and fixed on wa: the input
    // footer isn't gated on business state the way the rest of the screen
    // is, so without this a send while there's no active business silently
    // no-ops with no feedback. editable={!!businessId} below is the primary
    // guard; this is defense in depth.
    if (!text || sending || !businessId) return;
    setInput('');
    setSending(true);

    const localId = `local-${Date.now()}`;
    setItems((prev) => [
      ...prev,
      { id: localId, kind: 'text', message: { id: localId, role: 'user', text, createdAt: new Date().toISOString() } },
    ]);

    let streamed = '';
    let proposalReceived: ChatProposal | null = null;
    let reportReceived: ChatReportReady | null = null;
    let invoiceReceived: ChatInvoiceReady | null = null;

    await chatApi.stream(businessId, text, {
      onToken: (chunk) => {
        streamed += chunk;
        setStreamingText(streamed);
      },
      onProposal: (data) => {
        proposalReceived = {
          proposalId: data.proposal_id,
          items: (data.items || []) as ChatProposal['items'],
          resolved: null,
        };
      },
      onReport: (data) => {
        reportReceived = { reportId: data.report_id, periodLabel: data.period_label };
      },
      onInvoice: (data) => {
        invoiceReceived = {
          businessName: data.business_name,
          currency: data.currency,
          recipient: data.recipient,
          dueDate: data.due_date,
          note: data.note,
          lines: data.lines,
          total: data.total,
        };
      },
      onError: () => {
        setStreamingText(null);
        // The user's own turn never actually made it (nothing was persisted
        // server-side either -- append_chat_message runs inside the same
        // request that failed) -- pulling the optimistic bubble back out
        // and giving the typed text back to the input is what actually lets
        // them retry/edit, instead of it sitting in history looking sent
        // while nothing happened. A toast carries the failure now instead
        // of an AI-bubble reply, which would otherwise look like an answer
        // to a message no longer visible above it.
        setItems((prev) => prev.filter((it) => it.id !== localId));
        setInput(text);
        useToastStore.getState().show(
          isOnline ? "Couldn't reach Òwò -- your message is back in the box, try again." : "You're offline -- your message is back in the box, I'll be here when you're back.",
          'error'
        );
      },
      onDone: () => {
        setStreamingText(null);
        setItems((prev) => {
          const next = [...prev];
          if (streamed) {
            const aiId = `ai-${Date.now()}`;
            next.push({ id: aiId, kind: 'text', message: { id: aiId, role: 'ai', text: streamed, createdAt: new Date().toISOString() } });
          }
          if (proposalReceived) {
            next.push({ id: proposalReceived.proposalId, kind: 'proposal', proposal: proposalReceived });
          }
          if (reportReceived) {
            next.push({ id: `report-${reportReceived.reportId ?? Date.now()}`, kind: 'report', report: reportReceived });
          }
          if (invoiceReceived) {
            next.push({ id: `invoice-${Date.now()}`, kind: 'invoice', invoice: invoiceReceived });
          }
          return next;
        });
      },
    });

    setSending(false);
  }

  const canType = !!businessId && !sending;
  const canSend = canType && !!input.trim();

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <GeometricBadge icon="smart-toy" size={40} />
          <View>
            <Text style={styles.title}>Òwò</Text>
            <Text style={styles.subtitle}>Your AI CFO</Text>
          </View>
        </View>
        <BusinessSwitcherButton />
      </View>

      {!isOnline ? (
        <View style={styles.bannerWrap}>
          <OfflineBanner lastSyncedAt={lastSyncedAt} />
        </View>
      ) : null}

      {!businessId ? (
        <View style={styles.emptyWrap}>
          <EmptyState icon="storefront" title="Add your first business" message="Switch or add a business to start chatting with Òwò." />
        </View>
      ) : loaded && items.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            icon="smart-toy"
            title={hasData ? 'Ask Òwò anything' : "There's no transaction data yet"}
            message={
              hasData
                ? 'I can see your transactions and inventory — ask about cash flow, low stock, or trends.'
                : "I can't give you an overview yet since nothing has been logged. Record a sale or expense first, then come back and ask me about it."
            }
          />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={items}
          keyExtractor={(it) => it.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => {
            if (item.kind === 'proposal') {
              return <ProposalCard proposal={item.proposal} onResolved={(updated) => updateProposal(item.proposal.proposalId, updated)} />;
            }
            if (item.kind === 'report') return <ReportCard report={item.report} />;
            if (item.kind === 'invoice') return <InvoiceCard invoice={item.invoice} />;
            return <MessageBubble message={item.message} />;
          }}
          ListFooterComponent={
            streamingText !== null ? (
              <MessageBubble message={{ id: 'streaming', role: 'ai', text: streamingText, createdAt: new Date().toISOString() }} />
            ) : sending ? (
              <ThinkingBubble />
            ) : null
          }
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        />
      )}

      <View style={styles.inputBar}>
        <TextInput
          style={styles.input}
          placeholder={businessId ? 'Ask a financial question...' : 'Add a business first...'}
          placeholderTextColor={colors.onSurfaceVariant}
          value={input}
          onChangeText={setInput}
          editable={canType}
          multiline
        />
        <Pressable style={[styles.sendButton, !canSend && styles.sendButtonDisabled]} onPress={handleSend} disabled={!canSend}>
          {sending ? <ActivityIndicator color={colors.onPrimary} size="small" /> : <MaterialIcons name="send" size={18} color={colors.onPrimary} />}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

// Gemini/DeepSeek's "thinking" reply can take 10-15s+ — without this, that
// latency reads as the app being broken rather than just working slowly.
function ThinkingBubble() {
  const dots = useRef([new Animated.Value(0.3), new Animated.Value(0.3), new Animated.Value(0.3)]).current;

  useEffect(() => {
    const animations = dots.map((dot, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 150),
          Animated.timing(dot, { toValue: 1, duration: 350, useNativeDriver: true }),
          Animated.timing(dot, { toValue: 0.3, duration: 350, useNativeDriver: true }),
        ])
      )
    );
    animations.forEach((a) => a.start());
    return () => animations.forEach((a) => a.stop());
  }, [dots]);

  return (
    <View style={styles.thinkingWrapper}>
      <View style={styles.thinkingBubble}>
        {dots.map((dot, i) => (
          <Animated.View key={i} style={[styles.thinkingDot, { opacity: dot }]} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.surfaceContainerLow },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.md, backgroundColor: colors.background, borderBottomWidth: 1, borderBottomColor: colors.outlineVariant },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  avatar: { width: 40, height: 40, borderRadius: radius.full, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  title: { ...typography.title, color: colors.primary },
  subtitle: { ...typography.bodySm, color: colors.onSurfaceVariant },
  bannerWrap: { padding: spacing.md, paddingBottom: 0 },
  emptyWrap: { flex: 1, justifyContent: 'center' },
  list: { padding: spacing.md },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLowest,
    borderTopWidth: 1,
    borderTopColor: colors.outlineVariant,
    padding: spacing.sm,
  },
  input: { flex: 1, ...typography.body, color: colors.onSurface, maxHeight: 100, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  sendButton: { width: 40, height: 40, borderRadius: radius.full, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  sendButtonDisabled: { opacity: 0.5 },
  thinkingWrapper: { alignItems: 'flex-start', marginTop: spacing.sm },
  thinkingBubble: {
    flexDirection: 'row',
    gap: 5,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.lg,
    borderTopLeftRadius: 2,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  thinkingDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.onSurfaceVariant },
});
