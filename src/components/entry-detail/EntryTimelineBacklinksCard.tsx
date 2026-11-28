import Feather from '@expo/vector-icons/Feather';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Palette, ToneMap } from '@/constants/design-tokens';
import type { TimelinePostRecord } from '@/db/models';

export interface EntryTimelineBacklinksCardProps {
  currentEntryId: string;
  posts: TimelinePostRecord[];
  onOpenEntry: (entryId: string) => void;
}

export function EntryTimelineBacklinksCard({
  currentEntryId,
  posts,
  onOpenEntry,
}: EntryTimelineBacklinksCardProps) {
  if (posts.length === 0) return null;

  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionHeader}>
        <Feather name="clock" size={15} color={Palette.brand} />
        <Text style={styles.sectionTitle}>关联日常动态 ({posts.length})</Text>
      </View>

      <View style={styles.postList}>
        {posts.map((post) => {
          const bodyText = post.narrative.trim() || post.rawInput.trim();
          const isTopicSync = post.source === 'topic_sync';
          const siblingLinks = post.links.filter((link) => link.entryId !== currentEntryId);

          return (
            <View key={post.id} style={styles.postItem}>
              <View style={styles.metaRow}>
                <Text style={styles.dateText}>{post.occurredDate}</Text>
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
              </View>

              {bodyText ? (
                <Text style={styles.bodyText}>{bodyText}</Text>
              ) : (
                <Text style={styles.emptyBodyText}>（无文字内容）</Text>
              )}

              {siblingLinks.length > 0 ? (
                <View style={styles.siblingChipsRow}>
                  {siblingLinks.map((sibling) => {
                    const chipTone = ToneMap[sibling.libraryColor] ?? ToneMap.teal;
                    const showSummary = Boolean(
                      sibling.keySummary && sibling.keySummary !== sibling.entryTitle
                    );
                    return (
                      <Pressable
                        key={sibling.id}
                        onPress={() => onOpenEntry(sibling.entryId)}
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
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionCard: {
    backgroundColor: Palette.bgSurface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Palette.inkPrimary,
  },
  postList: {
    gap: 10,
  },
  postItem: {
    backgroundColor: Palette.bgCanvas,
    borderRadius: 14,
    padding: 13,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    gap: 8,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  dateText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.inkSecondary,
  },
  sourcePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  sourcePillTimeline: {
    backgroundColor: Palette.brandSoft,
  },
  sourcePillSync: {
    backgroundColor: Palette.bgSubtle,
  },
  sourcePillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  sourcePillTextTimeline: {
    color: Palette.brand,
  },
  sourcePillTextSync: {
    color: Palette.inkSecondary,
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 21,
    color: Palette.inkPrimary,
  },
  emptyBodyText: {
    fontSize: 13,
    color: Palette.inkMuted,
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
});
