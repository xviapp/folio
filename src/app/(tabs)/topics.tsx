import Feather from '@expo/vector-icons/Feather';
import type { Href } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { TabPageHeader } from '@/components/layout/TabPageHeader';
import { FloatingAssistantButton } from '@/components/ui/FloatingAssistantButton';
import type { ThemeTokens } from '@/constants/design-tokens';
import { readAtRevision, useOmniModalActions, useRepository } from '@/context/omni-context';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { LibraryRecord } from '@/db/models';
import { formatShortRelativeTime } from '@/engine/date';
import { useSafeNavigation } from '@/utils/navigation';

export default function TopicsScreen() {
  const nav = useSafeNavigation();
  const { repo, libraries, revision, persistWarning, dismissPersistWarning } = useRepository();
  const { openOmniCapture } = useOmniModalActions();
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [globalSearch, setGlobalSearch] = useState('');

  const enabledLibraries = useMemo(() => libraries.filter((l) => l.isEnabled), [libraries]);

  const visibleTopics = useMemo(
    () => enabledLibraries.filter((l) => l.showOnHome),
    [enabledLibraries]
  );

  const childLibsByParent = useMemo(() => {
    const map = new Map<string, LibraryRecord[]>();
    for (const l of enabledLibraries) {
      if (l.parentLibrarySlug) {
        const list = map.get(l.parentLibrarySlug) ?? [];
        list.push(l);
        map.set(l.parentLibrarySlug, list);
      }
    }
    return map;
  }, [enabledLibraries]);

  const totalEntryCount = useMemo(
    () => enabledLibraries.reduce((sum, l) => sum + l.entryCount, 0),
    [enabledLibraries]
  );

  const searchHits = useMemo(
    () =>
      globalSearch.trim()
        ? readAtRevision(repo, revision, (r) => r.searchEntrySummaries(globalSearch, 30), [])
        : [],
    [repo, revision, globalSearch]
  );

  const latestByLib = useMemo(
    () =>
      readAtRevision(
        repo,
        revision,
        (r) => r.listLatestEntryByLibrary(),
        new Map<string, { title: string; updatedAt: number }>()
      ),
    [repo, revision]
  );

  return (
    <View style={styles.safeArea}>
      <TabPageHeader
        title="专题"
        subtitle={`${visibleTopics.length} 个日常分类 · 共 ${totalEntryCount} 条记录`}
        right={
          <Pressable
            id="btn-topics-manage-categories"
            onPress={() => nav.push('/settings/categories' as Href)}
            accessibilityRole="button"
            accessibilityLabel="管理分类与扩展模板"
            style={({ pressed }) => [
              styles.manageBtn,
              pressed && { opacity: 0.78, transform: [{ scale: 0.96 }] },
            ]}
          >
            <Feather name="layers" size={14} color={colors.inkPrimary} />
            <Text style={styles.manageBtnText}>管理</Text>
          </Pressable>
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        {persistWarning ? (
          <View style={styles.warnBanner}>
            <Feather name="alert-triangle" size={15} color={colors.danger} />
            <Text style={styles.warnText}>{persistWarning}</Text>
            <Pressable hitSlop={8} onPress={dismissPersistWarning}>
              <Feather name="x" size={15} color={colors.danger} />
            </Pressable>
          </View>
        ) : null}

        {/* 跨专题搜索 */}
        <View style={styles.searchBar}>
          <Feather name="search" size={16} color={colors.inkMuted} />
          <TextInput
            id="input-topics-search"
            value={globalSearch}
            onChangeText={setGlobalSearch}
            placeholder="搜索全部专题记录与笔记..."
            placeholderTextColor={colors.inkMuted}
            style={styles.searchInput}
          />
          {globalSearch ? (
            <Pressable hitSlop={8} onPress={() => setGlobalSearch('')}>
              <Feather name="x-circle" size={16} color={colors.inkMuted} />
            </Pressable>
          ) : null}
        </View>

        {globalSearch.trim() ? (
          <View style={styles.searchResultSection}>
            <Text style={styles.sectionHeading}>搜索结果 ({searchHits.length})</Text>
            {searchHits.length === 0 ? (
              <Text style={styles.mutedTip}>没有找到包含 “{globalSearch}” 的记录</Text>
            ) : (
              searchHits.map((hit, idx) => (
                <Pressable
                  key={hit.id}
                  onPress={() => nav.push(`/entry/${hit.id}`)}
                  style={({ pressed }) => [
                    styles.searchHitRow,
                    idx === searchHits.length - 1 && { borderBottomWidth: 0 },
                    pressed && { opacity: 0.68 },
                  ]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.searchHitTitle} numberOfLines={1}>
                      {hit.title}
                    </Text>
                    <Text style={styles.searchHitMeta}>
                      {hit.libraryIcon} {hit.libraryName} · {formatShortRelativeTime(hit.updatedAt)}
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={15} color={colors.inkMuted} />
                </Pressable>
              ))
            )}
          </View>
        ) : null}

        {visibleTopics.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconCircle}>
              <Feather name="grid" size={20} color={colors.brand} />
            </View>
            <Text style={styles.emptyTitle}>暂未开启任何专题分类</Text>
            <Text style={styles.emptyDesc}>
              可前往开启日常分类、启用扩展模板或自定义结构
            </Text>
            <Pressable
              onPress={() => nav.push('/settings/categories' as Href)}
              style={({ pressed }) => [
                styles.emptyCtaBtn,
                pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] },
              ]}
            >
              <Text style={styles.emptyCtaText}>管理分类与扩展模板 →</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.libGrid}>
            {visibleTopics.map((lib) => {
              const tone = tones[lib.color] ?? tones.teal;
              const childLibs = childLibsByParent.get(lib.slug) ?? [];
              const latest = latestByLib.get(lib.id);

              return (
                <Pressable
                  key={lib.id}
                  onPress={() => nav.push(`/library/${lib.slug}`)}
                  style={({ pressed }) => [styles.libCard, pressed && styles.libCardPressed]}
                >
                  <View style={styles.libCardTop}>
                    <View style={[styles.libIconWrap, { backgroundColor: tone.soft }]}>
                      <Text style={styles.libEmoji}>{lib.icon}</Text>
                    </View>
                    <View style={styles.countPill}>
                      <Text style={styles.countText}>{lib.entryCount} 条</Text>
                    </View>
                  </View>

                  <Text style={styles.libName} numberOfLines={1}>
                    {lib.name}
                  </Text>
                  {latest ? (
                    <View style={styles.latestPreviewWrap}>
                      <Text style={styles.latestPreviewTitle} numberOfLines={1}>
                        {latest.title}
                      </Text>
                      <Text style={styles.latestPreviewTime}>
                        {formatShortRelativeTime(latest.updatedAt)}更新
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.libDesc} numberOfLines={2}>
                      {lib.description || '还没有记录，点进去记第一条'}
                    </Text>
                  )}

                  {childLibs.length > 0 ? (
                    <View style={styles.subLibsRow}>
                      {childLibs.map((child) => (
                        <Pressable
                          key={child.id}
                          onPress={(e) => {
                            e.stopPropagation();
                            nav.push(`/library/${child.slug}`);
                          }}
                          style={({ pressed }) => [
                            styles.subLibChip,
                            { backgroundColor: tone.soft },
                            pressed && { opacity: 0.72 },
                          ]}
                        >
                          <Text
                            style={[styles.subLibChipText, { color: tone.ink }]}
                            numberOfLines={1}
                          >
                            ↳ {child.icon} {child.name} · {child.entryCount}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      <FloatingAssistantButton
        id="btn-topics-customize"
        voiceButtonId="btn-topics-customize-voice"
        label="定制"
        accessibilityLabel="AI 定制专题与分类结构"
        voiceAccessibilityLabel="语音定制专题与分类结构"
        icon="sliders"
        iconSize={15}
        onPress={() => openOmniCapture(undefined, 'text', 'topics')}
        onVoicePress={() => openOmniCapture(undefined, 'voice', 'topics')}
      />
    </View>
  );
}

const createStyles = ({ colors, isDark }: ThemeTokens) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: colors.bgCanvas,
    },
    manageBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      height: 36,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      paddingHorizontal: 13,
      borderRadius: 999,
    },
    manageBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    scroll: {
      flex: 1,
    },
    container: {
      width: '100%',
      maxWidth: 880,
      alignSelf: 'center',
      paddingHorizontal: 18,
      paddingTop: 4,
      paddingBottom: 96,
      gap: 14,
    },
    warnBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.dangerSoft,
      paddingHorizontal: 13,
      paddingVertical: 10,
      borderRadius: 12,
    },
    warnText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      color: colors.danger,
      lineHeight: 17,
    },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: colors.bgSurface,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    searchInput: {
      flex: 1,
      fontSize: 14,
      color: colors.inkPrimary,
      paddingVertical: 0,
    },
    searchResultSection: {
      backgroundColor: colors.bgSurface,
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 8,
    },
    searchHitRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderHairline,
    },
    searchHitTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.inkPrimary,
    },
    searchHitMeta: {
      fontSize: 12,
      color: colors.inkMuted,
      fontWeight: '500',
    },
    latestPreviewWrap: {
      gap: 2,
      minHeight: 34,
      justifyContent: 'center',
    },
    latestPreviewTitle: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    latestPreviewTime: {
      fontSize: 11,
      color: colors.inkMuted,
    },
    mutedTip: {
      fontSize: 13,
      color: colors.inkMuted,
    },
    sectionHeading: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    libGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      rowGap: 12,
    },
    libCard: {
      width: '48.3%',
      backgroundColor: colors.bgSurface,
      borderRadius: 20,
      padding: 15,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 9,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: isDark ? 0.18 : 0.03,
      shadowRadius: 8,
      elevation: 1,
    },
    libCardPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.985 }],
    },
    libCardTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    libIconWrap: {
      width: 42,
      height: 42,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
    },
    libEmoji: {
      fontSize: 21,
    },
    countPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: colors.bgSubtle,
    },
    countText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    libName: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.inkPrimary,
      marginTop: 2,
    },
    libDesc: {
      fontSize: 12,
      color: colors.inkMuted,
      lineHeight: 18,
      minHeight: 36,
    },
    subLibsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 2,
    },
    subLibChip: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      maxWidth: '100%',
    },
    subLibChipText: {
      fontSize: 11,
      fontWeight: '700',
    },
    emptyCard: {
      backgroundColor: colors.bgSurface,
      borderRadius: 20,
      padding: 26,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      gap: 8,
    },
    emptyIconCircle: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.brandSoft,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 2,
    },
    emptyTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    emptyDesc: {
      fontSize: 13,
      color: colors.inkMuted,
      textAlign: 'center',
      lineHeight: 19,
    },
    emptyCtaBtn: {
      marginTop: 6,
      backgroundColor: colors.brand,
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 999,
    },
    emptyCtaText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkInverse,
    },
  });
