import Feather from '@expo/vector-icons/Feather';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  LayoutAnimation,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { DynamicEntryFormModal } from '@/components/dynamic-renderer/DynamicEntryFormModal';
import { TabPageHeader } from '@/components/layout/TabPageHeader';
import { TimelineComposerBar } from '@/components/timeline/TimelineComposerBar';
import { TimelineDeleteModal } from '@/components/timeline/TimelineDeleteModal';
import { TimelineEditModal } from '@/components/timeline/TimelineEditModal';
import { TimelineOrganizeToast } from '@/components/timeline/TimelineOrganizeToast';
import { TimelinePendingBanner } from '@/components/timeline/TimelinePendingBanner';
import { TimelinePostActionSheet } from '@/components/timeline/TimelinePostActionSheet';
import { TimelinePostCard } from '@/components/timeline/TimelinePostCard';
import {
  groupTimelinePostsByDate,
  hasDistinctRawInput,
} from '@/components/timeline/timeline-utils';
import { ImagePreviewModal } from '@/components/ui/ImagePreviewModal';
import { Palette, ToneMap } from '@/constants/design-tokens';
import { useRepository, useTimelineOrganizer } from '@/context/omni-context';
import type { LibraryRecord, TimelinePostRecord, TimelinePostStatus } from '@/db/models';
import { useSafeNavigation } from '@/utils/navigation';

export default function DailyTimelineScreen() {
  const nav = useSafeNavigation();
  const { repo, libraries, revision, hasApiKey, persistWarning, dismissPersistWarning } =
    useRepository();
  const {
    organizingPostIds,
    batchOrganizing,
    batchProgress,
    lastOrganizeNotice,
    dismissOrganizeNotice,
    organizePostInBackground,
    organizeAllPendingInBackground,
  } = useTimelineOrganizer();

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLibrarySlug, setSelectedLibrarySlug] = useState<string | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<TimelinePostStatus | null>(null);
  const [expandedRawPostIds, setExpandedRawPostIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  const [actionSheetPostId, setActionSheetPostId] = useState<string | null>(null);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [deletingPostId, setDeletingPostId] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ uri: string; caption?: string } | null>(
    null
  );
  const [manualEntryLibrary, setManualEntryLibrary] = useState<LibraryRecord | null>(null);
  const [manualModalVisible, setManualModalVisible] = useState(false);

  const enabledTopLibraries = useMemo(
    () => libraries.filter((l) => l.isEnabled && l.showOnHome),
    [libraries]
  );

  const effectiveLibrarySlug = useMemo(() => {
    if (!selectedLibrarySlug) return null;
    return enabledTopLibraries.some((l) => l.slug === selectedLibrarySlug)
      ? selectedLibrarySlug
      : null;
  }, [selectedLibrarySlug, enabledTopLibraries]);

  const summaryStats = useMemo(() => {
    if (!repo || revision < 0) {
      return { totalCount: 0, todayCount: 0, pendingCount: 0, failedCount: 0 };
    }
    return repo.getTimelineSummaryStats();
  }, [repo, revision]);

  const showPendingBanner =
    summaryStats.pendingCount > 0 || summaryStats.failedCount > 0 || batchOrganizing;

  const posts = useMemo(() => {
    if (!repo || revision < 0) return [];
    return repo.listTimelinePosts({
      searchQuery: searchQuery.trim() || undefined,
      librarySlug: effectiveLibrarySlug ?? undefined,
      status: selectedStatus ?? undefined,
      limit: 200,
    });
  }, [repo, revision, searchQuery, effectiveLibrarySlug, selectedStatus]);

  const dayGroups = useMemo(() => groupTimelinePostsByDate(posts), [posts]);

  const activeFilterCount =
    (searchQuery.trim() ? 1 : 0) +
    (effectiveLibrarySlug ? 1 : 0) +
    (selectedStatus ? 1 : 0);

  const actionSheetPost = useMemo(() => {
    if (!repo || !actionSheetPostId || revision < 0) return null;
    return repo.getTimelinePostById(actionSheetPostId);
  }, [repo, actionSheetPostId, revision]);

  const editingPost = useMemo(() => {
    if (!repo || !editingPostId || revision < 0) return null;
    return repo.getTimelinePostById(editingPostId);
  }, [repo, editingPostId, revision]);

  const deletingPost = useMemo(() => {
    if (!repo || !deletingPostId || revision < 0) return null;
    return repo.getTimelinePostById(deletingPostId);
  }, [repo, deletingPostId, revision]);

  const headerSubtitle = `今日 ${summaryStats.todayCount} 条 · 共 ${summaryStats.totalCount} 条日常记录`;

  const handleToggleSearch = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setSearchOpen((prev) => {
      if (prev) {
        setSearchQuery('');
      }
      return !prev;
    });
  }, []);

  const handleClearFilters = useCallback(() => {
    setSearchQuery('');
    setSelectedLibrarySlug(null);
    setSelectedStatus(null);
  }, []);

  const handleToggleRawInput = useCallback((postId: string) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedRawPostIds((prev) => {
      const next = new Set(prev);
      if (next.has(postId)) {
        next.delete(postId);
      } else {
        next.add(postId);
      }
      return next;
    });
  }, []);

  const handleSubmitQuickPost = useCallback(
    ({ text, images }: { text: string; images: string[] }) => {
      if (!repo) return;
      const trimmed = text.trim();
      if (!trimmed && images.length === 0) return;

      const postId = repo.createTimelinePost({
        rawInput: trimmed,
        narrative: trimmed || '图片记录',
        images,
        status: 'pending',
        source: 'timeline',
      });

      if (selectedLibrarySlug || searchQuery.trim()) {
        setSelectedLibrarySlug(null);
        setSearchQuery('');
        setSearchOpen(false);
      }
      if (
        selectedStatus === 'failed' ||
        selectedStatus === 'organized' ||
        selectedStatus === 'processing' ||
        (hasApiKey && selectedStatus === 'pending')
      ) {
        setSelectedStatus(null);
      }

      if (hasApiKey) {
        void organizePostInBackground(postId);
      }

      scrollRef.current?.scrollTo({ y: 0, animated: true });
    },
    [
      repo,
      hasApiKey,
      organizePostInBackground,
      selectedLibrarySlug,
      searchQuery,
      selectedStatus,
    ]
  );

  const handleOrganizeNow = useCallback(
    (postId: string) => {
      void organizePostInBackground(postId);
    },
    [organizePostInBackground]
  );

  const handleReorganize = useCallback(
    (postId: string) => {
      void organizePostInBackground(postId, { replaceExistingCreated: true });
    },
    [organizePostInBackground]
  );

  const handleOrganizeAllPending = useCallback(() => {
    void organizeAllPendingInBackground();
  }, [organizeAllPendingInBackground]);

  const handleUndoOrganizeNotice = useCallback(
    (snapshotId: string) => {
      if (!repo) return;
      try {
        repo.undoSnapshot(snapshotId);
      } catch {
        // 快照可能已撤销或已失效，安全收起提示条
      }
      dismissOrganizeNotice();
    },
    [repo, dismissOrganizeNotice]
  );

  const handleSaveEdit = useCallback(
    (
      postId: string,
      patch: { narrative: string; occurredDate: string; images: string[] }
    ) => {
      if (!repo) return;
      const existing = repo.getTimelinePostById(postId);
      const shouldSyncRaw =
        existing &&
        (existing.status === 'pending' || existing.status === 'failed') &&
        !hasDistinctRawInput(existing);
      repo.updateTimelinePost(
        postId,
        shouldSyncRaw
          ? {
              narrative: patch.narrative,
              rawInput: patch.narrative,
              occurredDate: patch.occurredDate,
              images: patch.images,
            }
          : {
              narrative: patch.narrative,
              occurredDate: patch.occurredDate,
              images: patch.images,
            }
      );
    },
    [repo]
  );

  const handleUnlinkEntry = useCallback(
    (postId: string, entryId: string) => {
      if (!repo) return;
      repo.unlinkEntryFromTimelinePost(postId, entryId);
    },
    [repo]
  );

  const handleConfirmDelete = useCallback(
    (postId: string, deleteCreatedEntries: boolean) => {
      if (!repo) return;
      repo.deleteTimelinePost(postId, { deleteCreatedEntries });
      setDeletingPostId(null);
    },
    [repo]
  );

  const handleOpenSettings = useCallback(() => {
    nav.navigate('/(tabs)/settings');
  }, [nav]);

  const handleOpenEntry = useCallback(
    (entryId: string) => {
      nav.push(`/entry/${entryId}`);
    },
    [nav]
  );

  const handleOpenEdit = useCallback((post: TimelinePostRecord) => {
    setEditingPostId(post.id);
  }, []);

  const handleOpenActionMenu = useCallback((post: TimelinePostRecord) => {
    setActionSheetPostId(post.id);
  }, []);

  const handleToggleBannerFilter = useCallback((targetStatus: 'pending' | 'failed') => {
    setSelectedLibrarySlug(null);
    setSelectedStatus((prev) => (prev === targetStatus ? null : targetStatus));
  }, []);

  const handleComposerInteract = useCallback(() => {
    if (lastOrganizeNotice) {
      dismissOrganizeNotice();
    }
  }, [lastOrganizeNotice, dismissOrganizeNotice]);

  const handleSelectManualLibrary = useCallback((lib: LibraryRecord) => {
    setManualEntryLibrary(lib);
    setManualModalVisible(true);
  }, []);

  const handlePreviewImage = useCallback((uri: string, caption?: string) => {
    setPreviewImage({ uri, caption });
  }, []);

  return (
    <KeyboardAvoidingView
      style={styles.safeArea}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <TabPageHeader
        title="日常"
        subtitle={headerSubtitle}
        right={
          <>
            {!hasApiKey && !showPendingBanner ? (
              <Pressable
                onPress={handleOpenSettings}
                style={({ pressed }) => [
                  styles.keyStatusPill,
                  pressed && { opacity: 0.75, transform: [{ scale: 0.96 }] },
                ]}
              >
                <View style={styles.statusDot} />
                <Text style={styles.keyStatusText}>连接助手</Text>
              </Pressable>
            ) : null}

            <Pressable
              id="btn-toggle-timeline-search"
              onPress={handleToggleSearch}
              accessibilityLabel={searchOpen ? '收起搜索' : '搜索日常记录'}
              style={({ pressed }) => [
                styles.iconActionBtn,
                (searchOpen || Boolean(searchQuery.trim())) && styles.iconActionBtnActive,
                pressed && { opacity: 0.75, transform: [{ scale: 0.95 }] },
              ]}
            >
              <Feather
                name={searchOpen ? 'x' : 'search'}
                size={17}
                color={
                  searchOpen || Boolean(searchQuery.trim())
                    ? Palette.brand
                    : Palette.inkSecondary
                }
              />
            </Pressable>
          </>
        }
      />

      {/* 可折叠搜索栏与轻量专题筛选条 */}
      <View style={styles.controlsOuter}>
        {searchOpen || Boolean(searchQuery.trim()) ? (
          <View style={styles.searchBar}>
            <Feather name="search" size={15} color={Palette.inkMuted} />
            <TextInput
              id="input-timeline-search"
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="搜索日常记录、日记与关联事项..."
              placeholderTextColor={Palette.inkMuted}
              autoFocus={searchOpen && !searchQuery}
              style={styles.searchInput}
            />
            {searchQuery ? (
              <Pressable hitSlop={8} onPress={() => setSearchQuery('')}>
                <Feather name="x-circle" size={15} color={Palette.inkMuted} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.filterStrip}
        >
          <Pressable
            onPress={() => {
              setSelectedLibrarySlug(null);
              setSelectedStatus(null);
            }}
            style={({ pressed }) => [
              styles.filterChip,
              !effectiveLibrarySlug && !selectedStatus && styles.filterChipActive,
              pressed && { opacity: 0.78 },
            ]}
          >
            <Text
              style={[
                styles.filterChipText,
                !effectiveLibrarySlug && !selectedStatus && styles.filterChipTextActive,
              ]}
            >
              全部
            </Text>
          </Pressable>

          {summaryStats.pendingCount > 0 || selectedStatus === 'pending' ? (
            <Pressable
              onPress={() => {
                setSelectedLibrarySlug(null);
                setSelectedStatus((prev) => (prev === 'pending' ? null : 'pending'));
              }}
              style={({ pressed }) => [
                styles.filterChip,
                styles.pendingFilterChip,
                selectedStatus === 'pending' && styles.pendingFilterChipActive,
                pressed && { opacity: 0.78 },
              ]}
            >
              <View
                style={[
                  styles.pendingFilterDot,
                  selectedStatus === 'pending' && { backgroundColor: Palette.inkInverse },
                ]}
              />
              <Text
                style={[
                  styles.pendingFilterText,
                  selectedStatus === 'pending' && { color: Palette.inkInverse },
                ]}
              >
                待整理 ({summaryStats.pendingCount})
              </Text>
            </Pressable>
          ) : null}

          {summaryStats.failedCount > 0 || selectedStatus === 'failed' ? (
            <Pressable
              onPress={() => {
                setSelectedLibrarySlug(null);
                setSelectedStatus((prev) => (prev === 'failed' ? null : 'failed'));
              }}
              style={({ pressed }) => [
                styles.filterChip,
                styles.failedFilterChip,
                selectedStatus === 'failed' && styles.failedFilterChipActive,
                pressed && { opacity: 0.78 },
              ]}
            >
              <View
                style={[
                  styles.failedFilterDot,
                  selectedStatus === 'failed' && { backgroundColor: Palette.inkInverse },
                ]}
              />
              <Text
                style={[
                  styles.failedFilterText,
                  selectedStatus === 'failed' && { color: Palette.inkInverse },
                ]}
              >
                整理失败 ({summaryStats.failedCount})
              </Text>
            </Pressable>
          ) : null}

          {enabledTopLibraries.map((lib) => {
            const active = effectiveLibrarySlug === lib.slug && !selectedStatus;
            const tone = ToneMap[lib.color] ?? ToneMap.teal;
            return (
              <Pressable
                key={lib.id}
                onPress={() => {
                  setSelectedStatus(null);
                  setSelectedLibrarySlug((prev) => (prev === lib.slug ? null : lib.slug));
                }}
                style={({ pressed }) => [
                  styles.filterChip,
                  active && { backgroundColor: tone.solid, borderColor: tone.solid },
                  pressed && { opacity: 0.78 },
                ]}
              >
                <Text style={styles.filterEmoji}>{lib.icon}</Text>
                <Text
                  style={[
                    styles.filterChipText,
                    active && { color: Palette.inkInverse },
                  ]}
                >
                  {lib.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* 按天分组的日常时间线主列表 */}
      <ScrollView
        ref={scrollRef}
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

        <TimelinePendingBanner
          pendingCount={summaryStats.pendingCount}
          failedCount={summaryStats.failedCount}
          hasApiKey={hasApiKey}
          batchOrganizing={batchOrganizing}
          batchProgress={batchProgress}
          activeFilterStatus={
            selectedStatus === 'pending' || selectedStatus === 'failed' ? selectedStatus : null
          }
          onToggleFilter={handleToggleBannerFilter}
          onOrganizeAll={handleOrganizeAllPending}
          onOpenSettings={handleOpenSettings}
        />

        {dayGroups.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconCircle}>
              <Feather
                name={activeFilterCount > 0 ? 'search' : 'feather'}
                size={22}
                color={Palette.brand}
              />
            </View>
            <Text style={styles.emptyTitle}>
              {activeFilterCount > 0 ? '没有找到匹配的日常记录' : '今天还没有写下任何记录'}
            </Text>
            <Text style={styles.emptyDesc}>
              {activeFilterCount > 0
                ? '试试切换其他专题筛选，或清空搜索关键词查看全部日常'
                : '在下方输入框随手写一句消费、读书进度、好物或心情，离线也能随时记录'}
            </Text>
            {activeFilterCount > 0 ? (
              <Pressable
                onPress={handleClearFilters}
                style={({ pressed }) => [
                  styles.emptyResetBtn,
                  pressed && { opacity: 0.82, transform: [{ scale: 0.97 }] },
                ]}
              >
                <Text style={styles.emptyResetText}>查看全部日常</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          dayGroups.map((group) => (
            <View key={group.date} style={styles.dayGroup}>
              <View style={styles.dayHeaderRow}>
                <View style={styles.dayHeadingLeft}>
                  <View style={styles.dayDot} />
                  <Text style={styles.dayHeadingText}>{group.heading}</Text>
                </View>
                <Text style={styles.dayCountText}>{group.posts.length} 条</Text>
              </View>

              <View style={styles.dayPostsList}>
                {group.posts.map((post) => (
                  <TimelinePostCard
                    key={post.id}
                    post={post}
                    isOrganizing={organizingPostIds.has(post.id)}
                    hasApiKey={hasApiKey}
                    rawInputExpanded={expandedRawPostIds.has(post.id)}
                    onToggleRawInput={handleToggleRawInput}
                    onOrganizeNow={handleOrganizeNow}
                    onOpenSettings={handleOpenSettings}
                    onEdit={handleOpenEdit}
                    onOpenActionMenu={handleOpenActionMenu}
                    onOpenEntry={handleOpenEntry}
                    onPreviewImage={handlePreviewImage}
                  />
                ))}
              </View>
            </View>
          ))
        )}
      </ScrollView>

      {/* 自动整理结果浮条（带撤销与关闭） */}
      <TimelineOrganizeToast
        notice={lastOrganizeNotice}
        onUndo={handleUndoOrganizeNotice}
        onDismiss={dismissOrganizeNotice}
      />

      {/* 常驻底部随手记录输入栏 */}
      <TimelineComposerBar
        enabledTopLibraries={enabledTopLibraries}
        hasApiKey={hasApiKey}
        onSubmitPost={handleSubmitQuickPost}
        onSelectManualLibrary={handleSelectManualLibrary}
        onPreviewImage={handlePreviewImage}
        onComposerInteract={handleComposerInteract}
      />

      {/* 动态操作菜单 */}
      <TimelinePostActionSheet
        post={actionSheetPost}
        isOrganizing={actionSheetPost ? organizingPostIds.has(actionSheetPost.id) : false}
        hasApiKey={hasApiKey}
        onClose={() => setActionSheetPostId(null)}
        onEdit={handleOpenEdit}
        onReorganize={handleReorganize}
        onDelete={(p) => setDeletingPostId(p.id)}
      />

      {/* 编辑正文、图片与日期弹窗 */}
      <TimelineEditModal
        post={editingPost}
        onClose={() => setEditingPostId(null)}
        onSave={handleSaveEdit}
        onUnlinkEntry={handleUnlinkEntry}
      />

      {/* 安全删除确认弹窗 */}
      <TimelineDeleteModal
        post={deletingPost}
        onCancel={() => setDeletingPostId(null)}
        onConfirm={handleConfirmDelete}
      />

      {/* 图片全屏预览 */}
      <ImagePreviewModal
        uri={previewImage?.uri ?? null}
        caption={previewImage?.caption}
        onClose={() => setPreviewImage(null)}
      />

      {/* 手动分类录入表单 */}
      {manualEntryLibrary ? (
        <DynamicEntryFormModal
          visible={manualModalVisible}
          library={manualEntryLibrary}
          onClose={() => setManualModalVisible(false)}
          onSaved={() => {
            setManualModalVisible(false);
            scrollRef.current?.scrollTo({ y: 0, animated: true });
          }}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Palette.bgCanvas,
  },
  keyStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: Palette.bgSurface,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Palette.warning,
  },
  keyStatusText: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.inkSecondary,
  },
  iconActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Palette.bgSurface,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconActionBtnActive: {
    backgroundColor: Palette.brandSoft,
    borderColor: '#CBE6E0',
  },
  controlsOuter: {
    width: '100%',
    maxWidth: 880,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingBottom: 8,
    gap: 10,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: Palette.bgSurface,
    borderRadius: 13,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: Palette.inkPrimary,
    paddingVertical: 0,
  },
  filterStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingRight: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: Palette.bgSurface,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
  },
  filterChipActive: {
    backgroundColor: Palette.brand,
    borderColor: Palette.brand,
  },
  filterEmoji: {
    fontSize: 12,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.inkSecondary,
  },
  filterChipTextActive: {
    color: Palette.inkInverse,
  },
  pendingFilterChip: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  pendingFilterChipActive: {
    backgroundColor: Palette.warning,
    borderColor: Palette.warning,
  },
  pendingFilterDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Palette.warning,
  },
  pendingFilterText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.warning,
  },
  failedFilterChip: {
    backgroundColor: '#FFF5F6',
    borderColor: '#FECDD3',
  },
  failedFilterChipActive: {
    backgroundColor: Palette.danger,
    borderColor: Palette.danger,
  },
  failedFilterDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Palette.danger,
  },
  failedFilterText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.danger,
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
    paddingBottom: 24,
    gap: 18,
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
  dayGroup: {
    gap: 10,
  },
  dayHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  dayHeadingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  dayDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: Palette.brand,
  },
  dayHeadingText: {
    fontSize: 14,
    fontWeight: '800',
    color: Palette.inkPrimary,
    letterSpacing: -0.2,
  },
  dayCountText: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.inkMuted,
  },
  dayPostsList: {
    gap: 10,
  },
  emptyCard: {
    backgroundColor: Palette.bgSurface,
    borderRadius: 20,
    paddingHorizontal: 24,
    paddingVertical: 32,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
  },
  emptyIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: Palette.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Palette.inkPrimary,
  },
  emptyDesc: {
    fontSize: 13,
    lineHeight: 20,
    color: Palette.inkMuted,
    textAlign: 'center',
    maxWidth: 320,
  },
  emptyResetBtn: {
    marginTop: 8,
    backgroundColor: Palette.brand,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 999,
  },
  emptyResetText: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.inkInverse,
  },
});
