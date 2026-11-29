import Feather from '@expo/vector-icons/Feather';
import type { Href } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { TabPageHeader } from '@/components/layout/TabPageHeader';
import { Palette, ToneMap } from '@/constants/design-tokens';
import { useRepository } from '@/context/omni-context';
import type { LibraryRecord } from '@/db/models';
import { formatShortRelativeTime } from '@/engine/date';
import { useSafeNavigation } from '@/utils/navigation';

export default function TopicsScreen() {
  const nav = useSafeNavigation();
  const { repo, libraries, revision, persistWarning, dismissPersistWarning } = useRepository();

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

  const searchHits = useMemo(() => {
    if (!repo || revision < 0 || !globalSearch.trim()) return [];
    return repo.searchEntrySummaries(globalSearch, 30);
  }, [repo, revision, globalSearch]);

  const latestByLib = useMemo(() => {
    if (!repo || revision < 0) return new Map<string, { title: string; updatedAt: number }>();
    return repo.listLatestEntryByLibrary();
  }, [repo, revision]);

  return (
    <View style={styles.safeArea}>
      <TabPageHeader
        title="专题"
        subtitle={`${visibleTopics.length} 个日常分类 · 共 ${totalEntryCount} 条记录`}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        {persistWarning ? (
          <View style={styles.warnBanner}>
            <Feather name="alert-triangle" size={15} color={Palette.danger} />
            <Text style={styles.warnText}>{persistWarning}</Text>
            <Pressable hitSlop={8} onPress={dismissPersistWarning}>
              <Feather name="x" size={15} color={Palette.danger} />
            </Pressable>
          </View>
        ) : null}

        {/* 跨专题搜索 */}
        <View style={styles.searchBar}>
          <Feather name="search" size={16} color={Palette.inkMuted} />
          <TextInput
            id="input-topics-search"
            value={globalSearch}
            onChangeText={setGlobalSearch}
            placeholder="搜索全部记录与笔记..."
            placeholderTextColor={Palette.inkMuted}
            style={styles.searchInput}
          />
          {globalSearch ? (
            <Pressable hitSlop={8} onPress={() => setGlobalSearch('')}>
              <Feather name="x-circle" size={16} color={Palette.inkMuted} />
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
                  <Feather name="chevron-right" size={15} color={Palette.inkMuted} />
                </Pressable>
              ))
            )}
          </View>
        ) : null}

        {/* 专题网格 */}
        <View style={styles.sectionRow}>
          <Text style={styles.sectionHeading}>我的专题</Text>
        </View>

        {visibleTopics.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconCircle}>
              <Feather name="grid" size={20} color={Palette.brand} />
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
          <>
            <View style={styles.libGrid}>
              {visibleTopics.map((lib) => {
                const tone = ToneMap[lib.color] ?? ToneMap.teal;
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

            <Pressable
              onPress={() => nav.push('/settings/categories' as Href)}
              style={({ pressed }) => [styles.settingsFooterLink, pressed && { opacity: 0.68 }]}
            >
              <Feather name="layers" size={13} color={Palette.inkMuted} />
              <Text style={styles.settingsFooterText}>管理分类与扩展模板 →</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Palette.bgCanvas,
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
    paddingBottom: 32,
    gap: 16,
  },
  warnBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Palette.dangerSoft,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 12,
  },
  warnText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: Palette.danger,
    lineHeight: 17,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Palette.bgSurface,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: Palette.inkPrimary,
    paddingVertical: 0,
  },
  searchResultSection: {
    backgroundColor: Palette.bgSurface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    gap: 8,
  },
  searchHitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: Palette.borderHairline,
  },
  searchHitTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: Palette.inkPrimary,
  },
  searchHitMeta: {
    fontSize: 12,
    color: Palette.inkMuted,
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
    color: Palette.inkSecondary,
  },
  latestPreviewTime: {
    fontSize: 11,
    color: Palette.inkMuted,
  },
  mutedTip: {
    fontSize: 13,
    color: Palette.inkMuted,
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  sectionHeading: {
    fontSize: 16,
    fontWeight: '800',
    color: Palette.inkPrimary,
  },
  libGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12,
  },
  libCard: {
    width: '48.3%',
    backgroundColor: Palette.bgSurface,
    borderRadius: 20,
    padding: 15,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    gap: 9,
    shadowColor: '#181A19',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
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
    backgroundColor: Palette.bgSubtle,
  },
  countText: {
    fontSize: 11,
    fontWeight: '700',
    color: Palette.inkSecondary,
  },
  libName: {
    fontSize: 16,
    fontWeight: '700',
    color: Palette.inkPrimary,
    marginTop: 2,
  },
  libDesc: {
    fontSize: 12,
    color: Palette.inkMuted,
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
    backgroundColor: Palette.bgSurface,
    borderRadius: 20,
    padding: 26,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    alignItems: 'center',
    gap: 8,
  },
  emptyIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Palette.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Palette.inkPrimary,
  },
  emptyDesc: {
    fontSize: 13,
    color: Palette.inkMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyCtaBtn: {
    marginTop: 6,
    backgroundColor: Palette.brand,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
  },
  emptyCtaText: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.inkInverse,
  },
  settingsFooterLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    marginTop: 2,
  },
  settingsFooterText: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.inkMuted,
  },
});
