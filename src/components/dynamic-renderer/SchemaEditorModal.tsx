import Feather from '@expo/vector-icons/Feather';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  LayoutAnimation,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BasicSettingsTab } from '@/components/schema-editor/BasicSettingsTab';
import {
  buildInitialSchemaDraft,
  buildSchemaSavePayload,
  type SchemaDraftState,
} from '@/components/schema-editor/config';
import { FieldsTab } from '@/components/schema-editor/FieldsTab';
import { ViewsTab } from '@/components/schema-editor/ViewsTab';
import { RemindersConfigPanel } from '@/components/reminders/RemindersConfigPanel';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import { SlidingSegmentedBar } from '@/components/ui/SlidingSegmentedBar';
import type { ThemeTokens } from '@/constants/design-tokens';
import { VIEW_TYPE_META } from '@/constants/schema-meta';
import { useOmniModalActions, useRepository } from '@/context/omni-context';
import { useReminders } from '@/context/reminder-context';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { LibraryRecord } from '@/db/models';
import { useSwipeablePager } from '@/hooks/useSwipeablePager';
import type { FieldDef } from '@/schema/field-defs';
import type { LibraryViewType } from '@/schema/view-dsl';

interface SchemaEditorModalProps {
  visible: boolean;
  existingLibrary?: LibraryRecord | null;
  defaultParentSlug?: string | null;
  onCreateSubLibrary?: (parentSlug: string) => void;
  onClose: () => void;
  onSaved?: (slug: string) => void;
  onDeleted?: (slug: string) => void;
}

export function SchemaEditorModal({
  visible,
  existingLibrary,
  defaultParentSlug,
  onCreateSubLibrary,
  onClose,
  onSaved,
  onDeleted,
}: SchemaEditorModalProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { openOmniCapture } = useOmniModalActions();
  const aiHandoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [headerTitle, setHeaderTitle] = useState(
    existingLibrary ? `${existingLibrary.icon} 管理 · ${existingLibrary.name}` : '新建分类'
  );
  const sessionKey = `${existingLibrary?.slug ?? 'new'}::${defaultParentSlug ?? ''}`;

  useEffect(() => {
    return () => {
      if (aiHandoffTimerRef.current) {
        clearTimeout(aiHandoffTimerRef.current);
      }
    };
  }, []);

  const handleLaunchAiArchitect = useCallback(
    (targetSlug: string) => {
      onClose();
      if (aiHandoffTimerRef.current) {
        clearTimeout(aiHandoffTimerRef.current);
      }
      // 等待当前 Modal 关闭动画结束后再弹出 AI 定制弹窗，避免 iOS 同帧切换丢失呈现
      aiHandoffTimerRef.current = setTimeout(() => {
        aiHandoffTimerRef.current = null;
        openOmniCapture(targetSlug, 'text', 'settings');
      }, 220);
    },
    [onClose, openOmniCapture]
  );

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      maxHeight="92%"
      maxWidth={720}
      sheetStyle={styles.tallSheet}
      header={
        <View style={styles.header}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {headerTitle}
          </Text>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
          >
            <Feather name="x" size={20} color={colors.inkSecondary} />
          </Pressable>
        </View>
      }
    >
      {visible ? (
        <SchemaEditorBody
          key={sessionKey}
          existingLibrary={existingLibrary}
          defaultParentSlug={defaultParentSlug}
          onCreateSubLibrary={onCreateSubLibrary}
          onHeaderTitleChange={setHeaderTitle}
          onLaunchAiArchitect={handleLaunchAiArchitect}
          onClose={onClose}
          onSaved={onSaved}
          onDeleted={onDeleted}
        />
      ) : null}
    </BottomSheetModal>
  );
}

function SchemaEditorBody({
  existingLibrary,
  defaultParentSlug,
  onCreateSubLibrary,
  onHeaderTitleChange,
  onLaunchAiArchitect,
  onClose,
  onSaved,
  onDeleted,
}: Omit<SchemaEditorModalProps, 'visible'> & {
  onHeaderTitleChange: (title: string) => void;
  onLaunchAiArchitect: (targetSlug: string) => void;
}) {
  const { tones } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { repo, libraries } = useRepository();
  const { rules } = useReminders();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();

  const [draft, setDraft] = useState<SchemaDraftState>(() =>
    buildInitialSchemaDraft(libraries, existingLibrary, defaultParentSlug)
  );
  const [activeTabIndex, setActiveTabIndex] = useState(existingLibrary ? 1 : 0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const childLibsForExisting = useMemo(
    () =>
      existingLibrary && !existingLibrary.parentLibrarySlug
        ? libraries.filter(
            (l) => l.parentLibrarySlug === existingLibrary.slug && l.isEnabled
          )
        : [],
    [existingLibrary, libraries]
  );

  const scopedReminderCount = useMemo(() => {
    if (!existingLibrary) return 0;
    const slugSet = new Set([
      existingLibrary.slug,
      ...childLibsForExisting.map((c) => c.slug),
    ]);
    return rules.filter((r) => r.librarySlug !== null && slugSet.has(r.librarySlug)).length;
  }, [existingLibrary, childLibsForExisting, rules]);

  useEffect(() => {
    const title = existingLibrary
      ? `${draft.icon || existingLibrary.icon} 管理 · ${draft.name || existingLibrary.name}`
      : draft.name.trim()
        ? `${draft.icon || '📒'} ${draft.name.trim()}`
        : '新建分类';
    onHeaderTitleChange(title);
  }, [existingLibrary, draft.icon, draft.name, onHeaderTitleChange]);

  const initialTabKey = `${existingLibrary?.slug ?? 'new'}::${defaultParentSlug ?? ''}`;
  const pageCount = existingLibrary ? 4 : 3;
  const {
    pagerRef,
    pagerScrollX,
    effectiveWidth,
    selectPage,
    handlePagerLayout,
    handlePagerMomentumEnd,
    onPagerScroll,
  } = useSwipeablePager({
    pageCount,
    activeIndex: activeTabIndex,
    onIndexChange: setActiveTabIndex,
    initialWidth: Math.min(screenWidth, 720),
    syncKey: initialTabKey,
  });

  const patchDraft = (partial: Partial<SchemaDraftState>) => {
    setDraft((prev) => ({ ...prev, ...partial }));
  };

  const moveField = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.fields.length) return;
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setDraft((prev) => {
      const next = [...prev.fields];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, fields: next };
    });
  };

  const addNewField = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setDraft((prev) => {
      const idx = prev.fields.length + 1;
      const suffix = Math.random().toString(36).slice(2, 6);
      return {
        ...prev,
        fields: [
          ...prev.fields,
          {
            key: `field_${idx}_${suffix}`,
            label: `记录项 ${idx}`,
            type: 'text',
            required: false,
          },
        ],
      };
    });
  };

  const updateFieldAt = (index: number, patch: Partial<FieldDef>) => {
    setDraft((prev) => ({
      ...prev,
      fields: prev.fields.map((f, i) => (i === index ? { ...f, ...patch } : f)),
    }));
  };

  const removeFieldAt = (index: number) => {
    if (draft.fields.length <= 1) return;
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setDraft((prev) => {
      const removedKey = prev.fields[index]?.key;
      return {
        ...prev,
        fields: prev.fields.filter((_, i) => i !== index),
        footerMetricKeys: prev.footerMetricKeys.filter((k) => k !== removedKey),
      };
    });
  };

  const toggleFooterMetric = (key: string) => {
    setDraft((prev) => ({
      ...prev,
      footerMetricKeys: prev.footerMetricKeys.includes(key)
        ? prev.footerMetricKeys.filter((k) => k !== key)
        : prev.footerMetricKeys.length < 4
          ? [...prev.footerMetricKeys, key]
          : prev.footerMetricKeys,
    }));
  };

  const handleSelectParent = (nextParentSlug: string) => {
    setDraft((prev) => {
      if (!nextParentSlug) {
        return { ...prev, parentLibrarySlug: '', showOnHome: true };
      }
      const nextShowOnHome = !prev.parentLibrarySlug ? false : prev.showOnHome;
      const targetLib = libraries.find((l) => l.slug === nextParentSlug);
      let nextFields = prev.fields;
      if (
        targetLib &&
        !prev.fields.some(
          (f) => f.type === 'relation' && f.relationConfig?.targetLibrarySlug === nextParentSlug
        )
      ) {
        const baseKey = `parent_${nextParentSlug}`.slice(0, 28);
        const usedKeys = new Set(prev.fields.map((f) => f.key));
        const relKey = usedKeys.has(baseKey) ? `${baseKey}_ref` : baseKey;
        nextFields = [
          {
            key: relKey,
            label: `所属${targetLib.name}`,
            type: 'relation',
            required: false,
            relationConfig: {
              targetLibrarySlug: nextParentSlug,
              allowMultiple: false,
            },
          },
          ...prev.fields,
        ];
      }
      return {
        ...prev,
        parentLibrarySlug: nextParentSlug,
        showOnHome: nextShowOnHome,
        fields: nextFields,
      };
    });
  };

  const addViewDraft = (viewType: LibraryViewType) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setDraft((prev) => ({
      ...prev,
      viewDrafts: [...prev.viewDrafts, { name: VIEW_TYPE_META[viewType].label, viewType }],
    }));
  };

  const removeViewDraft = (idx: number) => {
    if (draft.viewDrafts.length <= 1) return;
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setDraft((prev) => ({
      ...prev,
      viewDrafts: prev.viewDrafts.filter((_, i) => i !== idx),
    }));
  };

  const moveViewDraft = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= draft.viewDrafts.length) return;
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setDraft((prev) => {
      const next = [...prev.viewDrafts];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return { ...prev, viewDrafts: next };
    });
  };

  const updateViewDraftName = (idx: number, nextName: string) => {
    setDraft((prev) => ({
      ...prev,
      viewDrafts: prev.viewDrafts.map((v, i) => (i === idx ? { ...v, name: nextName } : v)),
    }));
  };

  const handleOpenAiArchitect = () => {
    if (!existingLibrary) return;
    onLaunchAiArchitect(existingLibrary.slug);
  };

  const handleManualSave = () => {
    if (!repo) return;
    try {
      setErrorMsg(null);
      if (!draft.name.trim()) {
        selectPage(0);
      }
      const { slug, blueprint, viewInputs } = buildSchemaSavePayload(draft, existingLibrary);

      // 单事务原子落盘结构与视图配置（只触发一次 notify 与一次持久化导出）
      repo.upsertLibrary(blueprint, viewInputs);

      onSaved?.(slug);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteLibrary = () => {
    if (!repo || !existingLibrary) return;
    try {
      const targetSlug = existingLibrary.slug;
      repo.deleteLibrary(targetSlug);
      onClose();
      onDeleted?.(targetSlug);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const parentCandidates = useMemo(
    () =>
      libraries
        .filter((l) => !l.parentLibrarySlug && l.slug !== draft.slug)
        .sort((a, b) => Number(b.isEnabled) - Number(a.isEnabled)),
    [libraries, draft.slug]
  );
  const tone = tones[draft.color] ?? tones.teal;

  const editorTabs = useMemo(
    () => [
      { key: 'basic', label: '基础', icon: 'sliders' as const },
      { key: 'fields', label: `字段 (${draft.fields.length})`, icon: 'list' as const },
      { key: 'views', label: `视图 (${draft.viewDrafts.length})`, icon: 'layout' as const },
      ...(existingLibrary
        ? [
            {
              key: 'reminders',
              label: `提醒 (${scopedReminderCount})`,
              icon: 'bell' as const,
            },
          ]
        : []),
    ],
    [draft.fields.length, draft.viewDrafts.length, existingLibrary, scopedReminderCount]
  );

  return (
    <>
      <View style={styles.tabBarWrap}>
        <SlidingSegmentedBar
          compact
          items={editorTabs}
          activeIndex={activeTabIndex}
          onSelect={selectPage}
          activeColor={tone.solid}
          scrollX={pagerScrollX}
          pageWidth={effectiveWidth}
        />
        {errorMsg ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}
      </View>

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
        <BasicSettingsTab
          width={effectiveWidth}
          existingLibrary={existingLibrary}
          name={draft.name}
          description={draft.description}
          aiPrompt={draft.aiPrompt}
          icon={draft.icon}
          color={draft.color}
          parentLibrarySlug={draft.parentLibrarySlug}
          showOnHome={draft.showOnHome}
          autoSyncTimeline={draft.autoSyncTimeline}
          autoOrganize={draft.autoOrganize}
          parentCandidates={parentCandidates}
          onOpenAiArchitect={existingLibrary ? handleOpenAiArchitect : undefined}
          onChangeName={(name) => patchDraft({ name })}
          onChangeDescription={(description) => patchDraft({ description })}
          onChangeAiPrompt={(aiPrompt) => patchDraft({ aiPrompt })}
          onChangeIcon={(icon) => patchDraft({ icon })}
          onChangeColor={(color) => patchDraft({ color })}
          onSelectParent={handleSelectParent}
          onChangeShowOnHome={(showOnHome) => patchDraft({ showOnHome })}
          onChangeAutoSyncTimeline={(autoSyncTimeline) => patchDraft({ autoSyncTimeline })}
          onChangeAutoOrganize={(autoOrganize) => patchDraft({ autoOrganize })}
          onCreateSubLibrary={onCreateSubLibrary}
          onDeleteLibrary={handleDeleteLibrary}
        />

        <FieldsTab
          width={effectiveWidth}
          slug={draft.slug}
          fields={draft.fields}
          libraries={libraries}
          onAddField={addNewField}
          onUpdateField={updateFieldAt}
          onMoveField={moveField}
          onRemoveField={removeFieldAt}
        />

        <ViewsTab
          width={effectiveWidth}
          fields={draft.fields}
          viewDrafts={draft.viewDrafts}
          titleFieldKey={draft.titleFieldKey}
          subtitleFieldKey={draft.subtitleFieldKey}
          rightBadgeFieldKey={draft.rightBadgeFieldKey}
          footerMetricKeys={draft.footerMetricKeys}
          onAddView={addViewDraft}
          onRemoveView={removeViewDraft}
          onMoveView={moveViewDraft}
          onUpdateViewName={updateViewDraftName}
          onSelectTitleKey={(titleFieldKey) => patchDraft({ titleFieldKey })}
          onSelectSubtitleKey={(subtitleFieldKey) => patchDraft({ subtitleFieldKey })}
          onSelectRightBadgeKey={(rightBadgeFieldKey) => patchDraft({ rightBadgeFieldKey })}
          onToggleFooterMetric={toggleFooterMetric}
        />

        {existingLibrary ? (
          <RemindersConfigPanel
            width={effectiveWidth}
            fixedLibrary={existingLibrary}
            childLibraries={childLibsForExisting}
          />
        ) : null}
      </Animated.ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 14) }]}>
        <Pressable
          onPress={onClose}
          style={({ pressed }) => [styles.cancelBtn, pressed && { opacity: 0.78 }]}
        >
          <Text style={styles.cancelText}>取消</Text>
        </Pressable>
        <Pressable
          onPress={handleManualSave}
          style={({ pressed }) => [
            styles.saveBtn,
            { backgroundColor: tone.solid },
            pressed && { opacity: 0.85, transform: [{ scale: 0.985 }] },
          ]}
        >
          <Text style={styles.saveText}>保存</Text>
        </Pressable>
      </View>
    </>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderHairline,
    },
    headerTitle: {
      flex: 1,
      fontSize: 17,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    closeBtn: {
      padding: 4,
    },
    tallSheet: {
      height: '88%',
    },
    tabBarWrap: {
      paddingHorizontal: 18,
      paddingTop: 10,
      paddingBottom: 6,
      gap: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderHairline,
      backgroundColor: colors.bgSurface,
    },
    pager: {
      flex: 1,
    },
    errorBanner: {
      backgroundColor: colors.dangerSoft,
      padding: 12,
      borderRadius: 12,
    },
    errorText: {
      color: colors.danger,
      fontSize: 13,
      fontWeight: '600',
    },
    footer: {
      flexDirection: 'row',
      gap: 12,
      paddingHorizontal: 20,
      paddingVertical: 14,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
    },
    cancelBtn: {
      flex: 1,
      paddingVertical: 13,
      borderRadius: 12,
      backgroundColor: colors.bgSubtle,
      alignItems: 'center',
    },
    cancelText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    saveBtn: {
      flex: 2,
      paddingVertical: 13,
      borderRadius: 12,
      backgroundColor: colors.brand,
      alignItems: 'center',
    },
    saveText: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.inkInverse,
    },
  });
