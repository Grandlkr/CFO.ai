import { MaterialIcons } from './icons/MaterialIcons';
import { router } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { ChatReportReady } from '../types';

// The agent generated a P&L report (saved server-side to report_history) --
// a nav prompt into the Reports tab, mirroring wa's renderReportCard.
export function ReportCard({ report }: { report: ChatReportReady }) {
  return (
    <View style={styles.wrapper}>
      <Pressable style={styles.card} onPress={() => router.push('/reports')}>
        <View style={styles.icon}>
          <MaterialIcons name="assessment" size={20} color={colors.secondary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.text}>{report.periodLabel} report is ready</Text>
          <Text style={styles.link}>View in Reports →</Text>
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { alignItems: 'flex-start', marginBottom: spacing.md },
  card: {
    maxWidth: '90%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.lg,
    borderTopLeftRadius: 2,
    padding: spacing.md,
  },
  icon: { width: 40, height: 40, borderRadius: radius.full, backgroundColor: colors.secondaryContainer, alignItems: 'center', justifyContent: 'center' },
  text: { ...typography.body, color: colors.primary },
  link: { ...typography.label, color: colors.primary, textDecorationLine: 'underline', marginTop: 2 },
});
