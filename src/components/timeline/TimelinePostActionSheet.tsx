import Feather from '@expo/vector-icons/Feather';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { TimelinePostRecord } from '@/db/models';
import { getTimelinePostPreview } from './timeline-utils';

export interface TimelinePostActionSheetProps {
  post: TimelinePostRecord | null;
  isOrganizing: boolean;
  hasApiKey: boolean;
  onClose: () => void;
  onEdit: (post: TimelinePostRecord) => void;
  onReorganize: (postId: string) => void;
  onDelete: (post: TimelinePostRecord) => void;
}

export function TimelinePostActionSheet({
  post,
  isOrganizing,
  hasApiKey,
  onClose,
  onEdit,
  onReorganize,
  onDelete,
}: TimelinePostActionSheetProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const [cachedPost, setCachedPost] = useState<TimelinePostRecord | null>(post);

  if (post && post !== cachedPost) {
    setCachedPost(post);
  }

  const activePost = post ?? cachedPost;
  const preview = activePost ? getTimelinePostPreview(activePost, 30) : '';
  const canReorganize = Boolean(
    activePost && hasApiKey && activePost.source !== 'topic_sync'
  );

  return (
    <BottomSheetModal
      visible={Boolean(post)}
      onClose={onClose}
      maxHeight="60%"
      maxWidth={560}
      header={
        <View style={styles.header}>
          <View style={styles.headerTextWrap}>
            <Text style={styles.headerTitle}>动态操作</Text>
            {preview ? (
              <Text style={styles.headerPreview} numberOfLines={1}>
                {preview}
              </Text>
            ) : null}
          </View>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
          >
            <Feather name="x" size={19} color={colors.inkSecondary} />
          </Pressable>
        </View>
      }
    >
      {activePost ? (
        <View style={[styles.body, { paddingBottom: Math.max(insets.bottom, 14) + 6 }]}>
          <Pressable
            onPress={() => {
              onClose();
              onEdit(activePost);
            }}
            style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
          >
            <View style={[styles.iconCircle, { backgroundColor: colors.brandSoft }]}>
              <Feather name="edit-2" size={15} color={colors.brand} />
            </View>
            <Text style={styles.actionTitle}>编辑动态</Text>
            <Feather name="chevron-right" size={16} color={colors.inkMuted} />
          </Pressable>

          {canReorganize ? (
            <Pressable
              disabled={isOrganizing}
              onPress={() => {
                onClose();
                onReorganize(activePost.id);
              }}
              style={({ pressed }) => [
                styles.actionRow,
                isOrganizing && { opacity: 0.5 },
                pressed && !isOrganizing && styles.actionRowPressed,
              ]}
            >
              <View style={[styles.iconCircle, { backgroundColor: colors.infoSoft }]}>
                <Feather name="refresh-cw" size={15} color={colors.info} />
              </View>
              <Text style={styles.actionTitle}>
                {isOrganizing ? '正在智能整理…' : '重新智能整理'}
              </Text>
              <Feather name="chevron-right" size={16} color={colors.inkMuted} />
            </Pressable>
          ) : null}

          <View style={styles.divider} />

          <Pressable
            onPress={() => {
              onClose();
              onDelete(activePost);
            }}
            style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
          >
            <View style={[styles.iconCircle, { backgroundColor: colors.dangerSoft }]}>
              <Feather name="trash-2" size={15} color={colors.danger} />
            </View>
            <Text style={[styles.actionTitle, { color: colors.danger }]}>删除动态</Text>
            <Feather name="chevron-right" size={16} color={colors.danger} />
          </Pressable>
        </View>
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
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderHairline,
      gap: 12,
    },
    headerTextWrap: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    headerTitle: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    headerPreview: {
      fontSize: 12,
      color: colors.inkMuted,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.bgSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    body: {
      paddingHorizontal: 14,
      paddingTop: 6,
      gap: 2,
    },
    actionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 10,
      paddingVertical: 11,
      borderRadius: 12,
    },
    actionRowPressed: {
      backgroundColor: colors.bgCanvas,
    },
    iconCircle: {
      width: 32,
      height: 32,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    actionTitle: {
      flex: 1,
      fontSize: 15,
      fontWeight: '600',
      color: colors.inkPrimary,
    },
    divider: {
      height: 1,
      backgroundColor: colors.borderHairline,
      marginVertical: 4,
      marginHorizontal: 10,
    },
  });
