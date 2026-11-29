import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useThemedStyles } from '@/context/theme-context';

export interface TabPageHeaderProps {
  title: string;
  subtitle: string;
  right?: React.ReactNode;
  onTitlePress?: () => void;
  titleAccessory?: React.ReactNode;
  titleAccessibilityLabel?: string;
}

export function TabPageHeader({
  title,
  subtitle,
  right,
  onTitlePress,
  titleAccessory,
  titleAccessibilityLabel,
}: TabPageHeaderProps) {
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(createStyles);

  const titleContent = (
    <>
      <View style={styles.titleRow}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {titleAccessory}
      </View>
      <Text style={styles.subtitle} numberOfLines={1}>
        {subtitle}
      </Text>
    </>
  );

  return (
    <View style={[styles.outer, { paddingTop: insets.top }]}>
      <View style={styles.inner}>
        {onTitlePress ? (
          <Pressable
            onPress={onTitlePress}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={titleAccessibilityLabel ?? title}
            style={({ pressed }) => [
              styles.titleBlock,
              pressed && styles.titleBlockPressed,
            ]}
          >
            {titleContent}
          </Pressable>
        ) : (
          <View style={styles.titleBlock}>{titleContent}</View>
        )}
        {right ? <View style={styles.actions}>{right}</View> : null}
      </View>
    </View>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    outer: {
      width: '100%',
      backgroundColor: colors.bgCanvas,
    },
    inner: {
      width: '100%',
      maxWidth: 880,
      alignSelf: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 18,
      paddingTop: 14,
      paddingBottom: 12,
      height: 78,
      gap: 12,
    },
    titleBlock: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    titleBlockPressed: {
      opacity: 0.68,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    title: {
      fontSize: 26,
      lineHeight: 32,
      fontWeight: '800',
      color: colors.inkPrimary,
      letterSpacing: -0.5,
      includeFontPadding: false,
      flexShrink: 1,
    },
    subtitle: {
      fontSize: 13,
      lineHeight: 18,
      color: colors.inkMuted,
      includeFontPadding: false,
    },
    actions: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 0,
      gap: 8,
    },
  });
