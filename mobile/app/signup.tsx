import { Image } from 'expo-image';
import { Link, router } from 'expo-router';
import React, { useState } from 'react';
import { ImageBackground, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Button } from '../src/components/Button';
import { TextField } from '../src/components/TextField';
import { useAuth } from '../src/context/AuthContext';
import { colors, spacing, typography } from '../src/lib/theme';

export default function SignupScreen() {
  const { signUp } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSignup() {
    setError(null);
    setInfo(null);
    if (!fullName.trim() || !email.trim() || !password || !passwordConfirm) {
      setError('Please fill in your name, email, and password.');
      return;
    }
    if (password.length < 6) {
      setError('Your password must be at least 6 characters long.');
      return;
    }
    if (password !== passwordConfirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    const result = await signUp(email.trim(), password, fullName.trim());
    setLoading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    if (result.needsEmailConfirmation) {
      setInfo('Account created! Please check your email to confirm your address before logging in.');
      return;
    }
    router.replace('/');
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
      <KeyboardAwareScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled" bottomOffset={spacing.lg}>
        <View style={styles.brand}>
          <Image source={require('../assets/icon.png')} style={styles.logo} />
          <Text style={styles.title}>Create your account</Text>
          <Text style={styles.subtitle}>Set up Òwò for your business.</Text>
        </View>

        <View style={styles.form}>
          <TextField label="Full Name" value={fullName} onChangeText={setFullName} placeholder="Ada Okoye" />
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
            placeholder="At least 6 characters"
          />
          <TextField
            label="Confirm Password"
            value={passwordConfirm}
            onChangeText={setPasswordConfirm}
            secureTextEntry
            placeholder="Re-enter your password"
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {info ? <Text style={styles.info}>{info}</Text> : null}
          <Button title="Create Account" onPress={handleSignup} loading={loading} />
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerText}>Already have an account? </Text>
          <Link href="/login" style={styles.link}>
            Log in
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
  title: { ...typography.headline, color: colors.primary, textAlign: 'center' },
  subtitle: { ...typography.body, color: colors.onSurfaceVariant },
  form: { gap: spacing.md },
  error: { ...typography.bodySm, color: colors.error },
  info: { ...typography.bodySm, color: colors.onTertiaryContainer },
  footer: { flexDirection: 'row', justifyContent: 'center' },
  footerText: { ...typography.body, color: colors.onSurfaceVariant },
  link: { ...typography.body, color: colors.primary, fontWeight: '600' },
});
