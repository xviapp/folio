import Feather from '@expo/vector-icons/Feather';
import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import { InlineDatePicker } from '@/components/ui/InlineDatePicker';
import { Palette, ToneMap } from '@/constants/design-tokens';
import type { TimelinePostRecord } from '@/db/models';
import { hasDistinctRawInput } from './timeline-utils';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface TimelineEditModalProps {
  post: TimelinePostRecord | null;
  onClose: () => void;
  onSave: (postId: string, patch: { narrative: string; occurredDate: string }) => void;
  onUnlinkEntry: (postId: string, entryId: string) => void;
}

export function TimelineEditModal({
  post,
  onClose,
  onSave,
  onUnlinkEntry,
}: TimelineEditModalProps) {
  const [cachedPost, setCachedPost] = useState<TimelinePostRecord | null>(post);
  if (post && post !== cachedPost) {
    setCachedPost(post);
  }
  const activePost = post ?? cachedPost;

  return (
    <BottomSheetModal
      visible={Boolean(post)}
      onClose={onClose}
      maxHeight="90%"
      maxWidth={640}
      header={
        <View style={styles.header}>
          <Text style={styles.headerTitle}>编辑日常记录</Text>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
          >
            <Feather name="x" size={20} color={Palette.inkSecondary} />
          </Pressable>
        </View>
      }
    >
      {post && activePost ? (
        <TimelineEditBody
          key={post.id}
          post={post}
          onClose={onClose}
          onSave={onSave}
          onUnlinkEntry={onUnlinkEntry}
        />
      ) : null}
    </BottomSheetModal>
  );
}

function TimelineEditBody({
  post,
  onClose,
  onSave,
  onUnlinkEntry,
}: {
  post: TimelinePostRecord;
  onClose: () => void;
  onSave: (postId: string, patch: { narrative: string; occurredDate: string }) => void;
  onUnlinkEntry: (postId: string, entryId: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const [narrative, setNarrative] = useState(() => post.narrative || post.rawInput);
  const [occurredDate, setOccurredDate] = useState(() => post.occurredDate);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const distinctRaw = hasDistinctRawInput(post);

  const handleSave = () => {
    const trimmedNarrative = narrative.trim();
    const trimmedDate = occurredDate.trim();

    if (!trimmedNarrative && post.images.length === 0) {
      setErrorMsg('请输入日常文字内容');
      return;
    }
    if (!ISO_DATE_RE.test(trimmedDate)) {
      setErrorMsg('请填写有效日期，格式为 YYYY-MM-DD');
      return;
    }

    setErrorMsg(null);
    onSave(post.id, {
      narrative: trimmedNarrative || '图片记录',
      occurredDate: trimmedDate,
    });
    onClose();
  };

  return (
    <>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>记录正文</Text>
          <TextInput
            value={narrative}
            onChangeText={(val) => {
              setNarrative(val);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="记录今天发生的事或此刻的心情..."
            placeholderTextColor={Palette.inkMuted}
            multiline
            textAlignVertical="top"
            style={styles.textArea}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>发生日期</Text>
          <InlineDatePicker
            value={occurredDate}
            onChange={(next) => {
              setOccurredDate(next);
              if (errorMsg) setErrorMsg(null);
            }}
          />
        </View>

        {distinctRaw ? (
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>原始输入（只读参考）</Text>
            <View style={styles.rawCard}>
              <Text style={styles.rawText}>{post.rawInput.trim()}</Text>
            </View>
          </View>
        ) : null}

        {post.links.length > 0 ? (
          <View style={styles.fieldGroup}>
            <View style={styles.linksHeaderRow}>
              <Text style={styles.label}>关联的专题条目 ({post.links.length})</Text>
              <Text style={styles.unlinkHint}>点 × 仅取消关联，不删除条目</Text>
            </View>
            <View style={styles.linksList}>
              {post.links.map((link) => {
                const tone = ToneMap[link.libraryColor] ?? ToneMap.teal;
                return (
                  <View key={link.id} style={styles.linkRow}>
                    <View style={[styles.linkIconWrap, { backgroundColor: tone.soft }]}>
                      <Text style={styles.linkEmoji}>{link.libraryIcon}</Text>
                    </View>
                    <View style={styles.linkTextWrap}>
                      <Text style={styles.linkTitle} numberOfLines={1}>
                        {link.entryTitle}
                      </Text>
                      <Text style={styles.linkMeta} numberOfLines={1}>
                        {link.libraryName}
                        {link.keySummary && link.keySummary !== link.entryTitle
                          ? ` · ${link.keySummary}`
                          : ''}
                        {link.linkRole === 'created' ? ' · 自动生成' : ' · 引用'}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => onUnlinkEntry(post.id, link.entryId)}
                      hitSlop={8}
                      accessibilityLabel={`取消关联${link.entryTitle}`}
                      style={({ pressed }) => [styles.unlinkBtn, pressed && { opacity: 0.6 }]}
                    >
                      <Feather name="x" size={15} color={Palette.inkMuted} />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {errorMsg ? (
          <View style={styles.errorBox}>
            <Feather name="alert-circle" size={14} color={Palette.danger} />
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 14) + 6 }]}>
        <Pressable
          onPress={onClose}
          style={({ pressed }) => [styles.cancelBtn, pressed && { opacity: 0.76 }]}
        >
          <Text style={styles.cancelBtnText}>取消</Text>
        </Pressable>
        <Pressable
          onPress={handleSave}
          style={({ pressed }) => [styles.saveBtn, pressed && { opacity: 0.85 }]}
        >
          <Text style={styles.saveBtnText}>保存修改</Text>
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: Palette.borderHairline,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: Palette.inkPrimary,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: Palette.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    maxHeight: 520,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 18,
    gap: 16,
  },
  fieldGroup: {
    gap: 8,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.inkSecondary,
  },
  textArea: {
    backgroundColor: Palette.bgCanvas,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 112,
    fontSize: 15,
    lineHeight: 22,
    color: Palette.inkPrimary,
  },
  rawCard: {
    backgroundColor: Palette.bgCanvas,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
  },
  rawText: {
    fontSize: 13,
    lineHeight: 19,
    color: Palette.inkSecondary,
  },
  linksHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  unlinkHint: {
    fontSize: 11,
    color: Palette.inkMuted,
  },
  linksList: {
    gap: 8,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Palette.bgCanvas,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
  },
  linkIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  linkEmoji: {
    fontSize: 16,
  },
  linkTextWrap: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  linkTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.inkPrimary,
  },
  linkMeta: {
    fontSize: 11,
    color: Palette.inkMuted,
  },
  unlinkBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: Palette.bgSurface,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Palette.dangerSoft,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.danger,
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Palette.borderHairline,
    backgroundColor: Palette.bgSurface,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 13,
    backgroundColor: Palette.bgSubtle,
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.inkSecondary,
  },
  saveBtn: {
    flex: 1.4,
    paddingVertical: 12,
    borderRadius: 13,
    backgroundColor: Palette.brand,
    alignItems: 'center',
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.inkInverse,
  },
});
