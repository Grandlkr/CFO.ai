import React from 'react';
import { StyleSheet, View } from 'react-native';

interface Props {
  data: number[]; // chronological, real values (e.g. last 7 days' totals) -- never fabricated
  color: string;
  height?: number;
}

// A minimal bar-style trend indicator -- no charting library is installed
// (react-native-svg isn't a dependency here), so this is plain Views rather
// than a real line chart. Bar height is proportional to the real value, and
// opacity ramps left-to-right so the most recent day reads as "the point",
// same visual job a sparkline does without needing SVG.
export function Sparkline({ data, color, height = 32 }: Props) {
  if (data.length === 0) return null;
  const max = Math.max(...data, 0.0001);
  return (
    <View style={[styles.row, { height }]}>
      {data.map((v, i) => {
        const barHeight = Math.max(3, (Math.max(v, 0) / max) * height);
        const opacity = 0.35 + 0.55 * (data.length <= 1 ? 1 : i / (data.length - 1));
        return <View key={i} style={[styles.bar, { height: barHeight, backgroundColor: color, opacity }]} />;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  bar: { flex: 1, borderRadius: 2, minWidth: 3 },
});
