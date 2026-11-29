import Feather from '@expo/vector-icons/Feather';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { LibraryRecord } from '@/db/models';
import { RemindersConfigPanel } from './RemindersConfigPanel';

export interface LibraryRemindersModalProps {
  visible: boolean;
  fixedLibrary?: LibraryRecord | null;
  childLibraries?: readonly LibraryRecord[];
  defaultCreateOpen?: boolean;
  initialEditRuleId?: string | null;
  onClose: () => void;
}

export function LibraryRemindersModal({
  visible,
  fixedLibrary,
  childLibraries,
  defaultCreateOpen = false,
  initialEditRuleId = null,
  onClose,
}: LibraryRemindersModalProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const title = fixedLibrary
    ? `${fixedLibrary.icon} 提醒与激励 · ${fixedLibrary.name}`
    : '定期提醒与日程激励';
  const sessionKey = `${fixedLibrary?.slug ?? 'global'}::${defaultCreateOpen ? 'create' : ''}::${initialEditRuleId ?? ''}`;

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      maxHeight="90%"
      maxWidth={680}
      header={
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Feather name="bell" size={17} color={colors.brand} />
            <Text style={styles.headerTitle} numberOfLines={1}>
              {title}
            </Text>
          </View>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            accessibilityLabel="关闭提醒面板"
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
          >
            <Feather name="x" size={20} color={colors.inkSecondary} />
          </Pressable>
        </View>
      }
    >
      {visible ? (
        <RemindersConfigPanel
          key={sessionKey}
          fixedLibrary={fixedLibrary}
          childLibraries={childLibraries}
          defaultCreateOpen={defaultCreateOpen}
          initialEditRuleId={initialEditRuleId}
        />
      ) : null}
    </BottomSheetModal>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 13,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderHairline,
      gap: 10,
    },
    titleRow: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minWidth: 0,
    },
    headerTitle: {
      flex: 1,
      fontSize: 16,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.bgSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
