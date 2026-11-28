import Feather from '@expo/vector-icons/Feather';
import React, { useCallback, useMemo, useState } from 'react';
import {
  LayoutAnimation,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SchemaEditorModal } from '@/components/dynamic-renderer/SchemaEditorModal';
import { Palette, ToneMap } from '@/constants/design-tokens';
import { useOmniModalActions, useRepository } from '@/context/omni-context';
import type { LibraryRecord } from '@/db/models';
import { useSafeNavigation } from '@/utils/navigation';

interface LibraryFamilyGroup {
  library: LibraryRecord;
  children: LibraryRecord[];
}

interface CategoryItemRowProps {
  library: LibraryRecord;
  isChild?: boolean;
  onToggleEnabled: (lib: LibraryRecord, next: boolean) => void;
  onToggleAutoSync: (lib: LibraryRecord, next: boolean) => void;
  onConfigureSchema: (lib: LibraryRecord) => void;
}

function CategoryItemRow({
  library,
  isChild = false,
  onToggleEnabled,
  onToggleAutoSync,
  onConfigureSchema,
}: CategoryItemRowProps) {
  const tone = ToneMap[library.color] ?? ToneMap.teal;
  const enabled = library.isEnabled;

  return (
    <View style={[styles.itemContainer, isChild && styles.childItemContainer]}>
      <View style={styles.itemHeaderRow}>
        <View
          style={[
            styles.iconBox,
            isChild && styles.childIconBox,
            { backgroundColor: tone.soft },
            !enabled && styles.iconBoxMuted,
          ]}
        >
          <Text style={[styles.iconEmoji, isChild && styles.childIconEmoji]}>{library.icon}</Text>
        </View>

        <View style={styles.itemInfoCol}>
          <View style={styles.itemTitleRow}>
            {isChild ? (
              <Feather name="corner-down-right" size={13} color={Palette.inkMuted} />
            ) : null}
            <Text
              style={[styles.itemName, !enabled && styles.itemNameMuted]}
              numberOfLines={1}
            >
              {library.name}
            </Text>
            {library.parentLibrarySlug ? (
              <View style={[styles.subBadge, { backgroundColor: tone.soft }]}>
                <Text style={[styles.subBadgeText, { color: tone.ink }]}>附属分类</Text>
              </View>
            ) : null}
          </View>

          {library.description ? (
            <Text style={styles.itemDesc} numberOfLines={2}>
              {library.description}
            </Text>
          ) : null}

          <Text style={styles.itemMeta}>
            {library.entryCount} 条记录 · {library.fields.length} 个字段 ·{' '}
            {library.viewList.length} 个视图
          </Text>
        </View>

        <Switch
          value={enabled}
          onValueChange={(next) => onToggleEnabled(library, next)}
          trackColor={{ false: Palette.borderStrong, true: tone.solid }}
          accessibilityLabel={`${enabled ? '关闭' : '开启'} ${library.name}`}
        />
      </View>

      {enabled ? (
        <View style={styles.autoSyncRow}>
          <View style={styles.autoSyncLabelWrap}>
            <Feather
              name="repeat"
              size={13}
              color={library.autoSyncTimeline ? tone.solid : Palette.inkMuted}
            />
            <Text style={styles.autoSyncLabel}>手动录入自动同步到日常</Text>
          </View>
          <Switch
            value={library.autoSyncTimeline}
            onValueChange={(next) => onToggleAutoSync(library, next)}
            trackColor={{ false: Palette.borderStrong, true: tone.solid }}
            accessibilityLabel={`${library.name} 手动录入自动同步到日常`}
          />
        </View>
      ) : null}

      <View style={styles.itemActionRow}>
        <Pressable
          onPress={() => onConfigureSchema(library)}
          style={({ pressed }) => [
            styles.configBtn,
            enabled && { backgroundColor: tone.soft, borderColor: 'transparent' },
            pressed && styles.pressedSoft,
          ]}
          accessibilityLabel={`配置 ${library.name} 字段与视图`}
        >
          <Feather
            name="sliders"
            size={13}
            color={enabled ? tone.ink : Palette.inkSecondary}
          />
          <Text
            style={[
              styles.configBtnText,
              enabled ? { color: tone.ink } : { color: Palette.inkSecondary },
            ]}
          >
            配置字段与视图
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function SettingsCategoriesScreen() {
  const nav = useSafeNavigation();
  const insets = useSafeAreaInsets();
  const { repo, libraries, hasApiKey } = useRepository();
  const { openOmniCapture } = useOmniModalActions();

  const [editorVisible, setEditorVisible] = useState(false);
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [defaultParentSlug, setDefaultParentSlug] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const editingLibrary = useMemo(
    () => (editingSlug ? (libraries.find((l) => l.slug === editingSlug) ?? null) : null),
    [libraries, editingSlug]
  );

  const { enabledGroups, disabledGroups, enabledCount, disabledGroupItemCount } = useMemo(() => {
    const topLevel = libraries.filter((l) => !l.parentLibrarySlug);
    const topLevelSlugSet = new Set(topLevel.map((l) => l.slug));

    const childrenByParent = new Map<string, LibraryRecord[]>();
    const orphanChildren: LibraryRecord[] = [];

    for (const lib of libraries) {
      if (!lib.parentLibrarySlug) continue;
      if (topLevelSlugSet.has(lib.parentLibrarySlug)) {
        const list = childrenByParent.get(lib.parentLibrarySlug) ?? [];
        list.push(lib);
        childrenByParent.set(lib.parentLibrarySlug, list);
      } else {
        orphanChildren.push(lib);
      }
    }

    const toGroup = (lib: LibraryRecord): LibraryFamilyGroup => ({
      library: lib,
      children: childrenByParent.get(lib.slug) ?? [],
    });

    const enabledTop = topLevel.filter((l) => l.isEnabled).map(toGroup);
    const enabledOrphans: LibraryFamilyGroup[] = orphanChildren
      .filter((l) => l.isEnabled)
      .map((lib) => ({ library: lib, children: [] }));

    const disabledTop = topLevel.filter((l) => !l.isEnabled).map(toGroup);
    const disabledOrphans: LibraryFamilyGroup[] = orphanChildren
      .filter((l) => !l.isEnabled)
      .map((lib) => ({ library: lib, children: [] }));

    const nextDisabledGroups = [...disabledTop, ...disabledOrphans];

    return {
      enabledGroups: [...enabledTop, ...enabledOrphans],
      disabledGroups: nextDisabledGroups,
      enabledCount: libraries.filter((l) => l.isEnabled).length,
      disabledGroupItemCount: nextDisabledGroups.reduce((sum, g) => sum + 1 + g.children.length, 0),
    };
  }, [libraries]);

  const handleToggleEnabled = useCallback(
    (lib: LibraryRecord, next: boolean) => {
      if (!repo) return;
      try {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setFeedback(null);

        if (!lib.parentLibrarySlug) {
          repo.setLibraryPreferences(lib.slug, { isEnabled: next });
          const children = libraries.filter((c) => c.parentLibrarySlug === lib.slug);
          for (const child of children) {
            if (child.isEnabled !== next) {
              repo.setLibraryPreferences(child.slug, { isEnabled: next });
            }
          }
        } else {
          if (next) {
            const parent = libraries.find((p) => p.slug === lib.parentLibrarySlug);
            if (parent && !parent.isEnabled) {
              repo.setLibraryPreferences(parent.slug, { isEnabled: true });
            }
          }
          repo.setLibraryPreferences(lib.slug, { isEnabled: next });
        }
      } catch (err) {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [repo, libraries]
  );

  const handleToggleAutoSync = useCallback(
    (lib: LibraryRecord, next: boolean) => {
      if (!repo) return;
      try {
        setFeedback(null);
        repo.setLibraryPreferences(lib.slug, { autoSyncTimeline: next });
      } catch (err) {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [repo]
  );

  const openCreateLibrary = useCallback(() => {
    setFeedback(null);
    setEditingSlug(null);
    setDefaultParentSlug(null);
    setEditorVisible(true);
  }, []);

  const openEditLibrary = useCallback((lib: LibraryRecord) => {
    setFeedback(null);
    setEditingSlug(lib.slug);
    setDefaultParentSlug(null);
    setEditorVisible(true);
  }, []);

  const handleCreateSubLibrary = useCallback((parentSlug: string) => {
    setFeedback(null);
    setEditingSlug(null);
    setDefaultParentSlug(parentSlug);
    setEditorVisible(true);
  }, []);

  const handleCloseEditor = useCallback(() => {
    setEditorVisible(false);
    setEditingSlug(null);
    setDefaultParentSlug(null);
  }, []);

  const handleEditorSaved = useCallback(
    (savedSlug: string) => {
      const saved = repo?.getLibraryBySlug(savedSlug);
      setFeedback({
        type: 'ok',
        text: saved ? `已保存「${saved.name}」的分类结构` : '已保存分类结构',
      });
    },
    [repo]
  );

  const handleEditorDeleted = useCallback(() => {
    setEditorVisible(false);
    setEditingSlug(null);
    setDefaultParentSlug(null);
    setFeedback({
      type: 'ok',
      text: '已删除该分类，可在「设置 → 最近操作记录」中随时撤销',
    });
  }, []);

  const renderFamilyCard = (group: LibraryFamilyGroup) => {
    const parentTone = ToneMap[group.library.color] ?? ToneMap.teal;

    return (
      <View key={group.library.id} style={styles.familyCard}>
        <CategoryItemRow
          library={group.library}
          isChild={Boolean(group.library.parentLibrarySlug)}
          onToggleEnabled={handleToggleEnabled}
          onToggleAutoSync={handleToggleAutoSync}
          onConfigureSchema={openEditLibrary}
        />

        {group.children.length > 0 ? (
          <View
            style={[
              styles.childrenWrap,
              { borderLeftColor: group.library.isEnabled ? parentTone.solid : Palette.borderStrong },
            ]}
          >
            {group.children.map((child, idx) => (
              <View
                key={child.id}
                style={[idx > 0 && styles.childDivider]}
              >
                <CategoryItemRow
                  library={child}
                  isChild
                  onToggleEnabled={handleToggleEnabled}
                  onToggleAutoSync={handleToggleAutoSync}
                  onConfigureSchema={openEditLibrary}
                />
              </View>
            ))}
          </View>
        ) : null}
      </View>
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
            <Feather name="arrow-left" size={19} color={Palette.inkPrimary} />
          </Pressable>

          <View style={styles.titleCenter}>
            <Text style={styles.navTitle} numberOfLines={1}>
              记录分类与结构
            </Text>
            <Text style={styles.navSubtitle} numberOfLines={1}>
              隐藏的数据表与字段设置
            </Text>
          </View>

          <View style={styles.countBadge}>
            <Text style={styles.countBadgeText}>
              {enabledCount}/{libraries.length}
            </Text>
          </View>
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(insets.bottom, 24) + 20 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {feedback ? (
          <View
            style={[
              styles.feedbackBanner,
              {
                backgroundColor:
                  feedback.type === 'ok' ? Palette.successSoft : Palette.dangerSoft,
              },
            ]}
          >
            <Text
              style={[
                styles.feedbackText,
                { color: feedback.type === 'ok' ? Palette.success : Palette.danger },
              ]}
            >
              {feedback.text}
            </Text>
            <Pressable hitSlop={8} onPress={() => setFeedback(null)}>
              <Feather
                name="x"
                size={15}
                color={feedback.type === 'ok' ? Palette.success : Palette.danger}
              />
            </Pressable>
          </View>
        ) : null}

        {/* 快捷新建 / AI 定制操作栏 */}
        <View style={styles.actionCard}>
          <View style={styles.actionRow}>
            <Pressable
              onPress={() => openOmniCapture(undefined, 'text', undefined, 'settings')}
              style={({ pressed }) => [styles.aiPrimaryBtn, pressed && styles.pressedScale]}
              accessibilityLabel="AI 定制分类"
            >
              <Text style={styles.aiPrimaryBtnText}>✨ AI 定制分类</Text>
            </Pressable>

            <Pressable
              onPress={openCreateLibrary}
              style={({ pressed }) => [styles.manualCreateBtn, pressed && styles.pressedScale]}
              accessibilityLabel="手动新建分类"
            >
              <Text style={styles.manualCreateBtnText}>+ 手动新建分类</Text>
            </Pressable>
          </View>

          {!hasApiKey ? (
            <View style={styles.keyHintRow}>
              <Feather name="key" size={12} color={Palette.warning} />
              <Text style={styles.keyHintText}>
                未配置 DeepSeek API Key，返回「设置」连接后可使用 AI 一句话定制分类
              </Text>
            </View>
          ) : null}
        </View>

        {/* 说明横幅 */}
        <View style={styles.infoBanner}>
          <Feather name="info" size={14} color={Palette.brand} style={styles.infoIcon} />
          <Text style={styles.infoBannerText}>
            开启的分类会出现在「专题」页并参与「日常」自动归类；可随时调整字段、公式、关联与视图布局。
          </Text>
        </View>

        {/* Group 1: 已启用的日常分类 */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeading}>已启用的日常分类</Text>
          <Text style={styles.sectionCount}>{enabledCount} 项已开启</Text>
        </View>

        {enabledGroups.length === 0 ? (
          <View style={styles.emptyCard}>
            <Feather name="layers" size={18} color={Palette.inkMuted} />
            <Text style={styles.emptyText}>
              当前没有已启用的分类，可在下方开启内置模板或点击上方新建分类
            </Text>
          </View>
        ) : (
          <View style={styles.groupList}>{enabledGroups.map(renderFamilyCard)}</View>
        )}

        {/* Group 2: 更多内置模板 / 未启用 */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeading}>更多内置模板 / 未启用</Text>
          <Text style={styles.sectionCount}>{disabledGroupItemCount} 项未启用</Text>
        </View>

        {disabledGroups.length === 0 ? (
          <View style={styles.emptyCard}>
            <Feather name="check-circle" size={16} color={Palette.success} />
            <Text style={styles.emptyText}>全部内置模板与分类均已启用</Text>
          </View>
        ) : (
          <View style={styles.groupList}>{disabledGroups.map(renderFamilyCard)}</View>
        )}
      </ScrollView>

      <SchemaEditorModal
        visible={editorVisible}
        existingLibrary={editingLibrary}
        defaultParentSlug={defaultParentSlug}
        onCreateSubLibrary={handleCreateSubLibrary}
        onClose={handleCloseEditor}
        onSaved={handleEditorSaved}
        onDeleted={handleEditorDeleted}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Palette.bgCanvas,
  },
  topNavOuter: {
    width: '100%',
    backgroundColor: Palette.bgSurface,
    borderBottomWidth: 1,
    borderBottomColor: Palette.borderHairline,
  },
  topNav: {
    width: '100%',
    maxWidth: 880,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Palette.bgSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleCenter: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  navTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Palette.inkPrimary,
  },
  navSubtitle: {
    fontSize: 11,
    color: Palette.inkMuted,
  },
  countBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: Palette.brandSoft,
  },
  countBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.brand,
  },
  scroll: {
    flex: 1,
  },
  container: {
    width: '100%',
    maxWidth: 880,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingTop: 14,
    gap: 12,
  },
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
  },
  feedbackText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  actionCard: {
    backgroundColor: Palette.bgSurface,
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    gap: 10,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  aiPrimaryBtn: {
    flex: 1,
    backgroundColor: Palette.brand,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiPrimaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.inkInverse,
  },
  manualCreateBtn: {
    flex: 1,
    backgroundColor: Palette.brandSoft,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manualCreateBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.brand,
  },
  keyHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Palette.warningSoft,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  keyHintText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
    color: Palette.warning,
    lineHeight: 16,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: Palette.brandSoft,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 14,
  },
  infoIcon: {
    marginTop: 2,
  },
  infoBannerText: {
    flex: 1,
    fontSize: 12,
    color: Palette.inkSecondary,
    lineHeight: 18,
    fontWeight: '500',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
    paddingHorizontal: 4,
  },
  sectionHeading: {
    fontSize: 13,
    fontWeight: '800',
    color: Palette.inkPrimary,
  },
  sectionCount: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.inkMuted,
  },
  groupList: {
    gap: 10,
  },
  familyCard: {
    backgroundColor: Palette.bgSurface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    overflow: 'hidden',
  },
  itemContainer: {
    padding: 14,
    gap: 10,
  },
  childItemContainer: {
    paddingVertical: 12,
    paddingHorizontal: 12,
    gap: 9,
  },
  childrenWrap: {
    marginLeft: 16,
    marginRight: 12,
    marginBottom: 12,
    borderLeftWidth: 2,
    borderRadius: 12,
    backgroundColor: Palette.bgCanvas,
    overflow: 'hidden',
  },
  childDivider: {
    borderTopWidth: 1,
    borderTopColor: Palette.borderHairline,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  childIconBox: {
    width: 36,
    height: 36,
    borderRadius: 11,
  },
  iconBoxMuted: {
    opacity: 0.65,
  },
  iconEmoji: {
    fontSize: 20,
  },
  childIconEmoji: {
    fontSize: 17,
  },
  itemInfoCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  itemName: {
    fontSize: 15,
    fontWeight: '700',
    color: Palette.inkPrimary,
    flexShrink: 1,
  },
  itemNameMuted: {
    color: Palette.inkSecondary,
  },
  subBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  subBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  itemDesc: {
    fontSize: 12,
    color: Palette.inkSecondary,
    lineHeight: 17,
  },
  itemMeta: {
    fontSize: 11,
    fontWeight: '600',
    color: Palette.inkMuted,
    marginTop: 1,
  },
  autoSyncRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: Palette.bgSubtle,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  autoSyncLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  autoSyncLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.inkSecondary,
  },
  itemActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  configBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: Palette.bgSubtle,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
  },
  configBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  emptyCard: {
    backgroundColor: Palette.bgSurface,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  emptyText: {
    flex: 1,
    fontSize: 12,
    color: Palette.inkMuted,
    lineHeight: 18,
  },
  pressedScale: {
    opacity: 0.82,
    transform: [{ scale: 0.97 }],
  },
  pressedSoft: {
    opacity: 0.75,
  },
});
