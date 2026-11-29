import { Stack } from 'expo-router';
import Head from 'expo-router/head';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { OmniCaptureModal } from '@/components/ai/OmniCaptureModal';
import type { ThemeTokens } from '@/constants/design-tokens';
import { OmniProvider, useRepository } from '@/context/omni-context';
import { ReminderProvider } from '@/context/reminder-context';
import { ThemeProvider, useTheme, useThemedStyles } from '@/context/theme-context';

SplashScreen.preventAutoHideAsync().catch(() => {});

function AppShell() {
  const { ready, error } = useRepository();
  const { colors, isDark, themeReady } = useTheme();
  const styles = useThemedStyles(createStyles);

  useEffect(() => {
    if ((ready || error) && themeReady) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [ready, error, themeReady]);

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      {error ? (
        <View style={styles.center}>
          <Text style={styles.errTitle}>数据加载失败</Text>
          <Text style={styles.errDesc}>{error}</Text>
        </View>
      ) : !ready ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.brand} />
          <Text style={styles.loadingText}>正在打开拾录...</Text>
        </View>
      ) : (
        <>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.bgCanvas },
              animation: 'ios_from_right',
              animationMatchesGesture: true,
              gestureEnabled: true,
              fullScreenGestureEnabled: true,
            }}
          >
            <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
            <Stack.Screen name="library/[slug]" />
            <Stack.Screen name="entry/[id]" />
            <Stack.Screen name="settings/categories" />
          </Stack>
          <OmniCaptureModal />
        </>
      )}
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <Head>
        <title>拾录 · Folio</title>
        <meta
          name="description"
          content="离线可用的个人日常记录应用，支持随手写/说/拍自动分辨归类、阅读与消费等专题回看及统计洞察"
        />
      </Head>
      <ThemeProvider>
        <OmniProvider>
          <ReminderProvider>
            <AppShell />
          </ReminderProvider>
        </OmniProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    center: {
      flex: 1,
      backgroundColor: colors.bgCanvas,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      gap: 10,
    },
    loadingText: {
      fontSize: 14,
      color: colors.inkSecondary,
    },
    errTitle: {
      fontSize: 17,
      fontWeight: '700',
      color: colors.danger,
    },
    errDesc: {
      fontSize: 13,
      color: colors.inkSecondary,
      textAlign: 'center',
    },
  });
