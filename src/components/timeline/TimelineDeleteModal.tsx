import Feather from '@expo/vector-icons/Feather';
import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Palette, ToneMap } from '@/constants/design-tokens';
import type { TimelinePostRecord } from '@/db/models';
import { getTimelinePostPreview } from './timeline-utils';

export interface TimelineDeleteModalProps {
  post: TimelinePostRecord | null;
  onCancel: () => void;
  onConfirm: (postId: string, deleteCreatedEntries: boolean) => void;
}

export function TimelineDeleteModal({
  post,
  onCancel,
  onConfirm,
}: TimelineDeleteModalProps) {
  if (!post) return null;

  const createdLinks = post.links.filter((l) => l.linkRole === 'created');
  const referencedLinks = post.links.filter((l) => l.linkRole === 'referenced');
  const preview = getTimelinePostPreview(post, 36);

  if (createdLinks.length === 0) {
    const desc =
      referencedLinks.length > 0
        ? `将仅删除这条日常动态，关联引用的 ${referencedLinks.length} 条已有专题记录不会被删除。删除后可在「设置」中撤销恢复。`
        : '删除后可在「设置」中的最近操作记录里撤销恢复。';

    return (
      <ConfirmDialog
        visible
        title="删除这条日常动态？"
        summary={preview}
        description={desc}
        cancelLabel="取消"
        confirmLabel="删除动态"
        confirmTone="danger"
        onCancel={onCancel}
        onConfirm={() => onConfirm(post.id, false)}
      />
    );
  }

  return (
    <DeleteWithCreatedEntriesModal
      key={post.id}
      post={post}
      preview={preview}
      createdLinks={createdLinks}
      referencedLinks={referencedLinks}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

function DeleteWithCreatedEntriesModal({
  post,
  preview,
  createdLinks,
  referencedLinks,
  onCancel,
  onConfirm,
}: {
  post: TimelinePostRecord;
  preview: string;
  createdLinks: TimelinePostRecord['links'];
  referencedLinks: TimelinePostRecord['links'];
  onCancel: () => void;
  onConfirm: (postId: string, deleteCreatedEntries: boolean) => void;
}) {
  const [deleteCreatedEntries, setDeleteCreatedEntries] = useState(false);

  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={styles.backdrop}>
        <View style={styles.dialog}>
          <Text style={styles.title}>删除这条日常动态？</Text>
          <Text style={styles.summary} numberOfLines={2}>
            {preview}
          </Text>

          <View style={styles.createdListBox}>
            <Text style={styles.createdListLabel}>
              此动态自动生成了 {createdLinks.length} 条专题记录：
            </Text>
            <View style={styles.chipsWrap}>
              {createdLinks.slice(0, 4).map((link) => {
                const tone = ToneMap[link.libraryColor] ?? ToneMap.teal;
                return (
                  <View key={link.id} style={[styles.chip, { backgroundColor: tone.soft }]}>
                    <Text style={[styles.chipText, { color: tone.ink }]} numberOfLines={1}>
                      {link.libraryIcon} {link.entryTitle}
                    </Text>
                  </View>
                );
              })}
              {createdLinks.length > 4 ? (
                <View style={styles.moreChip}>
                  <Text style={styles.moreChipText}>+{createdLinks.length - 4}</Text>
                </View>
              ) : null}
            </View>
          </View>

          <Pressable
            onPress={() => setDeleteCreatedEntries((v) => !v)}
            style={({ pressed }) => [
              styles.toggleCard,
              deleteCreatedEntries && styles.toggleCardDanger,
              pressed && { opacity: 0.85 },
            ]}
          >
            <View style={styles.toggleTextWrap}>
              <Text
                style={[
                  styles.toggleTitle,
                  deleteCreatedEntries && { color: Palette.danger },
                ]}
              >
                同时删除这 {createdLinks.length} 条自动生成的专题记录
              </Text>
              <Text style={styles.toggleSub}>
                {deleteCreatedEntries
                  ? '将一并移出对应专题，仍可在「设置」中撤销恢复'
                  : '关闭时仅删除日常动态，自动生成的专题条目继续保留'}
              </Text>
            </View>
            <Switch
              value={deleteCreatedEntries}
              onValueChange={setDeleteCreatedEntries}
              trackColor={{ false: Palette.borderStrong, true: '#FDA4AF' }}
              thumbColor={deleteCreatedEntries ? Palette.danger : Palette.bgSurface}
            />
          </Pressable>

          <View style={styles.reassureRow}>
            <Feather name="shield" size={14} color={Palette.success} style={styles.reassureIcon} />
            <Text style={styles.reassureText}>
              {referencedLinks.length > 0
                ? `安全保障：此动态引用的 ${referencedLinks.length} 条已有专题记录（如书架上的书籍或既有物品）绝不会被删除。`
                : '安全保障：已有或被引用的专题条目（如书架上的书籍）绝不会被删除。'}
            </Text>
          </View>

          <View style={styles.btns}>
            <Pressable
              onPress={onCancel}
              style={({ pressed }) => [styles.cancelBtn, pressed && { opacity: 0.78 }]}
            >
              <Text style={styles.cancelText}>取消</Text>
            </Pressable>
            <Pressable
              onPress={() => onConfirm(post.id, deleteCreatedEntries)}
              style={({ pressed }) => [styles.okBtn, pressed && { opacity: 0.85 }]}
            >
              <Text style={styles.okText}>
                {deleteCreatedEntries
                  ? `删除动态及 ${createdLinks.length} 条记录`
                  : '仅删除动态'}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 24, 23, 0.46)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  dialog: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: Palette.bgSurface,
    borderRadius: 22,
    padding: 20,
    gap: 12,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: Palette.inkPrimary,
  },
  summary: {
    fontSize: 14,
    fontWeight: '600',
    color: Palette.inkSecondary,
    lineHeight: 20,
  },
  createdListBox: {
    backgroundColor: Palette.bgCanvas,
    borderRadius: 13,
    padding: 11,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    gap: 7,
  },
  createdListLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.inkSecondary,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    maxWidth: '100%',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  moreChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: Palette.bgSubtle,
  },
  moreChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.inkMuted,
  },
  toggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: Palette.bgCanvas,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
  },
  toggleCardDanger: {
    backgroundColor: '#FFF5F6',
    borderColor: '#FECDD3',
  },
  toggleTextWrap: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  toggleTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.inkPrimary,
    lineHeight: 18,
  },
  toggleSub: {
    fontSize: 11,
    color: Palette.inkMuted,
    lineHeight: 16,
  },
  reassureRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: '#F3FAF7',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
  },
  reassureIcon: {
    marginTop: 2,
    flexShrink: 0,
  },
  reassureText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: Palette.success,
    fontWeight: '600',
  },
  btns: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  cancelBtn: {
    flex: 0.85,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: Palette.bgSubtle,
    alignItems: 'center',
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.inkSecondary,
  },
  okBtn: {
    flex: 1.35,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: Palette.danger,
    alignItems: 'center',
  },
  okText: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.inkInverse,
  },
});
