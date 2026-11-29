import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { TimelinePostRecord } from '@/db/models';
import { resolveImageUri } from '@/engine/image-storage';
import {
  formatLocalTimeHHmm,
  getTimelinePostPreview,
  hasDistinctRawInput,
} from './timeline-utils';

export interface TimelinePostCardProps {
  post: TimelinePostRecord;
  isOrganizing: boolean;
  hasApiKey: boolean;
  rawInputExpanded: boolean;
  onToggleRawInput: (postId: string) => void;
  onOrganizeNow: (postId: string) => void;
  onOpenSettings: () => void;
  onPress: (post: TimelinePostRecord) => void;
  onOpenActionMenu: (post: TimelinePostRecord) => void;
  onOpenEntry: (entryId: string) => void;
  onPreviewImage: (uri: string, caption?: string) => void;
}

export function TimelinePostCard({
  post,
  isOrganizing,
  hasApiKey,
  rawInputExpanded,
  onToggleRawInput,
  onOrganizeNow,
  onOpenSettings,
  onPress,
  onOpenActionMenu,
  onOpenEntry,
  onPreviewImage,
}: TimelinePostCardProps) {
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);
  const showProcessing = isOrganizing || post.status === 'processing';
  const showPending = !showProcessing && post.status === 'pending';
  const showFailed = !showProcessing && post.status === 'failed';
  const isTopicSync = post.source === 'topic_sync';
  const bodyText = post.narrative.trim() || post.rawInput.trim();
  const distinctRaw = hasDistinctRawInput(post);
  const timeText = formatLocalTimeHHmm(post.occurredAt);
  const previewCaption = getTimelinePostPreview(post, 56);

  return (
    <Pressable
      onPress={() => onPress(post)}
      accessibilityRole="button"
      accessibilityLabel="查看日常记录详情"
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      {/* 顶部时间、状态与菜单栏 */}
      <View style={styles.topBar}>
        <View style={styles.metaLeft}>
          <Text style={styles.timeText}>{timeText}</Text>

          {showProcessing ? (
            <View style={[styles.badge, styles.badgeProcessing]}>
              <ActivityIndicator size="small" color={colors.brand} style={styles.miniSpinner} />
              <Text style={styles.badgeProcessingText}>正在智能归类…</Text>
            </View>
          ) : null}

          {showPending ? (
            <>
              <View style={[styles.badge, styles.badgePending]}>
                <View style={styles.pendingDot} />
                <Text style={styles.badgePendingText}>待整理</Text>
              </View>
              {hasApiKey ? (
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    onOrganizeNow(post.id);
                  }}
                  hitSlop={4}
                  style={({ pressed }) => [
                    styles.inlineActionBtn,
                    pressed && { opacity: 0.72, transform: [{ scale: 0.96 }] },
                  ]}
                >
                  <Feather name="zap" size={11} color={colors.brand} />
                  <Text style={styles.inlineActionText}>整理</Text>
                </Pressable>
              ) : null}
            </>
          ) : null}

          {showFailed ? (
            <>
              <View style={[styles.badge, styles.badgeFailed]}>
                <Feather name="alert-circle" size={11} color={colors.danger} />
                <Text style={styles.badgeFailedText}>整理失败</Text>
              </View>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  if (hasApiKey) {
                    onOrganizeNow(post.id);
                  } else {
                    onOpenSettings();
                  }
                }}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.inlineRetryBtn,
                  pressed && { opacity: 0.72, transform: [{ scale: 0.96 }] },
                ]}
              >
                <Feather name="refresh-cw" size={11} color={colors.danger} />
                <Text style={styles.inlineRetryText}>{hasApiKey ? '重试' : '去设置'}</Text>
              </Pressable>
            </>
          ) : null}

          {isTopicSync ? (
            <View style={[styles.badge, styles.badgeTopicSync]}>
              <Text style={styles.badgeTopicSyncText}>专题同步</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.metaRight}>
          {distinctRaw ? (
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                onToggleRawInput(post.id);
              }}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={rawInputExpanded ? '收起原始输入' : '查看原始输入'}
              style={({ pressed }) => [
                styles.rawToggleChip,
                rawInputExpanded && styles.rawToggleChipActive,
                pressed && { opacity: 0.68 },
              ]}
            >
              <Text
                style={[
                  styles.rawToggleText,
                  rawInputExpanded && styles.rawToggleTextActive,
                ]}
              >
                {rawInputExpanded ? '收起' : '原话'}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              onOpenActionMenu(post);
            }}
            hitSlop={8}
            accessibilityLabel="更多操作"
            style={({ pressed }) => [styles.moreBtn, pressed && { opacity: 0.6 }]}
          >
            <Feather name="more-horizontal" size={18} color={colors.inkMuted} />
          </Pressable>
        </View>
      </View>

      {/* 失败原因简短提示 */}
      {showFailed && post.errorMessage ? (
        <View style={styles.errorNoteRow}>
          <Text style={styles.errorNoteText} numberOfLines={2}>
            {post.errorMessage}
          </Text>
        </View>
      ) : null}

      {/* 正文 */}
      <View style={styles.bodyWrap}>
        {bodyText ? (
          <Text style={styles.bodyText}>{bodyText}</Text>
        ) : (
          <Text style={styles.emptyBodyText}>图片记录</Text>
        )}
      </View>

      {/* 可折叠原始输入对比 */}
      {distinctRaw && rawInputExpanded ? (
        <View style={styles.rawBox}>
          <Text style={styles.rawBoxLabel}>原始输入</Text>
          <Text style={styles.rawBoxText}>{post.rawInput.trim()}</Text>
        </View>
      ) : null}

      {/* 图片缩略图横条 */}
      {post.images.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.imageStrip}
        >
          {post.images.map((storedImg, idx) => {
            const uri = resolveImageUri(storedImg);
            if (!uri) return null;
            return (
              <Pressable
                key={`${post.id}-img-${idx}`}
                onPress={(e) => {
                  e.stopPropagation();
                  onPreviewImage(uri, previewCaption);
                }}
                style={({ pressed }) => [
                  styles.thumbWrap,
                  pressed && { opacity: 0.85, transform: [{ scale: 0.98 }] },
                ]}
              >
                <Image source={{ uri }} style={styles.thumbImg} contentFit="cover" />
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* 关联专题芯片 */}
      {post.links.length > 0 ? (
        <View style={styles.linksRow}>
          {post.links.map((link) => {
            const tone = tones[link.libraryColor] ?? tones.teal;
            const summaryText = link.keySummary.trim();
            const showSummary = Boolean(
              summaryText && summaryText !== link.entryTitle.trim()
            );

            return (
              <Pressable
                key={link.id}
                onPress={(e) => {
                  e.stopPropagation();
                  onOpenEntry(link.entryId);
                }}
                style={({ pressed }) => [
                  styles.linkChip,
                  { backgroundColor: tone.soft, borderColor: `${tone.solid}22` },
                  pressed && { opacity: 0.76, transform: [{ scale: 0.98 }] },
                ]}
              >
                <Text style={styles.linkIcon}>{link.libraryIcon}</Text>
                <Text style={[styles.linkTitle, { color: tone.ink }]} numberOfLines={1}>
                  {link.entryTitle}
                </Text>
                {showSummary ? (
                  <View style={styles.summaryPill}>
                    <Text style={[styles.summaryText, { color: tone.ink }]} numberOfLines={1}>
                      {summaryText}
                    </Text>
                  </View>
                ) : null}
                <Feather name="chevron-right" size={12} color={tone.ink} style={styles.linkArrow} />
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </Pressable>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    card: {
      backgroundColor: colors.bgSurface,
      borderRadius: 18,
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 10,
      shadowColor: '#181A19',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.03,
      shadowRadius: 8,
      elevation: 1,
    },
    cardPressed: {
      opacity: 0.9,
      backgroundColor: colors.bgPressedCard,
    },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    metaLeft: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
      minWidth: 0,
    },
    metaRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    timeText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkMuted,
      fontVariant: ['tabular-nums'],
    },
    badge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
    },
    badgeProcessing: {
      backgroundColor: colors.brandSoft,
    },
    miniSpinner: {
      transform: [{ scale: 0.68 }],
    },
    badgeProcessingText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
    },
    badgePending: {
      backgroundColor: colors.warningSoft,
    },
    pendingDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: colors.warning,
    },
    badgePendingText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.warning,
    },
    inlineActionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: colors.brandSoft,
    },
    inlineActionText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
    },
    badgeFailed: {
      backgroundColor: colors.dangerSoft,
    },
    badgeFailedText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.danger,
    },
    inlineRetryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.dangerBorder,
      backgroundColor: colors.bgSurface,
    },
    inlineRetryText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.danger,
    },
    badgeTopicSync: {
      backgroundColor: colors.bgSubtle,
    },
    badgeTopicSyncText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    rawToggleChip: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 8,
      backgroundColor: colors.bgSubtle,
    },
    rawToggleChipActive: {
      backgroundColor: colors.brandSoft,
    },
    rawToggleText: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    rawToggleTextActive: {
      color: colors.brand,
    },
    moreBtn: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    errorNoteRow: {
      backgroundColor: colors.dangerSurface,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderWidth: 1,
      borderColor: colors.dangerBorder,
    },
    errorNoteText: {
      fontSize: 12,
      color: colors.danger,
      lineHeight: 17,
    },
    bodyWrap: {
      borderRadius: 8,
    },
    bodyText: {
      fontSize: 15,
      lineHeight: 23,
      color: colors.inkPrimary,
      fontWeight: '400',
    },
    emptyBodyText: {
      fontSize: 14,
      color: colors.inkMuted,
    },
    rawBox: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 12,
      paddingHorizontal: 11,
      paddingVertical: 9,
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
      lineHeight: 19,
      color: colors.inkSecondary,
    },
    imageStrip: {
      flexDirection: 'row',
      gap: 8,
      paddingVertical: 2,
    },
    thumbWrap: {
      width: 88,
      height: 88,
      borderRadius: 12,
      overflow: 'hidden',
      backgroundColor: colors.bgSubtle,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    thumbImg: {
      width: '100%',
      height: '100%',
    },
    linksRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
      paddingTop: 2,
    },
    linkChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingLeft: 9,
      paddingRight: 7,
      paddingVertical: 6,
      borderRadius: 10,
      borderWidth: 1,
      maxWidth: '100%',
    },
    linkIcon: {
      fontSize: 13,
      flexShrink: 0,
    },
    linkTitle: {
      fontSize: 12,
      fontWeight: '700',
      flexShrink: 1,
    },
    summaryPill: {
      backgroundColor: colors.pillOverlayBg,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      maxWidth: 130,
      flexShrink: 1,
    },
    summaryText: {
      fontSize: 11,
      fontWeight: '700',
    },
    linkArrow: {
      flexShrink: 0,
      opacity: 0.7,
    },
  });
