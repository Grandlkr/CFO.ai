import { MaterialIcons } from '../src/components/icons/MaterialIcons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Button } from '../src/components/Button';
import { TextField } from '../src/components/TextField';
import { useAuth } from '../src/context/AuthContext';
import { goBackOrReplace } from '../src/lib/navigation';
import { colors, spacing, typography } from '../src/lib/theme';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ForgotPasswordScreen() {
  const { resetPassword } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSend() {
    setError(null);
    if (!email.trim() || !EMAIL_REGEX.test(email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    setLoading(true);
    const { error: resetError } = await resetPassword(email.trim());
    setLoading(false);
    if (resetError) {
      setError(resetError);
      return;
    }
    setSent(true);
  }

  return (
    <KeyboardAwareScrollView style={styles.flex} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled" bottomOffset={spacing.lg}>
        <Pressable style={styles.back} onPress={() => goBackOrReplace('/login')}>
          <MaterialIcons name="arrow-back" size={22} color={colors.primary} />
        </Pressable>

        <View style={styles.brand}>
          <Image source={require('../assets/icon.png')} style={styles.logo} />
          <Text style={styles.title}>Reset your password</Text>
          {!sent && <Text style={styles.subtitle}>Enter the email on your account — we'll send a link to reset your password.</Text>}
        </View>

        {sent ? (
          <View style={styles.sentBox}>
            <MaterialIcons name="mark-email-read" size={32} color={colors.onTertiaryContainer} />
            <Text style={styles.sentText}>
              If an account exists for that email, we've sent a password reset link. Open it on this phone or any browser, set a new
              password, then come back here to log in.
            </Text>
            <Button title="Back to login" onPress={() => router.replace('/login')} />
          </View>
        ) : (
          <View style={styles.form}>
            <TextField
              label="Email Address"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="name@business.com"
            />
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <Button title="Send reset link" onPress={handleSend} loading={loading} />
          </View>
        )}
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  container: { flexGrow: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.xl },
  back: { position: 'absolute', top: spacing.lg, left: spacing.lg, padding: spacing.xs },
  brand: { alignItems: 'center', gap: spacing.xs },
  logo: {
    width: 56,
    height: 56,
    borderRadius: 16,
    marginBottom: spacing.sm,
  },
  title: { ...typography.headline, color: colors.primary, textAlign: 'center' },
  subtitle: { ...typography.body, color: colors.onSurfaceVariant, textAlign: 'center' },
  form: { gap: spacing.md },
  error: { ...typography.bodySm, color: colors.error },
  sentBox: { alignItems: 'center', gap: spacing.md, backgroundColor: colors.surfaceContainerLow, borderRadius: 16, padding: spacing.lg },
  sentText: { ...typography.body, color: colors.onSurfaceVariant, textAlign: 'center' },
});
