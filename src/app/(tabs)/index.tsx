import Feather from '@expo/vector-icons/Feather';
import { useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  type GestureResponderHandlers,
  LayoutAnimation,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { DynamicEntryFormModal } from '@/components/dynamic-renderer/DynamicEntryFormModal';
import { TabPageHeader } from '@/components/layout/TabPageHeader';
import { ReminderNudgeBar } from '@/components/reminders/ReminderNudgeBar';
import {
  type TimelineComposerInitialAction,
  TimelineComposerModal,
} from '@/components/timeline/TimelineComposerModal';
import { TimelineDatePickerModal } from '@/components/timeline/TimelineDatePickerModal';
import { TimelineDeleteModal } from '@/components/timeline/TimelineDeleteModal';
import { TimelineDetailModal } from '@/components/timeline/TimelineDetailModal';
import { TimelineEditModal } from '@/components/timeline/TimelineEditModal';
import { TimelineOrganizeToast } from '@/components/timeline/TimelineOrganizeToast';
import { TimelinePendingBanner } from '@/components/timeline/TimelinePendingBanner';
import { TimelinePostActionSheet } from '@/components/timeline/TimelinePostActionSheet';
import { TimelinePostCard } from '@/components/timeline/TimelinePostCard';
import {
  formatTimelineHeaderDate,
  groupTimelinePostsByDate,
  hasDistinctRawInput,
} from '@/components/timeline/timeline-utils';
import { FloatingAssistantButton } from '@/components/ui/FloatingAssistantButton';
import { ImagePreviewModal } from '@/components/ui/ImagePreviewModal';
import type { ThemeTokens } from '@/constants/design-tokens';
import {
  readAtRevision,
  useRepository,
  useTimelineOrganizer,
} from '@/context/omni-context';
import { useReminders } from '@/context/reminder-context';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { LibraryRecord, TimelinePostRecord } from '@/db/models';
import { buildOccurredAtForDate, formatLocalDate, shiftLocalDate } from '@/engine/date';
import type { EvaluatedReminderView } from '@/engine/reminder-engine';
import { useSafeNavigation } from '@/utils/navigation';

const ISO_DATE_PARAM_RE = /^\d{4}-\d{2}-\d{2}$/;

export default function DailyTimelineScreen() {
  const nav = useSafeNavigation();
  const { date: paramDate, postId: paramPostId, t: paramToken } = useLocalSearchParams<{
    date?: string;
    postId?: string;
    t?: string;
  }>();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { repo, libraries, revision, hasApiKey, persistWarning, dismissPersistWarning } =
    useRepository();
  const { activeNudges, dismissRuleForPeriod } = useReminders();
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
  const modalHandoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const returnDetailAfterPreviewRef = useRef<string | null>(null);

  const todayStr = formatLocalDate();
  const [selectedDate, setSelectedDate] = useState<string>(() => formatLocalDate());
  const [datePickerVisible, setDatePickerVisible] = useState(false);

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
  const [detailPostId, setDetailPostId] = useState<string | null>(null);
  const [actionSheetPostId, setActionSheetPostId] = useState<string | null>(null);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [deletingPostId, setDeletingPostId] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ uri: string; caption?: string } | null>(
    null
  );
  const [manualEntryLibrary, setManualEntryLibrary] = useState<LibraryRecord | null>(null);
  const [manualModalVisible, setManualModalVisible] = useState(false);

  const routeJumpSignature = `${paramDate ?? ''}::${paramPostId ?? ''}::${paramToken ?? ''}`;
  const [syncedRouteJumpSignature, setSyncedRouteJumpSignature] = useState('');
  if (routeJumpSignature !== '::::' && routeJumpSignature !== syncedRouteJumpSignature) {
    setSyncedRouteJumpSignature(routeJumpSignature);
    if (paramDate && ISO_DATE_PARAM_RE.test(paramDate)) {
      setSelectedDate(paramDate);
    }
    setSearchQuery('');
    setSearchOpen(false);
    setSelectedStatus(null);
    if (paramPostId) {
      setDetailPostId(paramPostId);
    }
  }

  const [swipeTranslateX] = useState(() => new Animated.Value(0));
  const [swipeOpacity] = useState(() => new Animated.Value(1));
  const [swipePanHandlers, setSwipePanHandlers] = useState<GestureResponderHandlers>({});

  useEffect(() => {
    return () => {
      if (modalHandoffTimerRef.current) {
        clearTimeout(modalHandoffTimerRef.current);
      }
    };
  }, []);

  const scheduleModalHandoff = useCallback((fn: () => void, delayMs = 220) => {
    if (modalHandoffTimerRef.current) {
      clearTimeout(modalHandoffTimerRef.current);
    }
    modalHandoffTimerRef.current = setTimeout(() => {
      modalHandoffTimerRef.current = null;
      fn();
    }, delayMs);
  }, []);

  const enabledTopLibraries = useMemo(
    () => libraries.filter((l) => l.isEnabled && l.showOnHome),
    [libraries]
  );

  const summaryStats = useMemo(
    () =>
      readAtRevision(
        repo,
        revision,
        (r) => r.getTimelineSummaryStats(todayStr),
        { totalCount: 0, todayCount: 0, pendingCount: 0, failedCount: 0 }
      ),
    [repo, revision, todayStr]
  );

  const dateCounts = useMemo(
    () =>
      readAtRevision(
        repo,
        revision,
        (r) => r.listTimelineDateCounts(),
        new Map<string, number>()
      ),
    [repo, revision]
  );

  const maxNavDate = useMemo(() => {
    let latest = todayStr;
    for (const [dateStr, count] of dateCounts) {
      if (count > 0 && dateStr > latest) {
        latest = dateStr;
      }
    }
    return latest;
  }, [dateCounts, todayStr]);

  const nearestRecordedDate = useMemo(() => {
    let latestEarlier: string | null = null;
    let latestOverall: string | null = null;
    for (const [dateStr, count] of dateCounts) {
      if (count <= 0) continue;
      if (!latestOverall || dateStr > latestOverall) {
        latestOverall = dateStr;
      }
      if (dateStr < selectedDate && (!latestEarlier || dateStr > latestEarlier)) {
        latestEarlier = dateStr;
      }
    }
    return latestEarlier ?? (latestOverall && latestOverall !== selectedDate ? latestOverall : null);
  }, [dateCounts, selectedDate]);

  const effectiveStatus = useMemo<'pending' | 'failed' | null>(() => {
    if (selectedStatus === 'pending' && summaryStats.pendingCount > 0) return 'pending';
    if (selectedStatus === 'failed' && summaryStats.failedCount > 0) return 'failed';
    return null;
  }, [selectedStatus, summaryStats.pendingCount, summaryStats.failedCount]);

  const isCrossDayMode = Boolean(searchQuery.trim()) || Boolean(effectiveStatus);
  const canGoNext = selectedDate < maxNavDate;

  const showPendingBanner =
    summaryStats.pendingCount > 0 || summaryStats.failedCount > 0 || batchOrganizing;

  const posts = useMemo(
    () =>
      readAtRevision(
        repo,
        revision,
        (r) =>
          isCrossDayMode
            ? r.listTimelinePosts({
                searchQuery: searchQuery.trim() || undefined,
                status: effectiveStatus ?? undefined,
                limit: 200,
              })
            : r.listTimelinePosts({
                occurredDate: selectedDate,
                limit: 200,
              }),
        []
      ),
    [repo, revision, isCrossDayMode, searchQuery, effectiveStatus, selectedDate]
  );

  const dayGroups = useMemo(
    () => (isCrossDayMode ? groupTimelinePostsByDate(posts) : []),
    [isCrossDayMode, posts]
  );

  const headerDate = useMemo(() => formatTimelineHeaderDate(selectedDate), [selectedDate]);

  const detailPost = useMemo(
    () =>
      detailPostId
        ? readAtRevision(repo, revision, (r) => r.getTimelinePostById(detailPostId), null)
        : null,
    [repo, detailPostId, revision]
  );

  const actionSheetPost = useMemo(
    () =>
      actionSheetPostId
        ? readAtRevision(repo, revision, (r) => r.getTimelinePostById(actionSheetPostId), null)
        : null,
    [repo, actionSheetPostId, revision]
  );

  const editingPost = useMemo(
    () =>
      editingPostId
        ? readAtRevision(repo, revision, (r) => r.getTimelinePostById(editingPostId), null)
        : null,
    [repo, editingPostId, revision]
  );

  const deletingPost = useMemo(
    () =>
      deletingPostId
        ? readAtRevision(repo, revision, (r) => r.getTimelinePostById(deletingPostId), null)
        : null,
    [repo, deletingPostId, revision]
  );

  const headerSubtitle = searchQuery.trim()
    ? `跨日期搜索 · 找到 ${posts.length} 条记录`
    : effectiveStatus
      ? `${effectiveStatus === 'failed' ? '整理失败' : '待整理'} · 共 ${posts.length} 条记录`
      : `${headerDate.dateMeta} · ${posts.length > 0 ? `${posts.length} 条记录` : '暂无记录'}`;

  const animateDayEnter = useCallback(
    (direction: -1 | 1) => {
      swipeTranslateX.stopAnimation();
      swipeOpacity.stopAnimation();
      swipeTranslateX.setValue(direction * 28);
      swipeOpacity.setValue(0.35);
      Animated.parallel([
        Animated.timing(swipeTranslateX, {
          toValue: 0,
          duration: 185,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(swipeOpacity, {
          toValue: 1,
          duration: 170,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    },
    [swipeTranslateX, swipeOpacity]
  );

  const navigateToDate = useCallback(
    (nextDate: string, explicitDir?: -1 | 1) => {
      if (searchQuery.trim()) {
        setSearchQuery('');
        setSearchOpen(false);
      }
      if (selectedStatus !== null) {
        setSelectedStatus(null);
      }
      if (nextDate === selectedDate) {
        scrollRef.current?.scrollTo({ y: 0, animated: true });
        return;
      }
      const dir: -1 | 1 = explicitDir ?? (nextDate < selectedDate ? -1 : 1);
      setSelectedDate(nextDate);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      animateDayEnter(dir);
    },
    [selectedDate, searchQuery, selectedStatus, animateDayEnter]
  );

  const handleStepDate = useCallback(
    (delta: -1 | 1) => {
      const next = shiftLocalDate(selectedDate, delta);
      if (delta === 1 && next > maxNavDate) return;
      navigateToDate(next, delta);
    },
    [selectedDate, maxNavDate, navigateToDate]
  );

  // 同步最新翻页回调与状态给 PanResponder，避免闭包陈旧且不在渲染阶段读写 ref
  const swipeStateRef = useRef({
    isCrossDayMode,
    canGoNext,
    stepDate: handleStepDate,
  });

  useEffect(() => {
    swipeStateRef.current = {
      isCrossDayMode,
      canGoNext,
      stepDate: handleStepDate,
    };
  }, [isCrossDayMode, canGoNext, handleStepDate]);

  useEffect(() => {
    const resetPosition = () => {
      Animated.parallel([
        Animated.spring(swipeTranslateX, {
          toValue: 0,
          damping: 24,
          stiffness: 300,
          mass: 0.85,
          useNativeDriver: true,
        }),
        Animated.timing(swipeOpacity, {
          toValue: 1,
          duration: 140,
          useNativeDriver: true,
        }),
      ]).start();
    };

    const responder = PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gs) =>
        !swipeStateRef.current.isCrossDayMode &&
        Math.abs(gs.dx) > 16 &&
        Math.abs(gs.dx) > Math.abs(gs.dy) * 1.5,
      onPanResponderMove: (_, gs) => {
        if (!swipeStateRef.current.canGoNext && gs.dx < 0) {
          swipeTranslateX.setValue(gs.dx * 0.22);
          return;
        }
        const damped = Math.max(-130, Math.min(130, gs.dx * 0.62));
        swipeTranslateX.setValue(damped);
      },
      onPanResponderRelease: (_, gs) => {
        const swipePrev = gs.dx > 52 || gs.vx > 0.45;
        const swipeNext = (gs.dx < -52 || gs.vx < -0.45) && swipeStateRef.current.canGoNext;

        if (swipePrev || swipeNext) {
          const delta: -1 | 1 = swipePrev ? -1 : 1;
          Animated.parallel([
            Animated.timing(swipeTranslateX, {
              toValue: swipePrev ? 44 : -44,
              duration: 85,
              easing: Easing.out(Easing.quad),
              useNativeDriver: true,
            }),
            Animated.timing(swipeOpacity, {
              toValue: 0.28,
              duration: 85,
              useNativeDriver: true,
            }),
          ]).start(() => {
            swipeStateRef.current.stepDate(delta);
          });
          return;
        }

        resetPosition();
      },
      onPanResponderTerminate: resetPosition,
    });

    setSwipePanHandlers(responder.panHandlers);
  }, [swipeTranslateX, swipeOpacity]);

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

      const targetDate = isCrossDayMode ? todayStr : selectedDate;
      const postId = repo.createTimelinePost({
        rawInput: trimmed,
        narrative: trimmed || '图片记录',
        images,
        occurredDate: targetDate,
        occurredAt: buildOccurredAtForDate(targetDate),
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
      if (isCrossDayMode && selectedDate !== todayStr) {
        setSelectedDate(todayStr);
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
      isCrossDayMode,
      todayStr,
      selectedDate,
      searchQuery,
      effectiveStatus,
      selectedStatus,
    ]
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

      if (!isCrossDayMode && patch.occurredDate && patch.occurredDate !== selectedDate) {
        navigateToDate(patch.occurredDate);
      }
    },
    [repo, isCrossDayMode, selectedDate, navigateToDate]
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

  const handleOpenDetail = useCallback((post: TimelinePostRecord) => {
    setDetailPostId(post.id);
  }, []);

  const handleEditFromSheet = useCallback(
    (post: TimelinePostRecord) => {
      setDetailPostId(null);
      scheduleModalHandoff(() => {
        setEditingPostId(post.id);
      });
    },
    [scheduleModalHandoff]
  );

  const handleDeleteFromSheet = useCallback(
    (post: TimelinePostRecord) => {
      setDetailPostId(null);
      scheduleModalHandoff(() => {
        setDeletingPostId(post.id);
      });
    },
    [scheduleModalHandoff]
  );

  const handleOpenEntryFromDetail = useCallback(
    (entryId: string) => {
      setDetailPostId(null);
      scheduleModalHandoff(() => {
        nav.push(`/entry/${entryId}`);
      }, 200);
    },
    [nav, scheduleModalHandoff]
  );

  const handleOpenSettingsFromDetail = useCallback(() => {
    setDetailPostId(null);
    scheduleModalHandoff(() => {
      nav.navigate('/(tabs)/settings');
    }, 200);
  }, [nav, scheduleModalHandoff]);

  const handlePreviewImageFromDetail = useCallback(
    (uri: string, caption?: string) => {
      returnDetailAfterPreviewRef.current = detailPostId;
      setDetailPostId(null);
      scheduleModalHandoff(() => {
        setPreviewImage({ uri, caption });
      });
    },
    [detailPostId, scheduleModalHandoff]
  );

  const handleClosePreviewImage = useCallback(() => {
    setPreviewImage(null);
    const returnPostId = returnDetailAfterPreviewRef.current;
    returnDetailAfterPreviewRef.current = null;
    if (returnPostId) {
      scheduleModalHandoff(() => {
        setDetailPostId(returnPostId);
      }, 180);
    }
  }, [scheduleModalHandoff]);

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

  const handleSelectManualLibrary = useCallback(
    (lib: LibraryRecord) => {
      setManualEntryLibrary(lib);
      scheduleModalHandoff(() => {
        setManualModalVisible(true);
      });
    },
    [scheduleModalHandoff]
  );

  const handlePreviewImage = useCallback((uri: string, caption?: string) => {
    returnDetailAfterPreviewRef.current = null;
    setPreviewImage({ uri, caption });
  }, []);

  const handleReminderAction = useCallback(
    (item: EvaluatedReminderView) => {
      if (item.rule.librarySlug) {
        const targetLib = libraries.find(
          (l) => l.slug === item.rule.librarySlug && l.isEnabled
        );
        if (targetLib) {
          setManualEntryLibrary(targetLib);
          setManualModalVisible(true);
          return;
        }
      }
      handleOpenComposer('text');
    },
    [libraries, handleOpenComposer]
  );

  return (
    <View style={styles.safeArea}>
      <TabPageHeader
        title={headerDate.title}
        subtitle={headerSubtitle}
        onTitlePress={() => setDatePickerVisible(true)}
        titleAccessibilityLabel={`当前日期 ${selectedDate}，点击选择其他日期`}
        titleAccessory={
          <Feather
            name="chevron-down"
            size={18}
            color={colors.inkMuted}
            style={styles.titleChevron}
          />
        }
        right={
          <>
            {!isCrossDayMode && !headerDate.isToday ? (
              <Pressable
                id="btn-timeline-jump-today"
                onPress={() => navigateToDate(todayStr)}
                accessibilityLabel="回到今天"
                style={({ pressed }) => [
                  styles.todayPill,
                  pressed && { opacity: 0.75, transform: [{ scale: 0.96 }] },
                ]}
              >
                <Text style={styles.todayPillText}>回今天</Text>
              </Pressable>
            ) : !hasApiKey && !showPendingBanner ? (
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

            {!isCrossDayMode ? (
              <View style={styles.dayStepper}>
                <Pressable
                  id="btn-timeline-prev-day"
                  onPress={() => handleStepDate(-1)}
                  hitSlop={4}
                  accessibilityLabel="前一天"
                  style={({ pressed }) => [
                    styles.dayStepBtn,
                    pressed && styles.dayStepBtnPressed,
                  ]}
                >
                  <Feather name="chevron-left" size={16} color={colors.inkSecondary} />
                </Pressable>
                <View style={styles.dayStepDivider} />
                <Pressable
                  id="btn-timeline-next-day"
                  disabled={!canGoNext}
                  onPress={() => handleStepDate(1)}
                  hitSlop={4}
                  accessibilityLabel="后一天"
                  style={({ pressed }) => [
                    styles.dayStepBtn,
                    !canGoNext && styles.dayStepBtnDisabled,
                    pressed && canGoNext && styles.dayStepBtnPressed,
                  ]}
                >
                  <Feather
                    name="chevron-right"
                    size={16}
                    color={canGoNext ? colors.inkSecondary : colors.inkMuted}
                  />
                </Pressable>
              </View>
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
                size={16}
                color={
                  searchOpen || Boolean(searchQuery.trim())
                    ? colors.brand
                    : colors.inkSecondary
                }
              />
            </Pressable>
          </>
        }
      />

      {/* 可折叠跨日期搜索栏 */}
      {searchOpen || Boolean(searchQuery.trim()) ? (
        <View style={styles.controlsOuter}>
          <View style={styles.searchBar}>
            <Feather name="search" size={15} color={colors.inkMuted} />
            <TextInput
              id="input-timeline-search"
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="搜索全部日期的日常记录与关联事项..."
              placeholderTextColor={colors.inkMuted}
              autoFocus={searchOpen && !searchQuery}
              style={styles.searchInput}
            />
            {searchQuery ? (
              <Pressable hitSlop={8} onPress={() => setSearchQuery('')}>
                <Feather name="x-circle" size={15} color={colors.inkMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* 按日期分页的日常时间线（支持左右滑动切日） */}
      <Animated.View
        {...swipePanHandlers}
        style={[
          styles.pagerBody,
          {
            opacity: swipeOpacity,
            transform: [{ translateX: swipeTranslateX }],
          },
        ]}
      >
        <ScrollView
          ref={scrollRef}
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

          {!isCrossDayMode && selectedDate === todayStr && activeNudges.length > 0 ? (
            <ReminderNudgeBar
              items={activeNudges}
              onAction={handleReminderAction}
              onDismiss={(ruleId) => void dismissRuleForPeriod(ruleId)}
            />
          ) : null}

          {isCrossDayMode ? (
            dayGroups.length === 0 ? (
              <View style={styles.emptyCard}>
                <View style={styles.emptyIconCircle}>
                  <Feather name="search" size={22} color={colors.brand} />
                </View>
                <Text style={styles.emptyTitle}>没有找到匹配的日常记录</Text>
                <Text style={styles.emptyDesc}>试试更换搜索关键词，或重置筛选返回当前日期</Text>
                <Pressable
                  onPress={handleClearFilters}
                  style={({ pressed }) => [
                    styles.emptyResetBtn,
                    pressed && { opacity: 0.82, transform: [{ scale: 0.97 }] },
                  ]}
                >
                  <Text style={styles.emptyResetText}>返回当前日期</Text>
                </Pressable>
              </View>
            ) : (
              dayGroups.map((group) => (
                <View key={group.date} style={styles.dayGroup}>
                  <Pressable
                    onPress={() => navigateToDate(group.date)}
                    style={({ pressed }) => [styles.dayHeaderRow, pressed && { opacity: 0.7 }]}
                  >
                    <View style={styles.dayHeadingLeft}>
                      <View style={styles.dayDot} />
                      <Text style={styles.dayHeadingText}>{group.heading}</Text>
                    </View>
                    <View style={styles.dayHeaderRight}>
                      <Text style={styles.dayCountText}>{group.posts.length} 条</Text>
                      <Feather name="chevron-right" size={13} color={colors.inkMuted} />
                    </View>
                  </Pressable>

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
                        onPress={handleOpenDetail}
                        onOpenActionMenu={handleOpenActionMenu}
                        onOpenEntry={handleOpenEntry}
                        onPreviewImage={handlePreviewImage}
                      />
                    ))}
                  </View>
                </View>
              ))
            )
          ) : posts.length === 0 ? (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconCircle}>
                <Feather
                  name={headerDate.isToday ? 'feather' : 'calendar'}
                  size={22}
                  color={colors.brand}
                />
              </View>
              <Text style={styles.emptyTitle}>
                {headerDate.isToday ? '今天还没有写下任何记录' : `${headerDate.shortLabel} 暂无记录`}
              </Text>
              <Text style={styles.emptyDesc}>
                {headerDate.isToday
                  ? '点右下角「记一笔」随手写一句消费、读书进度、好物或心情，左右滑动可翻看往日记录'
                  : '可以补记这一天的日常，或左右滑动、点顶部日期切换其他天'}
              </Text>
              <View style={styles.emptyActionsRow}>
                <Pressable
                  onPress={() => handleOpenComposer('text')}
                  style={({ pressed }) => [
                    styles.emptyResetBtn,
                    pressed && { opacity: 0.82, transform: [{ scale: 0.97 }] },
                  ]}
                >
                  <Text style={styles.emptyResetText}>
                    {headerDate.isToday ? '记一条日常' : '补记一条'}
                  </Text>
                </Pressable>

                {nearestRecordedDate ? (
                  <Pressable
                    onPress={() => navigateToDate(nearestRecordedDate)}
                    style={({ pressed }) => [
                      styles.emptySecondaryBtn,
                      pressed && { opacity: 0.78, transform: [{ scale: 0.97 }] },
                    ]}
                  >
                    <Text style={styles.emptySecondaryText}>
                      看 {formatTimelineHeaderDate(nearestRecordedDate).shortLabel}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : (
            <View style={styles.dayPostsList}>
              {posts.map((post) => (
                <TimelinePostCard
                  key={post.id}
                  post={post}
                  isOrganizing={organizingPostIds.has(post.id)}
                  hasApiKey={hasApiKey}
                  rawInputExpanded={expandedRawPostIds.has(post.id)}
                  onToggleRawInput={handleToggleRawInput}
                  onOrganizeNow={handleOrganizeNow}
                  onOpenSettings={handleOpenSettings}
                  onPress={handleOpenDetail}
                  onOpenActionMenu={handleOpenActionMenu}
                  onOpenEntry={handleOpenEntry}
                  onPreviewImage={handlePreviewImage}
                />
              ))}
            </View>
          )}
        </ScrollView>
      </Animated.View>

      {/* 自动整理结果浮条（浮于悬浮按钮上方，带跨日查看、撤销与关闭） */}
      <View pointerEvents="box-none" style={styles.toastFloatWrap}>
        <TimelineOrganizeToast
          notice={lastOrganizeNotice}
          onUndo={handleUndoOrganizeNotice}
          onJumpToDate={
            lastOrganizeNotice?.movedToDate && lastOrganizeNotice.movedToDate !== selectedDate
              ? (dateStr) => navigateToDate(dateStr)
              : undefined
          }
          onDismiss={dismissOrganizeNotice}
        />
      </View>

      {/* 右下角胶囊悬浮入口（记一笔 + 快捷语音） */}
      <FloatingAssistantButton
        id="btn-open-timeline-composer"
        voiceButtonId="btn-open-timeline-voice"
        label={hasComposerDraft ? '继续写' : '记一笔'}
        accessibilityLabel={hasComposerDraft ? '继续编辑日常草稿' : '记一条日常'}
        voiceAccessibilityLabel="语音记一条日常"
        icon="edit-3"
        iconSize={15}
        showBadgeDot={hasComposerDraft}
        bottomOffset={18}
        onPress={() => handleOpenComposer('text')}
        onVoicePress={() => handleOpenComposer('voice')}
      />

      {/* 弹出式随手记录面板 */}
      <TimelineComposerModal
        visible={composerVisible}
        initialAction={composerInitialAction}
        targetDateLabel={!isCrossDayMode && !headerDate.isToday ? headerDate.shortLabel : undefined}
        enabledTopLibraries={enabledTopLibraries}
        hasApiKey={hasApiKey}
        onClose={handleCloseComposer}
        onSubmitPost={handleSubmitQuickPost}
        onSelectManualLibrary={handleSelectManualLibrary}
        onHasDraftChange={setHasComposerDraft}
      />

      {/* 月历日期选择弹窗 */}
      <TimelineDatePickerModal
        visible={datePickerVisible}
        selectedDate={selectedDate}
        dateCounts={dateCounts}
        onSelectDate={(next) => navigateToDate(next)}
        onClose={() => setDatePickerVisible(false)}
      />

      {/* 日常记录详情查看面板 */}
      <TimelineDetailModal
        post={detailPost}
        isOrganizing={detailPost ? organizingPostIds.has(detailPost.id) : false}
        hasApiKey={hasApiKey}
        onClose={() => setDetailPostId(null)}
        onEdit={handleEditFromSheet}
        onDelete={handleDeleteFromSheet}
        onOrganizeNow={handleOrganizeNow}
        onReorganize={handleReorganize}
        onOpenSettings={handleOpenSettingsFromDetail}
        onOpenEntry={handleOpenEntryFromDetail}
        onPreviewImage={handlePreviewImageFromDetail}
      />

      {/* 动态操作菜单 */}
      <TimelinePostActionSheet
        post={actionSheetPost}
        isOrganizing={actionSheetPost ? organizingPostIds.has(actionSheetPost.id) : false}
        hasApiKey={hasApiKey}
        onClose={() => setActionSheetPostId(null)}
        onEdit={handleEditFromSheet}
        onReorganize={handleReorganize}
        onDelete={handleDeleteFromSheet}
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
        onClose={handleClosePreviewImage}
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

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: colors.bgCanvas,
    },
    keyStatusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      height: 34,
      paddingHorizontal: 11,
      borderRadius: 999,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    todayPill: {
      height: 34,
      paddingHorizontal: 10,
      borderRadius: 999,
      backgroundColor: colors.brandSoft,
      borderWidth: 1,
      borderColor: colors.brandBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    todayPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand,
    },
    titleChevron: {
      marginTop: 2,
    },
    dayStepper: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      overflow: 'hidden',
    },
    dayStepBtn: {
      width: 30,
      height: '100%',
      alignItems: 'center',
      justifyContent: 'center',
    },
    dayStepBtnPressed: {
      backgroundColor: colors.bgSubtle,
    },
    dayStepBtnDisabled: {
      opacity: 0.35,
    },
    dayStepDivider: {
      width: 1,
      height: 15,
      backgroundColor: colors.borderHairline,
    },
    statusDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: colors.warning,
    },
    keyStatusText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    iconActionBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconActionBtnActive: {
      backgroundColor: colors.brandSoft,
      borderColor: colors.brandBorder,
    },
    pagerBody: {
      flex: 1,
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
      backgroundColor: colors.bgSurface,
      borderRadius: 13,
      paddingHorizontal: 13,
      paddingVertical: 9,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    searchInput: {
      flex: 1,
      fontSize: 14,
      color: colors.inkPrimary,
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
      backgroundColor: colors.brand,
    },
    dayHeadingText: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.inkPrimary,
      letterSpacing: -0.2,
    },
    dayCountText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    dayHeaderRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
    },
    dayPostsList: {
      gap: 10,
    },
    emptyCard: {
      backgroundColor: colors.bgSurface,
      borderRadius: 20,
      paddingHorizontal: 24,
      paddingVertical: 32,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      gap: 8,
      marginTop: 12,
    },
    emptyIconCircle: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: colors.brandSoft,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 4,
    },
    emptyTitle: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    emptyDesc: {
      fontSize: 13,
      lineHeight: 20,
      color: colors.inkMuted,
      textAlign: 'center',
      maxWidth: 320,
    },
    emptyActionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      flexWrap: 'wrap',
      gap: 10,
      marginTop: 8,
    },
    emptyResetBtn: {
      backgroundColor: colors.brand,
      paddingHorizontal: 18,
      paddingVertical: 9,
      borderRadius: 999,
    },
    emptyResetText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkInverse,
    },
    emptySecondaryBtn: {
      backgroundColor: colors.bgSubtle,
      paddingHorizontal: 16,
      paddingVertical: 9,
      borderRadius: 999,
    },
    emptySecondaryText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
  });
