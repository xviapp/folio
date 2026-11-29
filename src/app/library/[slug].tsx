import Feather from '@expo/vector-icons/Feather';
import { type Href, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  Animated,
  FlatList,
  LayoutAnimation,
  Pressable,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SqlWidgetCard } from '@/components/charts/SqlWidgetCard';
import { DynamicEntryFormModal } from '@/components/dynamic-renderer/DynamicEntryFormModal';
import {
  DynamicCalendarView,
  DynamicCardEmptyState,
  DynamicEntryCard,
  DynamicGalleryView,
} from '@/components/dynamic-renderer/DynamicViews';
import { SchemaEditorModal } from '@/components/dynamic-renderer/SchemaEditorModal';
import { LibraryRemindersModal } from '@/components/reminders/LibraryRemindersModal';
import { ReminderNudgeBar } from '@/components/reminders/ReminderNudgeBar';
import { ContentTransitionView } from '@/components/ui/ContentTransitionView';
import { FloatingAssistantButton } from '@/components/ui/FloatingAssistantButton';
import {
  type SegmentedTabOption,
  SlidingSegmentedBar,
} from '@/components/ui/SlidingSegmentedBar';
import type { ThemeTokens, TonePaletteMap } from '@/constants/design-tokens';
import { VIEW_TYPE_META } from '@/constants/schema-meta';
import {
  readAtRevision,
  useOmniModalActions,
  useRepository,
  useWidgetRevision,
} from '@/context/omni-context';
import { useReminders } from '@/context/reminder-context';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { HydratedEntry, LibraryViewRecord } from '@/db/models';
import {
  filterAndSortLibraryEntries,
  type LibraryFilterSelection,
  type LibrarySortModeId,
} from '@/engine/library-view-rules';
import type { EvaluatedReminderView } from '@/engine/reminder-engine';
import { useSwipeablePager } from '@/hooks/useSwipeablePager';
import type {
  CalendarViewConfig,
  CardViewConfig,
  GalleryViewConfig,
} from '@/schema/view-dsl';
import { useSafeNavigation } from '@/utils/navigation';

function CardSeparator() {
  return <View style={{ height: 10 }} />;
}

function LibraryStatsTabPage({
  librarySlug,
  tone,
  shouldLoad,
  paused,
  bottomInset,
  pageStyle,
  onOpenCustomize,
}: {
  librarySlug: string;
  tone: TonePaletteMap['teal'];
  shouldLoad: boolean;
  paused: boolean;
  bottomInset: number;
  pageStyle: StyleProp<ViewStyle>;
  onOpenCustomize: () => void;
}) {
  const { repo } = useRepository();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const widgetRevision = useWidgetRevision();
  const [manageMode, setManageMode] = useState(false);

  const designedStatsWidgets = useMemo(
    () =>
      shouldLoad
        ? readAtRevision(repo, widgetRevision, (r) => r.listWidgetsForLibrary(librarySlug), [])
        : [],
    [repo, widgetRevision, librarySlug, shouldLoad]
  );

  const effectiveManageMode = manageMode && designedStatsWidgets.length > 0;

  return (
    <ScrollView
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
      style={pageStyle}
      contentContainerStyle={[styles.pageContent, { paddingBottom: 88 + bottomInset }]}
    >
      {designedStatsWidgets.length === 0 ? (
        <View style={styles.emptyStatsCard}>
          <View style={[styles.emptyStatsIcon, { backgroundColor: tone.soft }]}>
            <Feather name="bar-chart-2" size={20} color={tone.solid} />
          </View>
          <Text style={styles.emptyStatsDesc}>
            告诉助手你想看的指标或图表，生成后展示在这里
          </Text>
          <Pressable
            onPress={onOpenCustomize}
            style={({ pressed }) => [
              styles.emptyStatsBtn,
              { backgroundColor: tone.solid },
              pressed && styles.pressedScale,
            ]}
          >
            <Text style={styles.emptyStatsBtnText}>去定制统计</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.statsWrap}>
          <View style={styles.statsActionBar}>
            <Text style={styles.statsHintText} numberOfLines={1}>
              {effectiveManageMode
                ? '点击删除图标移除图表，点 ★ 同步到总览'
                : `共 ${designedStatsWidgets.length} 项统计 · 点 ★ 可加入总览`}
            </Text>
            <Pressable
              onPress={() => setManageMode((m) => !m)}
              style={({ pressed }) => [
                styles.statsManageBtn,
                effectiveManageMode && styles.statsManageBtnActive,
                pressed && styles.pressedScale,
              ]}
              accessibilityLabel={effectiveManageMode ? '完成编辑图表' : '编辑图表'}
            >
              <Feather
                name={effectiveManageMode ? 'check' : 'edit-2'}
                size={12}
                color={effectiveManageMode ? colors.inkInverse : colors.inkSecondary}
              />
              <Text
                style={[
                  styles.statsManageBtnText,
                  effectiveManageMode && styles.statsManageBtnTextActive,
                ]}
              >
                {effectiveManageMode ? '完成' : '编辑'}
              </Text>
            </Pressable>
          </View>

          {designedStatsWidgets.some((w) => w.chartType === 'kpi_number') ? (
            <View style={styles.kpiRow}>
              {designedStatsWidgets
                .filter((w) => w.chartType === 'kpi_number')
                .map((w) => (
                  <SqlWidgetCard
                    key={w.id}
                    widget={w}
                    compact
                    paused={paused}
                    manageMode={effectiveManageMode}
                    pinnedOverview={w.pinnedOverview}
                    onToggleOverview={(id, next) => repo?.setWidgetPinnedOverview(id, next)}
                    onDelete={(id) => repo?.deleteDashboardWidget(id)}
                  />
                ))}
            </View>
          ) : null}
          {designedStatsWidgets
            .filter((w) => w.chartType !== 'kpi_number')
            .map((w) => (
              <SqlWidgetCard
                key={w.id}
                widget={w}
                paused={paused}
                manageMode={effectiveManageMode}
                pinnedOverview={w.pinnedOverview}
                onToggleOverview={(id, next) => repo?.setWidgetPinnedOverview(id, next)}
                onDelete={(id) => repo?.deleteDashboardWidget(id)}
              />
            ))}
        </View>
      )}
    </ScrollView>
  );
}

export default function LibraryWorkspaceScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const nav = useSafeNavigation();
  const insets = useSafeAreaInsets();
  const { repo, revision } = useRepository();
  const { openOmniCapture } = useOmniModalActions();
  const { rules, activeNudges, dismissRuleForPeriod } = useReminders();
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);

  const slugStr = slug ? String(slug) : '';
  const [activeTabIndex, setActiveTabIndex] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<LibraryFilterSelection | null>(null);
  const [sortMode, setSortMode] = useState<LibrarySortModeId>('view_default');
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [entryModalLibSlug, setEntryModalLibSlug] = useState<string | null>(null);
  const [remindersModalOpen, setRemindersModalOpen] = useState(false);
  const [schemaModalOpen, setSchemaModalOpen] = useState(false);
  const [schemaParentSlug, setSchemaParentSlug] = useState<string | null>(null);

  const library = useMemo(
    () =>
      slugStr ? readAtRevision(repo, revision, (r) => r.getLibraryBySlug(slugStr), null) : null,
    [repo, revision, slugStr]
  );

  const fieldMap = useMemo(
    () => new Map((library?.fields ?? []).map((f) => [f.key, f])),
    [library]
  );

  // 直接由独立 library_views 表驱动本分类按需展现的视图列表
  const activeViews: LibraryViewRecord[] = useMemo(() => library?.viewList ?? [], [library]);

  const safeTabIndex = Math.min(activeTabIndex, Math.max(0, activeViews.length - 1));
  const currentView = activeViews[safeTabIndex];
  const hasMultipleViews = activeViews.length > 1;
  const statsViewIdx = activeViews.findIndex((v) => v.viewType === 'stats');

  const {
    pagerRef,
    pagerScrollX,
    effectiveWidth,
    selectPage,
    jumpToPage,
    handlePagerLayout,
    handlePagerMomentumEnd,
    onPagerScroll,
  } = useSwipeablePager({
    pageCount: activeViews.length,
    activeIndex: safeTabIndex,
    onIndexChange: setActiveTabIndex,
    enabled: hasMultipleViews,
  });

  const segmentedItems: SegmentedTabOption[] = useMemo(
    () =>
      activeViews.map((v) => ({
        key: v.id,
        label: v.name,
        icon: VIEW_TYPE_META[v.viewType]?.icon ?? 'list',
      })),
    [activeViews]
  );

  const rawEntries = useMemo(
    () =>
      library
        ? readAtRevision(
            repo,
            revision,
            (r) => r.listHydratedEntries(library.slug, searchText),
            []
          )
        : [],
    [repo, revision, library, searchText]
  );

  const activeCardConfig = useMemo(
    () =>
      currentView?.viewType === 'card'
        ? (currentView.config as Partial<CardViewConfig>)
        : undefined,
    [currentView]
  );

  const {
    entries,
    primaryFilterField,
    activeFilterValue,
    sortOptions: availableSortModes,
    activeSort: activeSortInfo,
  } = useMemo(() => {
    if (!library) {
      return {
        entries: [] as HydratedEntry[],
        primaryFilterField: null,
        activeFilterValue: '',
        sortOptions: [],
        activeSort: {
          id: 'updated_desc' as LibrarySortModeId,
          label: '最新更新',
          direction: 'desc' as const,
          isDefault: true,
        },
      };
    }
    return filterAndSortLibraryEntries({
      entries: rawEntries,
      library,
      cardConfig: activeCardConfig,
      selectedFilter,
      sortMode,
    });
  }, [rawEntries, library, activeCardConfig, selectedFilter, sortMode]);

  const rootParent = useMemo(
    () =>
      library
        ? library.parentLibrarySlug
          ? readAtRevision(
              repo,
              revision,
              (r) => r.getLibraryBySlug(library.parentLibrarySlug!),
              null
            )
          : library
        : null,
    [repo, revision, library]
  );

  const childLibraries = useMemo(
    () =>
      rootParent
        ? readAtRevision(
            repo,
            revision,
            (r) =>
              r
                .listChildLibraries(rootParent.slug)
                .filter((child) => child.isEnabled || child.slug === library?.slug),
            []
          )
        : [],
    [repo, revision, rootParent, library?.slug]
  );

  const familyLibraries = useMemo(
    () => (rootParent && childLibraries.length > 0 ? [rootParent, ...childLibraries] : []),
    [rootParent, childLibraries]
  );

  const workspaceChildLibs = useMemo(
    () => (library && !library.parentLibrarySlug ? childLibraries : []),
    [library, childLibraries]
  );

  const scopedRuleSlugSet = useMemo(() => {
    if (!library) return new Set<string>();
    return new Set([library.slug, ...workspaceChildLibs.map((c) => c.slug)]);
  }, [library, workspaceChildLibs]);

  const scopedRules = useMemo(
    () => rules.filter((r) => r.librarySlug !== null && scopedRuleSlugSet.has(r.librarySlug)),
    [rules, scopedRuleSlugSet]
  );

  const scopedNudges = useMemo(
    () =>
      activeNudges.filter(
        (v) => v.rule.librarySlug !== null && scopedRuleSlugSet.has(v.rule.librarySlug)
      ),
    [activeNudges, scopedRuleSlugSet]
  );

  const hasEnabledReminder = useMemo(
    () => scopedRules.some((r) => r.isEnabled),
    [scopedRules]
  );

  const entryModalLibrary = useMemo(() => {
    if (!entryModalLibSlug || !library || entryModalLibSlug === library.slug) {
      return library;
    }
    return workspaceChildLibs.find((c) => c.slug === entryModalLibSlug) ?? library;
  }, [entryModalLibSlug, library, workspaceChildLibs]);

  const handleReminderAction = useCallback((item: EvaluatedReminderView) => {
    setEntryModalLibSlug(item.rule.librarySlug);
    setEntryModalOpen(true);
  }, []);

  const shouldLoadStats = statsViewIdx >= 0 && Math.abs(safeTabIndex - statsViewIdx) <= 1;

  const handleSwitchFamilyLibrary = useCallback(
    (targetSlug: string) => {
      setSearchText('');
      setSearchOpen(false);
      setSelectedFilter(null);
      setSortMode('view_default');
      setActiveTabIndex(0);
      jumpToPage(0);
      nav.setParams({ slug: targetSlug });
    },
    [nav, jumpToPage]
  );

  const toggleSearch = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    if (searchOpen && searchText) {
      setSearchText('');
    }
    setSearchOpen((v) => !v);
  };

  const cycleSortMode = () => {
    const idx = availableSortModes.findIndex((m) => m.id === activeSortInfo.id);
    const next = availableSortModes[(idx + 1) % availableSortModes.length];
    if (next) setSortMode(next.id);
  };

  if (!library) {
    return (
      <View style={[styles.safeArea, { paddingTop: insets.top }]}>
        <View style={styles.notFoundBox}>
          <Text style={styles.notFoundTitle}>找不到该分类</Text>
          <Pressable
            onPress={() => nav.replace('/(tabs)/topics' as Href)}
            style={({ pressed }) => [styles.backHomeBtn, pressed && styles.pressedSoft]}
          >
            <Text style={styles.backHomeText}>返回专题</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const tone = tones[library.color] ?? tones.teal;
  const showFilterSortBar =
    Boolean(primaryFilterField?.options?.length) || rawEntries.length > 1;
  const isCurrentStats = currentView?.viewType === 'stats';
  const hasActiveFilter = Boolean(selectedFilter) || Boolean(searchText.trim());
  const isFilteredEmpty =
    entries.length === 0 &&
    (rawEntries.length > 0 || (library.entryCount > 0 && hasActiveFilter));
  const nonStatsBottomPad = Math.max(insets.bottom, 24) + 12;

  const handleClearFilters = () => {
    setSelectedFilter(null);
    setSearchText('');
  };

  const renderEmptyFilterCard = () => (
    <View style={styles.emptyFilterCard}>
      <Feather name="filter" size={18} color={colors.inkMuted} />
      <Text style={styles.emptyFilterTitle}>没有符合条件的记录</Text>
      <Pressable
        onPress={handleClearFilters}
        style={({ pressed }) => [
          styles.clearFilterBtn,
          { backgroundColor: tone.soft },
          pressed && styles.pressedScale,
        ]}
      >
        <Text style={[styles.clearFilterBtnText, { color: tone.ink }]}>清空筛选</Text>
      </Pressable>
    </View>
  );

  const renderFilterSortBar = () => {
    if (!showFilterSortBar) return null;
    return (
      <View style={styles.filterSortRow}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterChipsScroll}
          style={{ flex: 1 }}
        >
          {primaryFilterField?.options?.length ? (
            <>
              <Pressable
                onPress={() => setSelectedFilter(null)}
                style={({ pressed }) => [
                  styles.filterChip,
                  !activeFilterValue && { backgroundColor: tone.soft, borderColor: tone.solid },
                  pressed && styles.pressedSoft,
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    !activeFilterValue && { color: tone.ink, fontWeight: '700' },
                  ]}
                >
                  全部 ({rawEntries.length})
                </Text>
              </Pressable>
              {primaryFilterField.options.map((opt) => {
                const active = activeFilterValue === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() =>
                      setSelectedFilter(
                        active ? null : { fieldKey: primaryFilterField.key, value: opt.value }
                      )
                    }
                    style={({ pressed }) => [
                      styles.filterChip,
                      active && { backgroundColor: tone.soft, borderColor: tone.solid },
                      pressed && styles.pressedSoft,
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        active && { color: tone.ink, fontWeight: '700' },
                      ]}
                    >
                      {opt.value}
                    </Text>
                  </Pressable>
                );
              })}
            </>
          ) : (
            <Text style={styles.filterCountHint}>共 {entries.length} 条记录</Text>
          )}
        </ScrollView>

        {availableSortModes.length > 1 ? (
          <Pressable
            onPress={cycleSortMode}
            style={({ pressed }) => [
              styles.sortPillBtn,
              !activeSortInfo.isDefault && {
                borderColor: tone.solid,
                backgroundColor: tone.soft,
              },
              pressed && styles.pressedScale,
            ]}
          >
            <Feather
              name={activeSortInfo.direction === 'asc' ? 'arrow-up' : 'arrow-down'}
              size={12}
              color={!activeSortInfo.isDefault ? tone.ink : colors.inkSecondary}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.sortPillText,
                !activeSortInfo.isDefault && { color: tone.ink },
              ]}
            >
              {activeSortInfo.label}
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  const renderViewPage = (view: LibraryViewRecord, viewIndex: number, fullWidth?: number) => {
    const pageStyle = fullWidth ? { width: fullWidth } : styles.singlePage;

    if (view.viewType === 'card') {
      const cardCfg = view.config as Partial<CardViewConfig>;
      return (
        <FlatList<HydratedEntry>
          key={view.id}
          data={entries}
          keyExtractor={(item) => item.id}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          initialNumToRender={12}
          maxToRenderPerBatch={10}
          windowSize={7}
          style={pageStyle}
          contentContainerStyle={[styles.pageContent, { paddingBottom: nonStatsBottomPad }]}
          ItemSeparatorComponent={CardSeparator}
          ListHeaderComponent={renderFilterSortBar}
          ListHeaderComponentStyle={showFilterSortBar ? { marginBottom: 8 } : undefined}
          ListEmptyComponent={isFilteredEmpty ? renderEmptyFilterCard : DynamicCardEmptyState}
          renderItem={({ item }) => (
            <DynamicEntryCard
              library={library}
              entry={item}
              fieldMap={fieldMap}
              cardConfig={cardCfg}
              onSelectEntry={(id) => nav.push(`/entry/${id}`)}
              onSelectEntryRelations={(id) =>
                nav.push({ pathname: '/entry/[id]', params: { id, tab: 'relations' } })
              }
            />
          )}
        />
      );
    }

    if (view.viewType === 'gallery') {
      const galleryCfg = view.config as Partial<GalleryViewConfig>;
      return (
        <ScrollView
          key={view.id}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          style={pageStyle}
          contentContainerStyle={[styles.pageContent, { paddingBottom: nonStatsBottomPad }]}
        >
          {renderFilterSortBar()}
          {isFilteredEmpty ? (
            renderEmptyFilterCard()
          ) : (
            <DynamicGalleryView
              library={library}
              entries={entries}
              galleryConfig={galleryCfg}
              onSelectEntry={(id) => nav.push(`/entry/${id}`)}
            />
          )}
        </ScrollView>
      );
    }

    if (view.viewType === 'calendar') {
      const calendarCfg = view.config as Partial<CalendarViewConfig>;
      return (
        <ScrollView
          key={view.id}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          style={pageStyle}
          contentContainerStyle={[styles.pageContent, { paddingBottom: nonStatsBottomPad }]}
        >
          <DynamicCalendarView
            library={library}
            entries={entries}
            calendarConfig={calendarCfg}
            onSelectEntry={(id) => nav.push(`/entry/${id}`)}
          />
        </ScrollView>
      );
    }

    return (
      <LibraryStatsTabPage
        key={view.id}
        librarySlug={library.slug}
        tone={tone}
        shouldLoad={shouldLoadStats}
        paused={safeTabIndex !== viewIndex}
        bottomInset={insets.bottom}
        pageStyle={pageStyle}
        onOpenCustomize={() => openOmniCapture(library.slug, 'text', 'stats')}
      />
    );
  };

  return (
    <View style={styles.safeArea}>
      <View style={[styles.topNavOuter, { paddingTop: insets.top }]}>
        <View style={styles.topNav}>
          <Pressable
            onPress={nav.back}
            hitSlop={6}
            style={({ pressed }) => [styles.iconCircle, pressed && styles.pressedScale]}
            accessibilityLabel="返回"
          >
            <Feather name="arrow-left" size={19} color={colors.inkPrimary} />
          </Pressable>

          <View style={styles.titleCenter}>
            <Text style={styles.navTitle} numberOfLines={1}>
              {library.icon} {library.name}
            </Text>
            <Text style={styles.navMeta}>
              {library.parentLibrarySlug && rootParent
                ? `${rootParent.name} · ${entries.length} 条记录`
                : `${entries.length} 条记录`}
            </Text>
          </View>

          <Pressable
            onPress={toggleSearch}
            hitSlop={6}
            style={({ pressed }) => [
              styles.iconCircle,
              (searchOpen || Boolean(searchText)) && { backgroundColor: tone.soft },
              pressed && styles.pressedScale,
            ]}
            accessibilityLabel="搜索本分类"
          >
            <Feather
              name="search"
              size={17}
              color={searchOpen || searchText ? tone.solid : colors.inkPrimary}
            />
            {searchText && !searchOpen ? (
              <View style={[styles.searchActiveDot, { backgroundColor: tone.solid }]} />
            ) : null}
          </Pressable>

          <Pressable
            id="btn-library-reminders"
            onPress={() => setRemindersModalOpen(true)}
            hitSlop={6}
            style={({ pressed }) => [
              styles.iconCircle,
              hasEnabledReminder && { backgroundColor: tone.soft },
              pressed && styles.pressedScale,
            ]}
            accessibilityLabel={`配置 ${library.name} 定期提醒`}
          >
            <Feather
              name="bell"
              size={16}
              color={hasEnabledReminder ? tone.solid : colors.inkPrimary}
            />
            {hasEnabledReminder ? (
              <View style={[styles.searchActiveDot, { backgroundColor: tone.solid }]} />
            ) : null}
          </Pressable>

          <Pressable
            id="btn-library-configure-schema"
            onPress={() => {
              setSchemaParentSlug(null);
              setSchemaModalOpen(true);
            }}
            hitSlop={6}
            style={({ pressed }) => [styles.iconCircle, pressed && styles.pressedScale]}
            accessibilityLabel={`配置 ${library.name} 字段与视图`}
          >
            <Feather name="sliders" size={16} color={colors.inkPrimary} />
          </Pressable>

          <Pressable
            onPress={() => {
              setEntryModalLibSlug(null);
              setEntryModalOpen(true);
            }}
            style={({ pressed }) => [
              styles.addBtn,
              { backgroundColor: tone.solid },
              pressed && styles.pressedScale,
            ]}
          >
            <Feather name="plus" size={16} color={colors.inkInverse} />
            <Text style={styles.addBtnText}>记一条</Text>
          </Pressable>
        </View>

        {searchOpen ? (
          <View style={styles.topSearchWrap}>
            <View style={styles.searchBox}>
              <Feather name="search" size={15} color={colors.inkMuted} />
              <TextInput
                value={searchText}
                onChangeText={setSearchText}
                autoFocus
                placeholder={`在「${library.name}」中搜索...`}
                placeholderTextColor={colors.inkMuted}
                style={styles.searchInput}
              />
              {searchText ? (
                <Pressable hitSlop={8} onPress={() => setSearchText('')}>
                  <Feather name="x-circle" size={16} color={colors.inkMuted} />
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>

      {familyLibraries.length > 1 || hasMultipleViews || scopedNudges.length > 0 ? (
        <View style={styles.stickyControls}>
          {scopedNudges.length > 0 ? (
            <ReminderNudgeBar
              items={scopedNudges}
              onAction={handleReminderAction}
              onDismiss={(ruleId) => void dismissRuleForPeriod(ruleId)}
            />
          ) : null}

          {familyLibraries.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.familyBar}
            >
              {familyLibraries.map((item, idx) => {
                const active = item.slug === library.slug;
                const itemTone = tones[item.color] ?? tones.teal;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      if (!active) {
                        handleSwitchFamilyLibrary(item.slug);
                      }
                    }}
                    style={({ pressed }) => [
                      styles.familyChip,
                      active && {
                        backgroundColor: itemTone.soft,
                        borderColor: itemTone.solid,
                      },
                      pressed && !active && styles.pressedSoft,
                    ]}
                  >
                    <Text
                      style={[
                        styles.familyChipText,
                        active && { color: itemTone.ink, fontWeight: '800' },
                      ]}
                    >
                      {idx > 0 ? '↳ ' : ''}
                      {item.icon} {item.name} · {item.entryCount}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {hasMultipleViews ? (
            <SlidingSegmentedBar
              items={segmentedItems}
              activeIndex={safeTabIndex}
              onSelect={selectPage}
              activeColor={tone.solid}
              scrollX={pagerScrollX}
              pageWidth={effectiveWidth}
            />
          ) : null}
        </View>
      ) : null}

      <ContentTransitionView transitionKey={library.slug} style={styles.pagerWrap}>
        {hasMultipleViews ? (
          <Animated.ScrollView
            ref={pagerRef}
            horizontal
            pagingEnabled
            nestedScrollEnabled
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onLayout={handlePagerLayout}
            onScroll={onPagerScroll}
            onMomentumScrollEnd={handlePagerMomentumEnd}
            style={styles.pager}
          >
            {activeViews.map((view, idx) => renderViewPage(view, idx, effectiveWidth))}
          </Animated.ScrollView>
        ) : currentView ? (
          renderViewPage(currentView, 0)
        ) : null}
      </ContentTransitionView>

      {isCurrentStats ? (
        <FloatingAssistantButton
          label="问数据"
          accessibilityLabel="针对本专题问数据或定制图表"
          voiceAccessibilityLabel="语音针对本专题问数据"
          icon="zap"
          iconSize={15}
          backgroundColor={tone.solid}
          bottomOffset={Math.max(insets.bottom, 16) + 8}
          onPress={() => openOmniCapture(library.slug, 'text', 'stats')}
          onVoicePress={() => openOmniCapture(library.slug, 'voice', 'stats')}
        />
      ) : null}

      <DynamicEntryFormModal
        visible={entryModalOpen}
        library={entryModalLibrary ?? library}
        onClose={() => {
          setEntryModalOpen(false);
          setEntryModalLibSlug(null);
        }}
      />

      <LibraryRemindersModal
        visible={remindersModalOpen}
        fixedLibrary={library}
        childLibraries={workspaceChildLibs}
        onClose={() => setRemindersModalOpen(false)}
      />

      <SchemaEditorModal
        visible={schemaModalOpen}
        existingLibrary={schemaParentSlug ? null : library}
        defaultParentSlug={schemaParentSlug}
        onCreateSubLibrary={(parentSlug) => {
          setSchemaParentSlug(parentSlug);
          setSchemaModalOpen(true);
        }}
        onClose={() => {
          setSchemaModalOpen(false);
          setSchemaParentSlug(null);
        }}
        onSaved={(savedSlug) => {
          if (savedSlug && savedSlug !== library.slug) {
            handleSwitchFamilyLibrary(savedSlug);
          }
        }}
        onDeleted={() => {
          setSchemaModalOpen(false);
          setSchemaParentSlug(null);
          nav.replace('/(tabs)/topics' as Href);
        }}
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
    topNavOuter: {
      width: '100%',
      backgroundColor: colors.bgSurface,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderHairline,
    },
    topNav: {
      width: '100%',
      maxWidth: 880,
      alignSelf: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    topSearchWrap: {
      width: '100%',
      maxWidth: 880,
      alignSelf: 'center',
      paddingHorizontal: 16,
      paddingBottom: 10,
    },
    searchActiveDot: {
      position: 'absolute',
      top: 7,
      right: 7,
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    stickyControls: {
      width: '100%',
      maxWidth: 880,
      alignSelf: 'center',
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 6,
      gap: 8,
    },
    pagerWrap: {
      flex: 1,
    },
    pager: {
      flex: 1,
    },
    singlePage: {
      flex: 1,
    },
    pageContent: {
      width: '100%',
      maxWidth: 880,
      alignSelf: 'center',
      paddingHorizontal: 16,
      paddingTop: 8,
    },
    filterSortRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 4,
    },
    filterChipsScroll: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    filterChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    filterChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    filterCountHint: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    sortPillBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      flexShrink: 0,
    },
    sortPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkSecondary,
      maxWidth: 86,
    },
    pressedScale: {
      opacity: 0.78,
      transform: [{ scale: 0.95 }],
    },
    pressedSoft: {
      opacity: 0.72,
    },
    iconCircle: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.bgSubtle,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    titleCenter: {
      flex: 1,
    },
    navTitle: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    navMeta: {
      fontSize: 11,
      color: colors.inkMuted,
    },
    addBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 13,
      paddingVertical: 8,
      borderRadius: 999,
    },
    addBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkInverse,
    },
    familyBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 2,
    },
    familyChip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    familyChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    searchBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.bgCanvas,
      paddingHorizontal: 13,
      paddingVertical: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    searchInput: {
      flex: 1,
      fontSize: 14,
      color: colors.inkPrimary,
      paddingVertical: 0,
    },
    statsWrap: {
      gap: 12,
    },
    statsActionBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 2,
    },
    statsHintText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    statsManageBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    statsManageBtnActive: {
      backgroundColor: isDark ? colors.brand : colors.inkPrimary,
      borderColor: isDark ? colors.brand : colors.inkPrimary,
    },
    statsManageBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    statsManageBtnTextActive: {
      color: colors.inkInverse,
    },
    emptyFilterCard: {
      backgroundColor: colors.bgSurface,
      borderRadius: 16,
      padding: 26,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      gap: 10,
    },
    emptyFilterTitle: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    clearFilterBtn: {
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 999,
    },
    clearFilterBtnText: {
      fontSize: 12,
      fontWeight: '700',
    },
    emptyStatsCard: {
      backgroundColor: colors.bgSurface,
      borderRadius: 18,
      padding: 26,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      gap: 10,
    },
    emptyStatsIcon: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyStatsDesc: {
      fontSize: 13,
      color: colors.inkMuted,
      textAlign: 'center',
      lineHeight: 19,
    },
    emptyStatsBtn: {
      marginTop: 4,
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 999,
    },
    emptyStatsBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkInverse,
    },
    kpiRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      rowGap: 10,
    },
    notFoundBox: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
    },
    notFoundTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    backHomeBtn: {
      backgroundColor: colors.brand,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 12,
    },
    backHomeText: {
      color: colors.inkInverse,
      fontWeight: '700',
    },
  });
