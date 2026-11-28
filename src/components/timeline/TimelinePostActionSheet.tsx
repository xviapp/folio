import Feather from '@expo/vector-icons/Feather';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import { Palette } from '@/constants/design-tokens';
import type { TimelinePostRecord } from '@/db/models';
import { getTimelinePostPreview, hasDistinctRawInput } from './timeline-utils';

export interface TimelinePostActionSheetProps {
  post: TimelinePostRecord | null;
  isOrganizing: boolean;
  hasApiKey: boolean;
  rawInputExpanded: boolean;
  onClose: () => void;
  onEdit: (post: TimelinePostRecord) => void;
  onToggleRawInput: (postId: string) => void;
  onReorganize: (postId: string) => void;
  onDelete: (post: TimelinePostRecord) => void;
}

export function TimelinePostActionSheet({
  post,
  isOrganizing,
  hasApiKey,
  rawInputExpanded,
  onClose,
  onEdit,
  onToggleRawInput,
  onReorganize,
  onDelete,
}: TimelinePostActionSheetProps) {
  const insets = useSafeAreaInsets();
  const [cachedPost, setCachedPost] = useState<TimelinePostRecord | null>(post);

  if (post && post !== cachedPost) {
    setCachedPost(post);
  }

  const activePost = post ?? cachedPost;
  const distinctRaw = activePost ? hasDistinctRawInput(activePost) : false;
  const preview = activePost ? getTimelinePostPreview(activePost, 30) : '';

  return (
    <BottomSheetModal
      visible={Boolean(post)}
      onClose={onClose}
      maxHeight="70%"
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
            <Feather name="x" size={19} color={Palette.inkSecondary} />
          </Pressable>
        </View>
      }
    >
      {activePost ? (
        <View style={[styles.body, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <Pressable
            onPress={() => {
              onClose();
              onEdit(activePost);
            }}
            style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
          >
            <View style={[styles.iconCircle, { backgroundColor: Palette.brandSoft }]}>
              <Feather name="edit-2" size={16} color={Palette.brand} />
            </View>
            <View style={styles.actionTexts}>
              <Text style={styles.actionTitle}>编辑文字与日期</Text>
              <Text style={styles.actionSub}>修改正文、调整日期或管理关联的专题条目</Text>
            </View>
            <Feather name="chevron-right" size={16} color={Palette.inkMuted} />
          </Pressable>

          {distinctRaw ? (
            <Pressable
              onPress={() => {
                onToggleRawInput(activePost.id);
                onClose();
              }}
              style={({ pressed }) => [styles.actionRow, pressed && styles.actionRowPressed]}
            >
              <View style={[styles.iconCircle, { backgroundColor: Palette.bgSubtle }]}>
                <Feather name="file-text" size={16} color={Palette.inkSecondary} />
              </View>
              <View style={styles.actionTexts}>
                <Text style={styles.actionTitle}>
                  {rawInputExpanded ? '收起原始输入' : '查看原始输入'}
                </Text>
                <Text style={styles.actionSub}>在卡片中对比整理前的原始口述或记录文字</Text>
              </View>
              <Feather name="chevron-right" size={16} color={Palette.inkMuted} />
            </Pressable>
          ) : null}

          {hasApiKey ? (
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
              <View style={[styles.iconCircle, { backgroundColor: Palette.infoSoft }]}>
                <Feather name="refresh-cw" size={16} color={Palette.info} />
              </View>
              <View style={styles.actionTexts}>
                <Text style={styles.actionTitle}>
                  {isOrganizing ? '正在智能归类中…' : '重新智能整理'}
                </Text>
                <Text style={styles.actionSub}>
                  重新分辨并替换此条自动生成的专题条目，保留已有引用
                </Text>
              </View>
              <Feather name="chevron-right" size={16} color={Palette.inkMuted} />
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
            <View style={[styles.iconCircle, { backgroundColor: Palette.dangerSoft }]}>
              <Feather name="trash-2" size={16} color={Palette.danger} />
            </View>
            <View style={styles.actionTexts}>
              <Text style={[styles.actionTitle, { color: Palette.danger }]}>删除动态</Text>
              <Text style={styles.actionSub}>可选是否同步移除自动生成的专题条目</Text>
            </View>
            <Feather name="chevron-right" size={16} color={Palette.danger} />
          </Pressable>
        </View>
      ) : null}
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: Palette.borderHairline,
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
    color: Palette.inkPrimary,
  },
  headerPreview: {
    fontSize: 12,
    color: Palette.inkMuted,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: Palette.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    paddingHorizontal: 14,
    paddingTop: 8,
    gap: 4,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderRadius: 14,
  },
  actionRowPressed: {
    backgroundColor: Palette.bgCanvas,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  actionTexts: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  actionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Palette.inkPrimary,
  },
  actionSub: {
    fontSize: 12,
    color: Palette.inkMuted,
    lineHeight: 17,
  },
  divider: {
    height: 1,
    backgroundColor: Palette.borderHairline,
    marginVertical: 4,
    marginHorizontal: 10,
  },
});
