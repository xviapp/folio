import Feather from '@expo/vector-icons/Feather';
import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ThemeTokens } from '@/constants/design-tokens';
import type { FeatherIconName } from '@/constants/schema-meta';
import { useTheme, useThemedStyles } from '@/context/theme-context';

export interface FloatingAssistantButtonProps {
  id?: string;
  voiceButtonId?: string;
  label?: string;
  accessibilityLabel: string;
  voiceAccessibilityLabel?: string;
  onPress: () => void;
  /** 原生端提供时，在胶囊右侧展示一键语音输入分区 */
  onVoicePress?: () => void;
  onLongPress?: () => void;
  icon?: FeatherIconName;
  iconSize?: number;
  showBadgeDot?: boolean;
  backgroundColor?: string;
  bottomOffset?: number;
}

export function FloatingAssistantButton({
  id,
  voiceButtonId,
  label = '记一笔',
  accessibilityLabel,
  voiceAccessibilityLabel = '语音输入',
  onPress,
  onVoicePress,
  onLongPress,
  icon = 'edit-3',
  iconSize = 15,
  showBadgeDot = false,
  backgroundColor,
  bottomOffset = 18,
}: FloatingAssistantButtonProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const resolvedBg = backgroundColor ?? colors.fabBg;
  const showVoiceSplit = Boolean(onVoicePress) && Platform.OS !== 'web';

  return (
    <View pointerEvents="box-none" style={[styles.dockOuter, { bottom: bottomOffset }]}>
      <View pointerEvents="box-none" style={styles.dockInner}>
        <View style={[styles.pillShadow, { backgroundColor: resolvedBg }]}>
          <View style={[styles.pill, { backgroundColor: resolvedBg }]}>
            <Pressable
              id={id}
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
              onPress={onPress}
              onLongPress={onLongPress}
              style={({ pressed }) => [
                styles.primaryAction,
                !showVoiceSplit && styles.primaryActionSolo,
                pressed && styles.actionPressed,
              ]}
            >
              <View style={styles.iconWrap}>
                <Feather name={icon} size={iconSize} color={colors.fabInk} />
                {showBadgeDot ? <View style={styles.badgeDot} /> : null}
              </View>
              <Text style={styles.primaryText}>{label}</Text>
            </Pressable>

            {showVoiceSplit ? (
              <>
                <View style={styles.divider} />
                <Pressable
                  id={voiceButtonId}
                  accessibilityRole="button"
                  accessibilityLabel={voiceAccessibilityLabel}
                  onPress={onVoicePress}
                  style={({ pressed }) => [
                    styles.voiceAction,
                    pressed && styles.actionPressed,
                  ]}
                >
                  <Feather name="mic" size={16} color="rgba(255, 255, 255, 0.9)" />
                </Pressable>
              </>
            ) : null}
          </View>
        </View>
      </View>
    </View>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    dockOuter: {
      position: 'absolute',
      left: 0,
      right: 0,
      alignItems: 'center',
    },
    dockInner: {
      width: '100%',
      maxWidth: 880,
      paddingHorizontal: 18,
      alignItems: 'flex-end',
    },
    pillShadow: {
      borderRadius: 23,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.2,
      shadowRadius: 16,
      elevation: 6,
    },
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 46,
      borderRadius: 23,
      borderWidth: 1,
      borderColor: colors.fabBorder,
      overflow: 'hidden',
    },
    primaryAction: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      height: '100%',
      paddingLeft: 17,
      paddingRight: 14,
    },
    primaryActionSolo: {
      paddingRight: 18,
    },
    actionPressed: {
      backgroundColor: colors.fabPressed,
    },
    iconWrap: {
      position: 'relative',
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeDot: {
      position: 'absolute',
      top: -3,
      right: -4,
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: '#F59E0B',
    },
    primaryText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.fabInk,
      letterSpacing: 0.2,
    },
    divider: {
      width: 1,
      height: 18,
      backgroundColor: colors.fabDivider,
    },
    voiceAction: {
      width: 44,
      height: '100%',
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
