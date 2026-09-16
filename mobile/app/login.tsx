import { Image } from 'expo-image';
import { Link, router } from 'expo-router';
import React, { useState } from 'react';
import { ImageBackground, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Button } from '../src/components/Button';
import { TextField } from '../src/components/TextField';
import { useAuth } from '../src/context/AuthContext';
import { colors, spacing, typography } from '../src/lib/theme';

export default function LoginScreen() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleLogin() {
    setError(null);
    if (!email.trim() || !password) {
      setError('Please enter both your email and password.');
      return;
    }
    setLoading(true);
    const { error: signInError } = await signIn(email.trim(), password);
    setLoading(false);
    if (signInError) setError(signInError);
    else router.replace('/');
  }

  return (
    <View style={styles.flex}>
      {/* A single large illustration, not a seamless tile -- unlike
          pattern.png (dashboard/insight cards), 'repeat' here just stacked
          multiple copies of the whole plant+bird graphic down the screen,
          which is what was overflowing/breaking the layout. 'cover' scales
          it as one watermark filling the screen behind the form instead. */}
      <ImageBackground
        source={require('../assets/images/plant.png')}
        resizeMode="cover"
        style={[StyleSheet.absoluteFill, styles.bgPattern]}
        imageStyle={styles.bgPatternImage}
      />
      {/* Replaces the old KeyboardAvoidingView+ScrollView pair -- that only
          ever pushed the whole screen up on iOS (Android got no keyboard
          handling at all) and never scrolled to whichever field was
          actually focused. This scrolls the focused input into view above
          the keyboard on both platforms, so switching fields never requires
          dismissing the keyboard first. */}
      <KeyboardAwareScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled" bottomOffset={spacing.lg}>
        <View style={styles.brand}>
          <Image source={require('../assets/icon.png')} style={styles.logo} />
          <Text style={styles.title}>Òwò</Text>
          <Text style={styles.subtitle}>Your AI CFO for the business.</Text>
        </View>

        <View style={styles.form}>
          <TextField
            label="Email Address"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            placeholder="name@business.com"
          />
          <TextField
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder="••••••••"
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button title="Log In" onPress={handleLogin} loading={loading} />
          <Link href="/forgot-password" style={styles.forgotLink}>
            Forgot password?
          </Link>
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerText}>Don't have an account? </Text>
          <Link href="/signup" style={styles.link}>
            Sign up
          </Link>
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background, overflow: 'hidden' },
  bgPattern: { overflow: 'hidden' },
  bgPatternImage: { opacity: 0.25 },
  container: { flexGrow: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.xl },
  brand: { alignItems: 'center', gap: spacing.xs },
  logo: {
    width: 56,
    height: 56,
    borderRadius: 16,
    marginBottom: spacing.sm,
  },
  title: { ...typography.headline, color: colors.primary },
  subtitle: { ...typography.body, color: colors.onSurfaceVariant },
  form: { gap: spacing.md },
  error: { ...typography.bodySm, color: colors.error },
  forgotLink: { ...typography.bodySm, color: colors.primary, textAlign: 'center', fontWeight: '600' },
  footer: { flexDirection: 'row', justifyContent: 'center' },
  footerText: { ...typography.body, color: colors.onSurfaceVariant },
  link: { ...typography.body, color: colors.primary, fontWeight: '600' },
});
