import Feather from '@expo/vector-icons/Feather';
import React, { useMemo, useState } from 'react';
import { LayoutAnimation, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { TimelinePostRecord } from '@/db/models';

export interface EntryTimelineBacklinksCardProps {
  currentEntryId: string;
  posts: TimelinePostRecord[];
  onOpenEntry: (entryId: string) => void;
  onOpenTimeline?: (post: TimelinePostRecord) => void;
}

function isPureTopicSyncEcho(post: TimelinePostRecord): boolean {
  return post.source === 'topic_sync' && post.links.length <= 1;
}

export function EntryTimelineBacklinksCard({
  currentEntryId,
  posts,
  onOpenEntry,
  onOpenTimeline,
}: EntryTimelineBacklinksCardProps) {
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [showEchoPosts, setShowEchoPosts] = useState(false);

  const { primaryPosts, echoPosts } = useMemo(() => {
    const primary: TimelinePostRecord[] = [];
    const echo: TimelinePostRecord[] = [];
    for (const post of posts) {
      if (isPureTopicSyncEcho(post)) {
        echo.push(post);
      } else {
        primary.push(post);
      }
    }
    return { primaryPosts: primary, echoPosts: echo };
  }, [posts]);

  if (posts.length === 0) return null;

  const renderPostCard = (post: TimelinePostRecord) => {
    const bodyText = post.narrative.trim() || post.rawInput.trim();
    const isTopicSync = post.source === 'topic_sync';
    const siblingLinks = post.links.filter((link) => link.entryId !== currentEntryId);

    const content = (
      <>
        <View style={styles.metaRow}>
          <Text style={styles.dateText}>{post.occurredDate}</Text>
          <View style={styles.metaRight}>
            <View
              style={[
                styles.sourcePill,
                isTopicSync ? styles.sourcePillSync : styles.sourcePillTimeline,
              ]}
            >
              <Text
                style={[
                  styles.sourcePillText,
                  isTopicSync ? styles.sourcePillTextSync : styles.sourcePillTextTimeline,
                ]}
              >
                {isTopicSync ? '专题同步' : '随手记'}
              </Text>
            </View>
            {onOpenTimeline ? (
              <Feather name="chevron-right" size={14} color={colors.inkMuted} />
            ) : null}
          </View>
        </View>

        {bodyText ? (
          <Text style={styles.bodyText}>{bodyText}</Text>
        ) : (
          <Text style={styles.emptyBodyText}>（无文字内容）</Text>
        )}

        {siblingLinks.length > 0 ? (
          <View style={styles.siblingChipsRow}>
            {siblingLinks.map((sibling) => {
              const chipTone = tones[sibling.libraryColor] ?? tones.teal;
              const showSummary = Boolean(
                sibling.keySummary && sibling.keySummary !== sibling.entryTitle
              );
              return (
                <Pressable
                  key={sibling.id}
                  onPress={(e) => {
                    e.stopPropagation();
                    onOpenEntry(sibling.entryId);
                  }}
                  style={({ pressed }) => [
                    styles.siblingChip,
                    { backgroundColor: chipTone.soft },
                    pressed && { opacity: 0.76, transform: [{ scale: 0.98 }] },
                  ]}
                >
                  <Text
                    style={[styles.siblingChipText, { color: chipTone.ink }]}
                    numberOfLines={1}
                  >
                    {sibling.libraryIcon} {sibling.entryTitle}
                    {showSummary ? ` · ${sibling.keySummary}` : ''}
                  </Text>
                  <Feather name="chevron-right" size={12} color={chipTone.ink} />
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </>
    );

    if (onOpenTimeline) {
      return (
        <Pressable
          key={post.id}
          onPress={() => onOpenTimeline(post)}
          style={({ pressed }) => [
            styles.postItem,
            pressed && { opacity: 0.82, transform: [{ scale: 0.99 }] },
          ]}
          accessibilityLabel={`前往日常查看 ${post.occurredDate} 的动态`}
        >
          {content}
        </Pressable>
      );
    }

    return (
      <View key={post.id} style={styles.postItem}>
        {content}
      </View>
    );
  };

  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionHeader}>
        <Feather name="clock" size={15} color={colors.brand} />
        <Text style={styles.sectionTitle}>来自日常 ({posts.length})</Text>
      </View>

      {primaryPosts.length > 0 ? (
        <View style={styles.postList}>{primaryPosts.map(renderPostCard)}</View>
      ) : null}

      {echoPosts.length > 0 ? (
        <>
          <Pressable
            onPress={() => {
              LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
              setShowEchoPosts((v) => !v);
            }}
            style={({ pressed }) => [
              styles.echoToggleBtn,
              primaryPosts.length > 0 && styles.echoToggleBtnSpaced,
              pressed && { opacity: 0.72 },
            ]}
          >
            <Text style={styles.echoToggleText}>
              {showEchoPosts ? '收起同步记录' : `查看 ${echoPosts.length} 条同步记录`}
            </Text>
            <Feather
              name={showEchoPosts ? 'chevron-up' : 'chevron-down'}
              size={13}
              color={colors.inkMuted}
            />
          </Pressable>

          {showEchoPosts ? (
            <View style={styles.postList}>{echoPosts.map(renderPostCard)}</View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    sectionCard: {
      backgroundColor: colors.bgSurface,
      borderRadius: 18,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 10,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    sectionTitle: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    postList: {
      gap: 10,
    },
    postItem: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 14,
      padding: 13,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 8,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    metaRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    dateText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    sourcePill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
    },
    sourcePillTimeline: {
      backgroundColor: colors.brandSoft,
    },
    sourcePillSync: {
      backgroundColor: colors.bgSubtle,
    },
    sourcePillText: {
      fontSize: 11,
      fontWeight: '700',
    },
    sourcePillTextTimeline: {
      color: colors.brand,
    },
    sourcePillTextSync: {
      color: colors.inkSecondary,
    },
    bodyText: {
      fontSize: 14,
      lineHeight: 21,
      color: colors.inkPrimary,
    },
    emptyBodyText: {
      fontSize: 13,
      color: colors.inkMuted,
    },
    siblingChipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      paddingTop: 2,
    },
    siblingChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 8,
      maxWidth: '100%',
    },
    siblingChipText: {
      fontSize: 12,
      fontWeight: '700',
      flexShrink: 1,
    },
    echoToggleBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingVertical: 8,
      borderRadius: 10,
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    echoToggleBtnSpaced: {
      marginTop: 2,
    },
    echoToggleText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkMuted,
    },
  });
