import React from 'react';
import { StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';
import { colors, radius, spacing, typography } from '../lib/theme';

interface Props extends TextInputProps {
  label: string;
  prefix?: string;
  error?: string;
}

export function TextField({ label, prefix, error, style, ...props }: Props) {
  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputRow}>
        {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
        <TextInput
          style={[styles.input, prefix ? styles.inputWithPrefix : null, style]}
          placeholderTextColor={colors.onSurfaceVariant}
          {...props}
        />
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // minWidth: 0 on every level of this flex chain -- a flex item's default
  // min-width is "auto" (its content's intrinsic width), which lets a long
  // unbroken value (many digits, a long pasted email/description) push the
  // TextInput past inputRow's rounded border on web instead of wrapping or
  // scrolling within it. This is the actual fix for fields spilling out of
  // their container; explicit width is a red herring since these are all
  // flex-sized off the parent row already.
  container: { gap: spacing.xs, minWidth: 0 },
  label: { ...typography.label, color: colors.onSurfaceVariant, textTransform: 'uppercase' },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerLowest,
    minWidth: 0,
  },
  prefix: { ...typography.headlineSm, color: colors.primary, paddingLeft: spacing.md },
  input: {
    flex: 1,
    minWidth: 0,
    ...typography.body,
    color: colors.onSurface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 4,
  },
  inputWithPrefix: { paddingLeft: spacing.xs },
  error: { ...typography.bodySm, color: colors.error },
});
