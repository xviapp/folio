import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';

export interface ConfirmDialogProps {
  visible: boolean;
  title: string;
  summary?: string;
  description?: string;
  descriptionTone?: 'secondary' | 'warning' | 'danger';
  cancelLabel?: string;
  confirmLabel?: string;
  confirmTone?: 'danger' | 'brand';
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  visible,
  title,
  summary,
  description,
  descriptionTone = 'secondary',
  cancelLabel = '取消',
  confirmLabel = '确认',
  confirmTone = 'danger',
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const descColor =
    descriptionTone === 'danger'
      ? colors.danger
      : descriptionTone === 'warning'
        ? colors.warning
        : colors.inkSecondary;

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={styles.backdrop}>
        <View style={styles.dialog}>
          <Text style={styles.title}>{title}</Text>
          {summary ? (
            <Text style={styles.summary} numberOfLines={2}>
              {summary}
            </Text>
          ) : null}
          {description ? (
            <Text style={[styles.description, { color: descColor }]}>{description}</Text>
          ) : null}
          <View style={styles.btns}>
            <Pressable
              onPress={onCancel}
              style={({ pressed }) => [styles.cancelBtn, pressed && { opacity: 0.78 }]}
            >
              <Text style={styles.cancelText}>{cancelLabel}</Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              style={({ pressed }) => [
                styles.okBtn,
                confirmTone === 'brand' && { backgroundColor: colors.brand },
                pressed && { opacity: 0.85 },
              ]}
            >
              <Text style={styles.okText}>{confirmLabel}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.backdrop,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
    },
    dialog: {
      width: '100%',
      maxWidth: 360,
      backgroundColor: colors.bgSurface,
      borderRadius: 20,
      padding: 20,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 10,
    },
    title: {
      fontSize: 17,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    summary: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    description: {
      fontSize: 13,
      lineHeight: 19,
    },
    btns: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 6,
    },
    cancelBtn: {
      flex: 1,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: colors.bgSubtle,
      alignItems: 'center',
    },
    cancelText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    okBtn: {
      flex: 1,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: colors.danger,
      alignItems: 'center',
    },
    okText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkInverse,
    },
  });
