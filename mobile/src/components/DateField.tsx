import { MaterialIcons } from './icons/MaterialIcons';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '../lib/theme';

interface Props {
  label: string;
  value: string; // ISO 'YYYY-MM-DD', or '' for unset
  onChange: (isoDate: string) => void;
  placeholder?: string;
  minimumDate?: Date;
  maximumDate?: Date;
}

function toIso(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function fromIso(v: string): Date {
  if (!v) return new Date();
  const [y, m, d] = v.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function formatDisplay(iso: string): string {
  return fromIso(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// A real date picker, not free text -- prevents the "manually typed, maybe
// bogus" date problem entirely rather than validating after the fact.
// Native: opens the platform's own date picker. Web: react-native-web
// renders to a real DOM, so a plain <input type="date"> gets the browser's
// native picker + built-in format validation, which RN's TextInput can't
// (it's just free text on web).
export function DateField({ label, value, onChange, placeholder, minimumDate, maximumDate }: Props) {
  const [showPicker, setShowPicker] = useState(false);

  if (Platform.OS === 'web') {
    return (
      <View style={styles.wrap}>
        <Text style={styles.label}>{label}</Text>
        {/* eslint-disable-next-line react/no-unknown-property -- plain DOM element, web-only branch */}
        <input
          type="date"
          value={value}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
          min={minimumDate ? toIso(minimumDate) : undefined}
          max={maximumDate ? toIso(maximumDate) : undefined}
          style={webInputStyle}
        />
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <Pressable style={styles.field} onPress={() => setShowPicker(true)}>
        <Text style={value ? styles.valueText : styles.placeholderText}>
          {value ? formatDisplay(value) : (placeholder ?? 'Select date')}
        </Text>
        <MaterialIcons name="calendar-today" size={18} color={colors.onSurfaceVariant} />
      </Pressable>
      {showPicker ? (
        <DateTimePicker
          value={fromIso(value)}
          mode="date"
          display={Platform.OS === 'ios' ? 'inline' : 'default'}
          minimumDate={minimumDate}
          maximumDate={maximumDate}
          onChange={(event: DateTimePickerEvent, selected?: Date) => {
            // Android's picker is its own modal and closes itself; iOS's
            // inline picker stays mounted until the user taps away.
            setShowPicker(Platform.OS === 'ios');
            if (event.type === 'set' && selected) onChange(toIso(selected));
          }}
        />
      ) : null}
    </View>
  );
}

const webInputStyle: React.CSSProperties = {
  fontFamily: 'inherit',
  fontSize: 15,
  padding: 12,
  borderRadius: radius.md,
  border: `1px solid ${colors.outlineVariant}`,
  backgroundColor: colors.surfaceContainerLowest,
  color: colors.primary,
  width: '100%',
  boxSizing: 'border-box',
};

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  label: { ...typography.label, color: colors.onSurfaceVariant },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  valueText: { ...typography.body, color: colors.primary },
  placeholderText: { ...typography.body, color: colors.onSurfaceVariant },
});
