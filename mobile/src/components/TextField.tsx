import { MaterialIcons } from './icons/MaterialIcons';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';
import { cleanNumberString, formatGroupedNumber } from '../lib/format';
import { colors, radius, spacing, typography } from '../lib/theme';

interface Props extends TextInputProps {
  label: string;
  prefix?: string;
  error?: string;
}

export function TextField({ label, prefix, error, style, secureTextEntry, keyboardType, value, onChangeText, ...props }: Props) {
  // Any caller passing secureTextEntry (login/signup's password fields) gets
  // a functional show/hide toggle for free -- masked by default, same as
  // before, but no longer permanently masked with no way to check what you
  // typed.
  const isPasswordField = secureTextEntry !== undefined;
  const [visible, setVisible] = useState(false);

  // Every quantity/price/amount field in the app already passes
  // keyboardType="numeric" or "decimal-pad" -- piggyback on that instead of
  // a separate prop, so every existing call site (TransactionEntryForm,
  // inventory/new.tsx, onboarding.tsx, AddBusinessModal.tsx, ...) gets
  // "1,234,567"-style grouping with zero changes on their end. The value
  // this reports back via onChangeText stays the plain digit string
  // (cleanNumberString) -- exactly what those screens' own Number(...)
  // conversions already expect -- only the on-screen display is grouped.
  const isNumeric = keyboardType === 'numeric' || keyboardType === 'decimal-pad';
  const displayValue = isNumeric && typeof value === 'string' ? formatGroupedNumber(value) : value;
  function handleChangeText(text: string) {
    onChangeText?.(isNumeric ? cleanNumberString(text) : text);
  }

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputRow}>
        {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
        <TextInput
          style={[styles.input, prefix ? styles.inputWithPrefix : null, isNumeric && styles.tabularNums, style]}
          placeholderTextColor={colors.onSurfaceVariant}
          secureTextEntry={isPasswordField ? !visible : undefined}
          keyboardType={keyboardType}
          value={displayValue}
          onChangeText={handleChangeText}
          {...props}
        />
        {isPasswordField ? (
          <Pressable
            onPress={() => setVisible((v) => !v)}
            hitSlop={8}
            style={styles.eyeButton}
            accessibilityRole="button"
            accessibilityLabel={visible ? 'Hide password' : 'Show password'}
          >
            <MaterialIcons name={visible ? 'visibility-off' : 'visibility'} size={20} color={colors.onSurfaceVariant} />
          </Pressable>
        ) : null}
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
  // Fixed-width digits (the same industry-standard technique wa uses via
  // the `[font-variant-numeric:tabular-nums]` Tailwind arbitrary class) --
  // keeps the figure from visually jittering as commas/digits are added
  // while typing, and lines up cleanly when several amount fields sit in a
  // row (see e.g. TransactionEntryForm's Qty/Cost/Sell trio).
  tabularNums: { fontVariant: ['tabular-nums'] },
  eyeButton: { paddingHorizontal: spacing.sm, alignSelf: 'stretch', justifyContent: 'center' },
  error: { ...typography.bodySm, color: colors.error },
});
