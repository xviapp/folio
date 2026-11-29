import Feather from '@expo/vector-icons/Feather';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
import {
  type TimelineComposerInitialAction,
  TimelineComposerModal,
} from '@/components/timeline/TimelineComposerModal';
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
import { Palette } from '@/constants/design-tokens';
import { useRepository, useTimelineOrganizer } from '@/context/omni-context';
import type { LibraryRecord, TimelinePostRecord } from '@/db/models';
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
  const manualModalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<'pending' | 'failed' | null>(null);
  const [expandedRawPostIds, setExpandedRawPostIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  const [composerVisible, setComposerVisible] = useState(false);
  const [composerInitialAction, setComposerInitialAction] =
    useState<TimelineComposerInitialAction>('text');
  const [hasComposerDraft, setHasComposerDraft] = useState(false);
  const [actionSheetPostId, setActionSheetPostId] = useState<string | null>(null);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [deletingPostId, setDeletingPostId] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ uri: string; caption?: string } | null>(
    null
  );
  const [manualEntryLibrary, setManualEntryLibrary] = useState<LibraryRecord | null>(null);
  const [manualModalVisible, setManualModalVisible] = useState(false);

  useEffect(() => {
    return () => {
      if (manualModalTimerRef.current) {
        clearTimeout(manualModalTimerRef.current);
      }
    };
  }, []);

  const enabledTopLibraries = useMemo(
    () => libraries.filter((l) => l.isEnabled && l.showOnHome),
    [libraries]
  );

  const summaryStats = useMemo(() => {
    if (!repo || revision < 0) {
      return { totalCount: 0, todayCount: 0, pendingCount: 0, failedCount: 0 };
    }
    return repo.getTimelineSummaryStats();
  }, [repo, revision]);

  const effectiveStatus = useMemo<'pending' | 'failed' | null>(() => {
    if (selectedStatus === 'pending' && summaryStats.pendingCount > 0) return 'pending';
    if (selectedStatus === 'failed' && summaryStats.failedCount > 0) return 'failed';
    return null;
  }, [selectedStatus, summaryStats.pendingCount, summaryStats.failedCount]);

  const showPendingBanner =
    summaryStats.pendingCount > 0 || summaryStats.failedCount > 0 || batchOrganizing;

  const posts = useMemo(() => {
    if (!repo || revision < 0) return [];
    return repo.listTimelinePosts({
      searchQuery: searchQuery.trim() || undefined,
      status: effectiveStatus ?? undefined,
      limit: 200,
    });
  }, [repo, revision, searchQuery, effectiveStatus]);

  const dayGroups = useMemo(() => groupTimelinePostsByDate(posts), [posts]);

  const activeFilterCount = (searchQuery.trim() ? 1 : 0) + (effectiveStatus ? 1 : 0);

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

      if (searchQuery.trim()) {
        setSearchQuery('');
        setSearchOpen(false);
      }
      if (
        !effectiveStatus ||
        selectedStatus === 'failed' ||
        (hasApiKey && selectedStatus === 'pending')
      ) {
        setSelectedStatus(null);
      }

      if (hasApiKey) {
        void organizePostInBackground(postId);
      }

      scrollRef.current?.scrollTo({ y: 0, animated: true });
    },
    [repo, hasApiKey, organizePostInBackground, searchQuery, effectiveStatus, selectedStatus]
  );

  const handleOrganizeNow = useCallback(
    (postId: string) => {
      if (!effectiveStatus) setSelectedStatus(null);
      void organizePostInBackground(postId);
    },
    [effectiveStatus, organizePostInBackground]
  );

  const handleReorganize = useCallback(
    (postId: string) => {
      if (!effectiveStatus) setSelectedStatus(null);
      void organizePostInBackground(postId, { replaceExistingCreated: true });
    },
    [effectiveStatus, organizePostInBackground]
  );

  const handleOrganizeAllPending = useCallback(() => {
    if (!effectiveStatus) setSelectedStatus(null);
    void organizeAllPendingInBackground();
  }, [effectiveStatus, organizeAllPendingInBackground]);

  const handleUndoOrganizeNotice = useCallback(
    (snapshotId: string) => {
      if (!repo) return;
      if (!effectiveStatus) setSelectedStatus(null);
      try {
        repo.undoSnapshot(snapshotId);
      } catch {
        // 快照可能已撤销或已失效，安全收起提示条
      }
      dismissOrganizeNotice();
    },
    [repo, effectiveStatus, dismissOrganizeNotice]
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

  const handleToggleBannerFilter = useCallback(
    (targetStatus: 'pending' | 'failed') => {
      setSelectedStatus(effectiveStatus === targetStatus ? null : targetStatus);
    },
    [effectiveStatus]
  );

  const handleOpenComposer = useCallback(
    (initialAction: TimelineComposerInitialAction = 'text') => {
      if (lastOrganizeNotice) {
        dismissOrganizeNotice();
      }
      setComposerInitialAction(initialAction);
      setComposerVisible(true);
    },
    [lastOrganizeNotice, dismissOrganizeNotice]
  );

  const handleCloseComposer = useCallback(() => {
    setComposerVisible(false);
  }, []);

  const handleSelectManualLibrary = useCallback((lib: LibraryRecord) => {
    if (manualModalTimerRef.current) {
      clearTimeout(manualModalTimerRef.current);
    }
    setManualEntryLibrary(lib);
    manualModalTimerRef.current = setTimeout(() => {
      setManualModalVisible(true);
    }, 220);
  }, []);

  const handlePreviewImage = useCallback((uri: string, caption?: string) => {
    setPreviewImage({ uri, caption });
  }, []);

  return (
    <View style={styles.safeArea}>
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

      {/* 可折叠搜索栏 */}
      {searchOpen || Boolean(searchQuery.trim()) ? (
        <View style={styles.controlsOuter}>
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
        </View>
      ) : null}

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
          activeFilterStatus={effectiveStatus}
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
                ? '试试更换搜索关键词，或重置筛选查看全部日常'
                : '点右下角「记一笔」随手写一句消费、读书进度、好物或心情，离线也能随时记录'}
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
            ) : (
              <Pressable
                onPress={() => handleOpenComposer('text')}
                style={({ pressed }) => [
                  styles.emptyResetBtn,
                  pressed && { opacity: 0.82, transform: [{ scale: 0.97 }] },
                ]}
              >
                <Text style={styles.emptyResetText}>记一条日常</Text>
              </Pressable>
            )}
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

      {/* 自动整理结果浮条（浮于悬浮按钮上方，带撤销与关闭） */}
      <View pointerEvents="box-none" style={styles.toastFloatWrap}>
        <TimelineOrganizeToast
          notice={lastOrganizeNotice}
          onUndo={handleUndoOrganizeNotice}
          onDismiss={dismissOrganizeNotice}
        />
      </View>

      {/* 右下角胶囊悬浮入口（记一笔 + 快捷语音） */}
      <View pointerEvents="box-none" style={styles.fabDockOuter}>
        <View pointerEvents="box-none" style={styles.fabDockInner}>
          <View style={styles.fabPillShadow}>
            <View style={styles.fabPill}>
              <Pressable
                id="btn-open-timeline-composer"
                onPress={() => handleOpenComposer('text')}
                accessibilityRole="button"
                accessibilityLabel={hasComposerDraft ? '继续编辑日常草稿' : '记一条日常'}
                style={({ pressed }) => [
                  styles.fabPrimaryAction,
                  Platform.OS === 'web' && styles.fabPrimaryActionSolo,
                  pressed && styles.fabActionPressed,
                ]}
              >
                <View style={styles.fabIconWrap}>
                  <Feather name="edit-3" size={15} color={Palette.inkInverse} />
                  {hasComposerDraft ? <View style={styles.fabDraftDot} /> : null}
                </View>
                <Text style={styles.fabPrimaryText}>
                  {hasComposerDraft ? '继续写' : '记一笔'}
                </Text>
              </Pressable>

              {Platform.OS !== 'web' ? (
                <>
                  <View style={styles.fabDivider} />
                  <Pressable
                    id="btn-open-timeline-voice"
                    onPress={() => handleOpenComposer('voice')}
                    accessibilityRole="button"
                    accessibilityLabel="语音记一条日常"
                    style={({ pressed }) => [
                      styles.fabVoiceAction,
                      pressed && styles.fabActionPressed,
                    ]}
                  >
                    <Feather name="mic" size={16} color="rgba(255, 255, 255, 0.88)" />
                  </Pressable>
                </>
              ) : null}
            </View>
          </View>
        </View>
      </View>

      {/* 弹出式随手记录面板 */}
      <TimelineComposerModal
        visible={composerVisible}
        initialAction={composerInitialAction}
        enabledTopLibraries={enabledTopLibraries}
        hasApiKey={hasApiKey}
        onClose={handleCloseComposer}
        onSubmitPost={handleSubmitQuickPost}
        onSelectManualLibrary={handleSelectManualLibrary}
        onHasDraftChange={setHasComposerDraft}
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
    </View>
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
  scroll: {
    flex: 1,
  },
  container: {
    width: '100%',
    maxWidth: 880,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingTop: 4,
    paddingBottom: 88,
    gap: 18,
  },
  toastFloatWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 74,
  },
  fabDockOuter: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 18,
    alignItems: 'center',
  },
  fabDockInner: {
    width: '100%',
    maxWidth: 880,
    paddingHorizontal: 18,
    alignItems: 'flex-end',
  },
  fabPillShadow: {
    borderRadius: 23,
    backgroundColor: Palette.inkPrimary,
    shadowColor: '#181A19',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 6,
  },
  fabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 46,
    borderRadius: 23,
    backgroundColor: Palette.inkPrimary,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    overflow: 'hidden',
  },
  fabPrimaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: '100%',
    paddingLeft: 17,
    paddingRight: 14,
  },
  fabPrimaryActionSolo: {
    paddingRight: 18,
  },
  fabActionPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  fabIconWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabDraftDot: {
    position: 'absolute',
    top: -3,
    right: -4,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#F59E0B',
  },
  fabPrimaryText: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.inkInverse,
    letterSpacing: 0.2,
  },
  fabDivider: {
    width: 1,
    height: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  fabVoiceAction: {
    width: 44,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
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
