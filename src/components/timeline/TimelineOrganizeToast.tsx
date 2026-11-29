import Feather from '@expo/vector-icons/Feather';
import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ThemeTokens } from '@/constants/design-tokens';
import type { OrganizeNotice } from '@/context/omni-context';
import { useTheme, useThemedStyles } from '@/context/theme-context';

const AUTO_DISMISS_MS = 5000;

export interface TimelineOrganizeToastProps {
  notice: OrganizeNotice | null;
  onUndo?: (snapshotId: string) => void;
  onJumpToDate?: (dateStr: string) => void;
  onDismiss: () => void;
}

export function TimelineOrganizeToast({
  notice,
  onUndo,
  onJumpToDate,
  onDismiss,
}: TimelineOrganizeToastProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  const noticeId = notice?.id ?? null;
  const noticeTone = notice?.tone ?? null;

  useEffect(() => {
    if (!noticeId || noticeTone === 'error') return;
    const timer = setTimeout(() => {
      onDismissRef.current();
    }, AUTO_DISMISS_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [noticeId, noticeTone]);

  if (!notice) return null;

  const isSuccess = notice.tone === 'success';
  const isError = notice.tone === 'error';

  const bgColor = isSuccess
    ? colors.successSoft
    : isError
      ? colors.dangerSoft
      : colors.infoSoft;
  const borderColor = isSuccess
    ? colors.successBorder
    : isError
      ? colors.dangerBorder
      : colors.infoBorder;
  const accentColor = isSuccess
    ? colors.success
    : isError
      ? colors.danger
      : colors.info;
  const iconName: React.ComponentProps<typeof Feather>['name'] = isSuccess
    ? 'check-circle'
    : isError
      ? 'alert-circle'
      : 'info';

  return (
    <View style={styles.outer}>
      <View style={[styles.toast, { backgroundColor: bgColor, borderColor }]}>
        <Feather name={iconName} size={15} color={accentColor} style={styles.icon} />
        <Text style={[styles.message, { color: accentColor }]} numberOfLines={2}>
          {notice.text}
        </Text>

        {notice.movedToDate && onJumpToDate ? (
          <Pressable
            onPress={() => {
              if (notice.movedToDate) {
                onJumpToDate(notice.movedToDate);
                onDismiss();
              }
            }}
            hitSlop={6}
            style={({ pressed }) => [
              styles.undoBtn,
              { borderColor: accentColor },
              pressed && { opacity: 0.72 },
            ]}
          >
            <Text style={[styles.undoBtnText, { color: accentColor }]}>去查看</Text>
          </Pressable>
        ) : null}

        {notice.snapshotId && onUndo ? (
          <Pressable
            onPress={() => {
              if (notice.snapshotId) {
                onUndo(notice.snapshotId);
              }
            }}
            hitSlop={6}
            style={({ pressed }) => [
              styles.undoBtn,
              { borderColor: accentColor },
              pressed && { opacity: 0.72 },
            ]}
          >
            <Text style={[styles.undoBtnText, { color: accentColor }]}>撤销</Text>
          </Pressable>
        ) : null}

        <Pressable
          onPress={onDismiss}
          hitSlop={8}
          accessibilityLabel="关闭提示"
          style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.65 }]}
        >
          <Feather name="x" size={15} color={accentColor} />
        </Pressable>
      </View>
    </View>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    outer: {
      width: '100%',
      maxWidth: 880,
      alignSelf: 'center',
      paddingHorizontal: 14,
      paddingBottom: 8,
    },
    toast: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 14,
      borderWidth: 1,
      shadowColor: '#181A19',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.06,
      shadowRadius: 8,
      elevation: 2,
    },
    icon: {
      flexShrink: 0,
    },
    message: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      lineHeight: 17,
    },
    undoBtn: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: colors.pillOverlayBg,
      borderWidth: 1,
      flexShrink: 0,
    },
    undoBtnText: {
      fontSize: 12,
      fontWeight: '700',
    },
    closeBtn: {
      width: 22,
      height: 22,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
  });
