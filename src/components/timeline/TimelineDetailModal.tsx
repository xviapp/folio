import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { TimelinePostRecord } from '@/db/models';
import { resolveImageUri } from '@/engine/image-storage';
import {
  formatLocalTimeHHmm,
  formatTimelineDayHeading,
  getTimelinePostPreview,
  hasDistinctRawInput,
} from './timeline-utils';

export interface TimelineDetailModalProps {
  post: TimelinePostRecord | null;
  isOrganizing: boolean;
  hasApiKey: boolean;
  onClose: () => void;
  onEdit: (post: TimelinePostRecord) => void;
  onDelete: (post: TimelinePostRecord) => void;
  onOrganizeNow: (postId: string) => void;
  onReorganize: (postId: string) => void;
  onOpenSettings: () => void;
  onOpenEntry: (entryId: string) => void;
  onPreviewImage: (uri: string, caption?: string) => void;
}

export function TimelineDetailModal({
  post,
  isOrganizing,
  hasApiKey,
  onClose,
  onEdit,
  onDelete,
  onOrganizeNow,
  onReorganize,
  onOpenSettings,
  onOpenEntry,
  onPreviewImage,
}: TimelineDetailModalProps) {
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const [cachedPost, setCachedPost] = useState<TimelinePostRecord | null>(post);
  if (post && post !== cachedPost) {
    setCachedPost(post);
  }
  const activePost = post ?? cachedPost;

  const showProcessing = Boolean(activePost && (isOrganizing || activePost.status === 'processing'));
  const showPending = Boolean(activePost && !showProcessing && activePost.status === 'pending');
  const showFailed = Boolean(activePost && !showProcessing && activePost.status === 'failed');
  const isTopicSync = activePost?.source === 'topic_sync';
  const canReorganize = Boolean(activePost && hasApiKey && !isTopicSync && !showPending);

  const heading = activePost ? formatTimelineDayHeading(activePost.occurredDate) : '日常详情';
  const timeText = activePost ? formatLocalTimeHHmm(activePost.occurredAt) : '';
  const statusTag = showProcessing
    ? '正在智能归类'
    : showPending
      ? '待整理'
      : showFailed
        ? '整理失败'
        : isTopicSync
          ? '专题同步'
          : null;

  const bodyText = activePost
    ? activePost.narrative.trim() || activePost.rawInput.trim()
    : '';
  const distinctRaw = activePost ? hasDistinctRawInput(activePost) : false;
  const previewCaption = activePost ? getTimelinePostPreview(activePost, 56) : undefined;

  return (
    <BottomSheetModal
      visible={Boolean(post)}
      onClose={onClose}
      maxHeight="88%"
      maxWidth={640}
      header={
        <View style={styles.header}>
          <View style={styles.headerTextWrap}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {heading}
            </Text>
            <View style={styles.headerMetaRow}>
              <Text style={styles.headerTime}>{timeText}</Text>
              {statusTag ? (
                <View
                  style={[
                    styles.statusChip,
                    showFailed
                      ? styles.statusChipFailed
                      : showPending
                        ? styles.statusChipPending
                        : showProcessing
                          ? styles.statusChipProcessing
                          : styles.statusChipNeutral,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusChipText,
                      showFailed
                        ? styles.statusTextFailed
                        : showPending
                          ? styles.statusTextPending
                          : showProcessing
                            ? styles.statusTextProcessing
                            : styles.statusTextNeutral,
                    ]}
                  >
                    {statusTag}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>

          <Pressable
            onPress={onClose}
            hitSlop={8}
            accessibilityLabel="关闭详情"
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
          >
            <Feather name="x" size={20} color={colors.inkSecondary} />
          </Pressable>
        </View>
      }
    >
      {activePost ? (
        <>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* 状态处理提示条 */}
            {showProcessing ? (
              <View style={[styles.noticeBanner, styles.noticeProcessing]}>
                <ActivityIndicator size="small" color={colors.brand} />
                <Text style={[styles.noticeText, { color: colors.brand }]}>
                  正在智能整理并归类到对应专题…
                </Text>
              </View>
            ) : showPending ? (
              <View style={[styles.noticeBanner, styles.noticePending]}>
                <Feather name="clock" size={14} color={colors.warning} />
                <Text style={[styles.noticeText, { color: colors.warning }]}>
                  {hasApiKey ? '尚未归类，可立即交由助手整理' : '离线暂存中，连接助手后可自动归类'}
                </Text>
                <Pressable
                  onPress={() => (hasApiKey ? onOrganizeNow(activePost.id) : onOpenSettings())}
                  style={({ pressed }) => [styles.noticeActionBtn, pressed && { opacity: 0.78 }]}
                >
                  <Text style={styles.noticeActionText}>{hasApiKey ? '立即整理' : '去设置'}</Text>
                </Pressable>
              </View>
            ) : showFailed ? (
              <View style={[styles.noticeBanner, styles.noticeFailed]}>
                <Feather name="alert-circle" size={14} color={colors.danger} />
                <Text style={[styles.noticeText, { color: colors.danger }]} numberOfLines={3}>
                  {activePost.errorMessage || '上次整理失败，可点击重试'}
                </Text>
                <Pressable
                  onPress={() => (hasApiKey ? onOrganizeNow(activePost.id) : onOpenSettings())}
                  style={({ pressed }) => [
                    styles.noticeActionBtn,
                    styles.noticeActionBtnFailed,
                    pressed && { opacity: 0.78 },
                  ]}
                >
                  <Text style={[styles.noticeActionText, { color: colors.danger }]}>
                    {hasApiKey ? '重试' : '去设置'}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {/* 正文内容（只读可复制） */}
            {bodyText ? (
              <Text selectable style={styles.bodyText}>
                {bodyText}
              </Text>
            ) : (
              <Text style={styles.emptyBodyText}>图片记录</Text>
            )}

            {/* 配图展示 */}
            {activePost.images.length === 1 ? (
              (() => {
                const uri = resolveImageUri(activePost.images[0]);
                if (!uri) return null;
                return (
                  <Pressable
                    onPress={() => onPreviewImage(uri, previewCaption)}
                    accessibilityRole="button"
                    accessibilityLabel="查看大图"
                    style={({ pressed }) => [
                      styles.singleImageWrap,
                      pressed && { opacity: 0.9 },
                    ]}
                  >
                    <Image source={{ uri }} style={styles.singleImage} contentFit="cover" />
                  </Pressable>
                );
              })()
            ) : activePost.images.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.imageStrip}
              >
                {activePost.images.map((storedImg, idx) => {
                  const uri = resolveImageUri(storedImg);
                  if (!uri) return null;
                  return (
                    <Pressable
                      key={`${activePost.id}-detail-img-${idx}`}
                      onPress={() => onPreviewImage(uri, previewCaption)}
                      accessibilityRole="button"
                      accessibilityLabel="查看大图"
                      style={({ pressed }) => [
                        styles.multiThumbWrap,
                        pressed && { opacity: 0.88, transform: [{ scale: 0.98 }] },
                      ]}
                    >
                      <Image source={{ uri }} style={styles.multiThumb} contentFit="cover" />
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            {/* 原始输入对比 */}
            {distinctRaw ? (
              <View style={styles.rawBox}>
                <Text style={styles.rawBoxLabel}>原始输入</Text>
                <Text selectable style={styles.rawBoxText}>
                  {activePost.rawInput.trim()}
                </Text>
              </View>
            ) : null}

            {/* 关联专题条目列表 */}
            {activePost.links.length > 0 ? (
              <View style={styles.linksSection}>
                <Text style={styles.sectionLabel}>
                  关联专题 ({activePost.links.length})
                </Text>
                <View style={styles.linksList}>
                  {activePost.links.map((link) => {
                    const tone = tones[link.libraryColor] ?? tones.teal;
                    const summaryText = link.keySummary.trim();
                    const showSummary = Boolean(
                      summaryText && summaryText !== link.entryTitle.trim()
                    );
                    return (
                      <Pressable
                        key={link.id}
                        onPress={() => onOpenEntry(link.entryId)}
                        style={({ pressed }) => [
                          styles.linkCard,
                          pressed && { opacity: 0.78, transform: [{ scale: 0.99 }] },
                        ]}
                      >
                        <View style={[styles.linkIconWrap, { backgroundColor: tone.soft }]}>
                          <Text style={styles.linkEmoji}>{link.libraryIcon}</Text>
                        </View>
                        <View style={styles.linkTextWrap}>
                          <Text style={styles.linkTitle} numberOfLines={1}>
                            {link.entryTitle}
                          </Text>
                          <Text style={styles.linkMeta} numberOfLines={1}>
                            {link.libraryName}
                            {showSummary ? ` · ${summaryText}` : ''}
                          </Text>
                        </View>
                        <Feather name="chevron-right" size={15} color={colors.inkMuted} />
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </ScrollView>

          {/* 底部操作栏：删除 / 重新整理 / 编辑 */}
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 14) + 4 }]}>
            <View style={styles.footerLeft}>
              <Pressable
                onPress={() => onDelete(activePost)}
                accessibilityRole="button"
                accessibilityLabel="删除这条日常记录"
                style={({ pressed }) => [
                  styles.ghostDangerBtn,
                  pressed && { opacity: 0.72 },
                ]}
              >
                <Feather name="trash-2" size={15} color={colors.danger} />
                <Text style={styles.ghostDangerText}>删除</Text>
              </Pressable>

              {canReorganize ? (
                <Pressable
                  disabled={showProcessing}
                  onPress={() => onReorganize(activePost.id)}
                  accessibilityRole="button"
                  accessibilityLabel="重新智能整理"
                  style={({ pressed }) => [
                    styles.ghostSecondaryBtn,
                    showProcessing && { opacity: 0.45 },
                    pressed && !showProcessing && { opacity: 0.72 },
                  ]}
                >
                  <Feather name="refresh-cw" size={14} color={colors.inkSecondary} />
                  <Text style={styles.ghostSecondaryText}>重新整理</Text>
                </Pressable>
              ) : null}
            </View>

            <Pressable
              onPress={() => onEdit(activePost)}
              accessibilityRole="button"
              accessibilityLabel="编辑这条日常记录"
              style={({ pressed }) => [
                styles.editPrimaryBtn,
                pressed && { opacity: 0.86, transform: [{ scale: 0.97 }] },
              ]}
            >
              <Feather name="edit-2" size={14} color={colors.inkInverse} />
              <Text style={styles.editPrimaryText}>编辑</Text>
            </Pressable>
          </View>
        </>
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
      gap: 12,
    },
    headerTextWrap: {
      flex: 1,
      gap: 3,
      minWidth: 0,
    },
    headerTitle: {
      fontSize: 17,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    headerMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    headerTime: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkMuted,
      fontVariant: ['tabular-nums'],
    },
    statusChip: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
    },
    statusChipProcessing: {
      backgroundColor: colors.brandSoft,
    },
    statusChipPending: {
      backgroundColor: colors.warningSoft,
    },
    statusChipFailed: {
      backgroundColor: colors.dangerSoft,
    },
    statusChipNeutral: {
      backgroundColor: colors.bgSubtle,
    },
    statusChipText: {
      fontSize: 11,
      fontWeight: '700',
    },
    statusTextProcessing: {
      color: colors.brand,
    },
    statusTextPending: {
      color: colors.warning,
    },
    statusTextFailed: {
      color: colors.danger,
    },
    statusTextNeutral: {
      color: colors.inkSecondary,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.bgSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    scroll: {
      maxHeight: 520,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 20,
      gap: 16,
    },
    noticeBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
    },
    noticeProcessing: {
      backgroundColor: colors.brandSoft,
      borderColor: colors.brandBorder,
    },
    noticePending: {
      backgroundColor: colors.warningSurface,
      borderColor: colors.warningBorder,
    },
    noticeFailed: {
      backgroundColor: colors.dangerSurface,
      borderColor: colors.dangerBorder,
    },
    noticeText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 17,
    },
    noticeActionBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.warningBorder,
      flexShrink: 0,
    },
    noticeActionBtnFailed: {
      borderColor: colors.dangerBorder,
    },
    noticeActionText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.warning,
    },
    bodyText: {
      fontSize: 16,
      lineHeight: 26,
      color: colors.inkPrimary,
      fontWeight: '400',
    },
    emptyBodyText: {
      fontSize: 15,
      color: colors.inkMuted,
    },
    singleImageWrap: {
      width: '100%',
      height: 220,
      borderRadius: 16,
      overflow: 'hidden',
      backgroundColor: colors.bgSubtle,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    singleImage: {
      width: '100%',
      height: '100%',
    },
    imageStrip: {
      flexDirection: 'row',
      gap: 10,
      paddingVertical: 2,
    },
    multiThumbWrap: {
      width: 132,
      height: 132,
      borderRadius: 14,
      overflow: 'hidden',
      backgroundColor: colors.bgSubtle,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    multiThumb: {
      width: '100%',
      height: '100%',
    },
    rawBox: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 13,
      paddingHorizontal: 13,
      paddingVertical: 11,
      borderLeftWidth: 3,
      borderLeftColor: colors.borderStrong,
      gap: 4,
    },
    rawBoxLabel: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.inkMuted,
    },
    rawBoxText: {
      fontSize: 13,
      lineHeight: 20,
      color: colors.inkSecondary,
    },
    linksSection: {
      gap: 9,
    },
    sectionLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkMuted,
    },
    linksList: {
      gap: 8,
    },
    linkCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: colors.bgCanvas,
      borderRadius: 13,
      paddingHorizontal: 11,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    linkIconWrap: {
      width: 34,
      height: 34,
      borderRadius: 10,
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
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    linkMeta: {
      fontSize: 12,
      color: colors.inkMuted,
      fontWeight: '500',
    },
    footer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 18,
      paddingTop: 11,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
      backgroundColor: colors.bgSurface,
    },
    footerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    ghostDangerBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 11,
      paddingVertical: 8,
      borderRadius: 11,
      backgroundColor: colors.dangerSoft,
    },
    ghostDangerText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.danger,
    },
    ghostSecondaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 11,
      paddingVertical: 8,
      borderRadius: 11,
      backgroundColor: colors.bgSubtle,
    },
    ghostSecondaryText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    editPrimaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 18,
      paddingVertical: 9,
      borderRadius: 999,
      backgroundColor: colors.brand,
    },
    editPrimaryText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkInverse,
    },
  });
