import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { renderMarkdown } from '../lib/markdown';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { ChatMessage } from '../types';

export function MessageBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === 'user';
  return (
    <View style={[styles.wrapper, isUser ? styles.alignEnd : styles.alignStart]}>
      <View style={[styles.bubble, isUser ? styles.userBubble : styles.aiBubble]}>
        {isUser ? (
          <Text style={[styles.text, styles.userText]}>{message.text}</Text>
        ) : (
          // AI replies render as markdown-lite (bold, lists, headings) since
          // Gemini/DeepSeek naturally write in that style -- dumping the raw
          // text showed literal asterisks otherwise. The user's own typed
          // text stays plain, no parsing needed.
          renderMarkdown(message.text, { text: styles.text, bold: styles.bold, code: styles.code })
        )}
        <Text style={[styles.time, isUser && styles.userTime]}>
          {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { marginBottom: spacing.md },
  alignEnd: { alignItems: 'flex-end' },
  alignStart: { alignItems: 'flex-start' },
  bubble: { maxWidth: '85%', padding: spacing.md, borderRadius: radius.lg },
  aiBubble: { backgroundColor: colors.surfaceContainerLowest, borderWidth: 1, borderColor: colors.outlineVariant, borderTopLeftRadius: 2 },
  userBubble: { backgroundColor: colors.primary, borderTopRightRadius: 2 },
  text: { ...typography.body, color: colors.primary },
  userText: { color: colors.onPrimary },
  bold: { fontWeight: '700' },
  code: { ...typography.mono, backgroundColor: colors.surfaceContainerHighest, borderRadius: 4 },
  time: { ...typography.label, color: colors.outline, marginTop: spacing.xs },
  userTime: { color: colors.onPrimaryContainer },
});
