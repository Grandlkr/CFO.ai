import { Image } from 'expo-image';
import React from 'react';
import { ImageBackground, StyleSheet, View } from 'react-native';
import { colors, radius } from '../lib/theme';

// The app's own "just opened" splash -- shown only while app/index.tsx's
// initial session/business bootstrap is in flight, never during ordinary
// in-app navigation (everything after that first load is client-side
// routing with no reload, so this never remounts once the app is up).
// Layering, back to front: plant.png (the same illustration login/signup
// use as a backdrop) at 25% opacity, pattern.png (the same tile the
// dashboard cards use) at 40% opacity on top of it, then the app icon
// centered over both, at full opacity.
export function LoadingScreen() {
  return (
    <View style={styles.container}>
      <ImageBackground
        source={require('../../assets/images/plant.png')}
        resizeMode="cover"
        style={[StyleSheet.absoluteFill, styles.plant]}
      />
      <ImageBackground
        source={require('../../assets/images/pattern.png')}
        resizeMode="repeat"
        style={[StyleSheet.absoluteFill, styles.pattern]}
      />
      <Image source={require('../../assets/icon.png')} style={styles.icon} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  plant: { opacity: 0.25 },
  pattern: { opacity: 0.4 },
  icon: { width: 120, height: 120, borderRadius: radius.lg },
});
