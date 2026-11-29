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
import type { ThemeTokens } from '@/constants/design-tokens';
import { readAtRevision, useOmniModalActions, useRepository } from '@/context/omni-context';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { BuiltInExtensionTemplate, LibraryRecord } from '@/db/models';
import { useSafeNavigation } from '@/utils/navigation';

interface LibraryFamilyGroup {
  library: LibraryRecord;
  children: LibraryRecord[];
  parentName?: string;
}

interface CategoryItemRowProps {
  library: LibraryRecord;
  isChild?: boolean;
  detachedParentName?: string;
  onToggleEnabled: (lib: LibraryRecord, next: boolean) => void;
  onConfigureSchema: (lib: LibraryRecord) => void;
}

function CategoryItemRow({
  library,
  isChild = false,
  detachedParentName,
  onToggleEnabled,
  onConfigureSchema,
}: CategoryItemRowProps) {
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);
  const tone = tones[library.color] ?? tones.teal;
  const enabled = library.isEnabled;

  return (
    <View style={[styles.itemContainer, isChild && styles.childItemContainer]}>
      <View style={styles.itemHeaderRow}>
        <Pressable
          onPress={() => onConfigureSchema(library)}
          style={({ pressed }) => [styles.itemBodyPressable, pressed && styles.pressedSoft]}
          accessibilityLabel={`配置 ${library.name} 字段与视图`}
        >
          <View
            style={[
              styles.iconBox,
              isChild && styles.childIconBox,
              { backgroundColor: tone.soft },
              !enabled && styles.iconBoxMuted,
            ]}
          >
            <Text style={[styles.iconEmoji, isChild && styles.childIconEmoji]}>
              {library.icon}
            </Text>
          </View>

          <View style={styles.itemInfoCol}>
            <View style={styles.itemTitleRow}>
              {isChild && !detachedParentName ? (
                <Feather name="corner-down-right" size={13} color={colors.inkMuted} />
              ) : null}
              <Text
                style={[styles.itemName, !enabled && styles.itemNameMuted]}
                numberOfLines={1}
              >
                {library.name}
              </Text>
              {detachedParentName ? (
                <View style={[styles.subBadge, { backgroundColor: colors.bgSubtle }]}>
                  <Text style={[styles.subBadgeText, { color: colors.inkSecondary }]}>
                    归属 {detachedParentName}
                  </Text>
                </View>
              ) : library.parentLibrarySlug ? (
                <View style={[styles.subBadge, { backgroundColor: tone.soft }]}>
                  <Text style={[styles.subBadgeText, { color: tone.ink }]}>子分类</Text>
                </View>
              ) : null}
            </View>

            {library.description ? (
              <Text style={styles.itemDesc} numberOfLines={2}>
                {library.description}
              </Text>
            ) : null}

            <View style={styles.itemMetaRow}>
              <Text style={styles.itemMeta} numberOfLines={1}>
                {library.entryCount} 条记录 · {library.fields.length} 字段 ·{' '}
                {library.viewList.length} 视图
                {!library.autoOrganize ? ' · 不自动归类' : library.aiPrompt ? ' · 含AI规则' : ''}
                {!library.autoSyncTimeline ? ' · 不同步日常' : ''}
              </Text>
              <View style={styles.configCue}>
                <Text style={[styles.configCueText, enabled && { color: tone.ink }]}>配置</Text>
                <Feather
                  name="chevron-right"
                  size={13}
                  color={enabled ? tone.ink : colors.inkMuted}
                />
              </View>
            </View>
          </View>
        </Pressable>

        <View style={styles.switchWrap}>
          <Switch
            value={enabled}
            onValueChange={(next) => onToggleEnabled(library, next)}
            trackColor={{ false: colors.borderStrong, true: tone.solid }}
            accessibilityLabel={`${enabled ? '停用' : '启用'} ${library.name}`}
          />
        </View>
      </View>
    </View>
  );
}

export default function SettingsCategoriesScreen() {
  const nav = useSafeNavigation();
  const insets = useSafeAreaInsets();
  const { repo, libraries, revision, hasApiKey } = useRepository();
  const { openOmniCapture } = useOmniModalActions();
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);

  const [editorVisible, setEditorVisible] = useState(false);
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [defaultParentSlug, setDefaultParentSlug] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const editingLibrary = useMemo(
    () => (editingSlug ? (libraries.find((l) => l.slug === editingSlug) ?? null) : null),
    [libraries, editingSlug]
  );

  const availableExtensions = useMemo(
    () => readAtRevision(repo, revision, (r) => r.listAvailableExtensionTemplates(), []),
    [repo, revision]
  );

  const { enabledGroups, disabledGroups, enabledCount, disabledCount } = useMemo(() => {
    const topLevel = libraries.filter((l) => !l.parentLibrarySlug);
    const topLevelBySlug = new Map(topLevel.map((l) => [l.slug, l]));

    const childrenByParent = new Map<string, LibraryRecord[]>();
    const orphanChildren: LibraryRecord[] = [];

    for (const lib of libraries) {
      if (!lib.parentLibrarySlug) continue;
      if (topLevelBySlug.has(lib.parentLibrarySlug)) {
        const list = childrenByParent.get(lib.parentLibrarySlug) ?? [];
        list.push(lib);
        childrenByParent.set(lib.parentLibrarySlug, list);
      } else {
        orphanChildren.push(lib);
      }
    }

    const nextEnabledGroups: LibraryFamilyGroup[] = [];
    const nextDisabledGroups: LibraryFamilyGroup[] = [];

    for (const parent of topLevel) {
      const allChildren = childrenByParent.get(parent.slug) ?? [];
      if (parent.isEnabled) {
        const enabledChildren = allChildren.filter((c) => c.isEnabled);
        const disabledChildren = allChildren.filter((c) => !c.isEnabled);
        nextEnabledGroups.push({ library: parent, children: enabledChildren });
        for (const dc of disabledChildren) {
          nextDisabledGroups.push({ library: dc, children: [], parentName: parent.name });
        }
      } else {
        const disabledChildren = allChildren.filter((c) => !c.isEnabled);
        const enabledChildren = allChildren.filter((c) => c.isEnabled);
        nextDisabledGroups.push({ library: parent, children: disabledChildren });
        for (const ec of enabledChildren) {
          nextEnabledGroups.push({ library: ec, children: [], parentName: parent.name });
        }
      }
    }

    for (const orphan of orphanChildren) {
      if (orphan.isEnabled) {
        nextEnabledGroups.push({ library: orphan, children: [] });
      } else {
        nextDisabledGroups.push({ library: orphan, children: [] });
      }
    }

    const nextEnabledCount = libraries.filter((l) => l.isEnabled).length;
    const nextDisabledCount = libraries.length - nextEnabledCount;

    return {
      enabledGroups: nextEnabledGroups,
      disabledGroups: nextDisabledGroups,
      enabledCount: nextEnabledCount,
      disabledCount: nextDisabledCount,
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

  const handleInstallExtension = useCallback(
    (tpl: BuiltInExtensionTemplate) => {
      if (!repo) return;
      try {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        const installedSlugs = repo.installExtensionTemplate(tpl.key);
        if (installedSlugs.length > 0) {
          setFeedback({
            type: 'ok',
            text:
              installedSlugs.length > 1
                ? `已启用「${tpl.name}」（共添加 ${installedSlugs.length} 个联动分类）`
                : `已启用「${tpl.name}」，现已加入专题与日常自动归类`,
          });
        }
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
    const parentTone = tones[group.library.color] ?? tones.teal;

    return (
      <View key={group.library.id} style={styles.familyCard}>
        <CategoryItemRow
          library={group.library}
          isChild={Boolean(group.library.parentLibrarySlug) && !group.parentName}
          detachedParentName={group.parentName}
          onToggleEnabled={handleToggleEnabled}
          onConfigureSchema={openEditLibrary}
        />

        {group.children.length > 0 ? (
          <View
            style={[
              styles.childrenWrap,
              { borderLeftColor: group.library.isEnabled ? parentTone.solid : colors.borderStrong },
            ]}
          >
            {group.children.map((child, idx) => (
              <View key={child.id} style={[idx > 0 && styles.childDivider]}>
                <CategoryItemRow
                  library={child}
                  isChild
                  onToggleEnabled={handleToggleEnabled}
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
            <Feather name="arrow-left" size={19} color={colors.inkPrimary} />
          </Pressable>

          <View style={styles.titleCenter}>
            <Text style={styles.navTitle} numberOfLines={1}>
              分类与扩展模板
            </Text>
            <Text style={styles.navSubtitle} numberOfLines={1}>
              分类开关、扩展模板与字段视图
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
                  feedback.type === 'ok' ? colors.successSoft : colors.dangerSoft,
              },
            ]}
          >
            <Text
              style={[
                styles.feedbackText,
                { color: feedback.type === 'ok' ? colors.success : colors.danger },
              ]}
            >
              {feedback.text}
            </Text>
            <Pressable hitSlop={8} onPress={() => setFeedback(null)}>
              <Feather
                name="x"
                size={15}
                color={feedback.type === 'ok' ? colors.success : colors.danger}
              />
            </Pressable>
          </View>
        ) : null}

        {/* 快捷新建 / AI 定制操作栏 */}
        <View style={styles.actionCard}>
          <View style={styles.actionRow}>
            <Pressable
              onPress={() => openOmniCapture(undefined, 'text', 'settings')}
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
            <Pressable
              onPress={() => nav.navigate('/(tabs)/settings')}
              accessibilityRole="button"
              accessibilityLabel="前往设置配置 DeepSeek API Key"
              style={({ pressed }) => [styles.keyHintRow, pressed && { opacity: 0.72 }]}
            >
              <Feather name="key" size={12} color={colors.warning} />
              <Text style={styles.keyHintText}>
                未配置 DeepSeek API Key，前往「设置」连接后可使用 AI 一句话定制分类 →
              </Text>
            </Pressable>
          ) : null}
        </View>

        {/* 说明横幅 */}
        <View style={styles.infoBanner}>
          <Feather name="info" size={14} color={colors.brand} style={styles.infoIcon} />
          <Text style={styles.infoBannerText}>
            点击分类卡片即可调整字段、视图与自动同步设置；开启的分类会出现在「专题」页并参与「日常」自动归类。
          </Text>
        </View>

        {/* Group 1: 已启用的日常分类 */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeading}>已启用的分类</Text>
          <Text style={styles.sectionCount}>{enabledCount} 项已开启</Text>
        </View>

        {enabledGroups.length === 0 ? (
          <View style={styles.emptyCard}>
            <Feather name="layers" size={18} color={colors.inkMuted} />
            <Text style={styles.emptyText}>
              当前没有已启用的分类，可在下方启用扩展模板或点击上方新建分类
            </Text>
          </View>
        ) : (
          <View style={styles.groupList}>{enabledGroups.map(renderFamilyCard)}</View>
        )}

        {/* Group 2: 扩展模板库（按需启用） */}
        {availableExtensions.length > 0 ? (
          <>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeading}>扩展模板库（按需启用）</Text>
              <Text style={styles.sectionCount}>{availableExtensions.length} 个可启用</Text>
            </View>

            <View style={styles.groupList}>
              {availableExtensions.map((tpl) => {
                const tplTone = tones[tpl.color] ?? tones.teal;
                return (
                  <View key={tpl.key} style={styles.extCard}>
                    <View style={[styles.iconBox, { backgroundColor: tplTone.soft }]}>
                      <Text style={styles.iconEmoji}>{tpl.icon}</Text>
                    </View>

                    <View style={styles.itemInfoCol}>
                      <View style={styles.itemTitleRow}>
                        <Text style={styles.itemName} numberOfLines={1}>
                          {tpl.name}
                        </Text>
                        {tpl.libraries.length > 1 ? (
                          <View style={[styles.subBadge, { backgroundColor: tplTone.soft }]}>
                            <Text style={[styles.subBadgeText, { color: tplTone.ink }]}>
                              含 {tpl.libraries.length} 个联动分类
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.itemDesc} numberOfLines={2}>
                        {tpl.description}
                      </Text>
                    </View>

                    <Pressable
                      onPress={() => handleInstallExtension(tpl)}
                      style={({ pressed }) => [
                        styles.extInstallBtn,
                        { backgroundColor: tplTone.solid },
                        pressed && styles.pressedScale,
                      ]}
                      accessibilityLabel={`启用扩展模板 ${tpl.name}`}
                    >
                      <Text style={styles.extInstallBtnText}>+ 启用</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </>
        ) : null}

        {/* Group 3: 已停用的分类（仅存在已停用分类时展示） */}
        {disabledCount > 0 ? (
          <>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeading}>已停用的分类</Text>
              <Text style={styles.sectionCount}>{disabledCount} 项已停用</Text>
            </View>
            <View style={styles.groupList}>{disabledGroups.map(renderFamilyCard)}</View>
          </>
        ) : null}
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

const createStyles = ({ colors }: ThemeTokens) =>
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
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    iconCircle: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.bgSubtle,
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
      color: colors.inkPrimary,
    },
    navSubtitle: {
      fontSize: 11,
      color: colors.inkMuted,
    },
    countBadge: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: colors.brandSoft,
    },
    countBadgeText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand,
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
      backgroundColor: colors.bgSurface,
      borderRadius: 18,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 10,
    },
    actionRow: {
      flexDirection: 'row',
      gap: 10,
    },
    aiPrimaryBtn: {
      flex: 1,
      backgroundColor: colors.brand,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
    },
    aiPrimaryBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkInverse,
    },
    manualCreateBtn: {
      flex: 1,
      backgroundColor: colors.brandSoft,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
    },
    manualCreateBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.brand,
    },
    keyHintRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.warningSoft,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 10,
    },
    keyHintText: {
      flex: 1,
      fontSize: 11,
      fontWeight: '600',
      color: colors.warning,
      lineHeight: 16,
    },
    infoBanner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      backgroundColor: colors.brandSoft,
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
      color: colors.inkSecondary,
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
      color: colors.inkPrimary,
    },
    sectionCount: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    groupList: {
      gap: 10,
    },
    familyCard: {
      backgroundColor: colors.bgSurface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      overflow: 'hidden',
    },
    itemContainer: {
      padding: 14,
    },
    childItemContainer: {
      paddingVertical: 12,
      paddingHorizontal: 12,
    },
    childrenWrap: {
      marginLeft: 16,
      marginRight: 12,
      marginBottom: 12,
      borderLeftWidth: 2,
      borderRadius: 12,
      backgroundColor: colors.bgCanvas,
      overflow: 'hidden',
    },
    childDivider: {
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
    },
    itemHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    itemBodyPressable: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
      minWidth: 0,
    },
    switchWrap: {
      flexShrink: 0,
      justifyContent: 'center',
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
      color: colors.inkPrimary,
      flexShrink: 1,
    },
    itemNameMuted: {
      color: colors.inkSecondary,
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
      color: colors.inkSecondary,
      lineHeight: 17,
    },
    itemMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      marginTop: 2,
    },
    itemMeta: {
      flex: 1,
      fontSize: 11,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    configCue: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 1,
      flexShrink: 0,
    },
    configCueText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.inkMuted,
    },
    extCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: colors.bgSurface,
      borderRadius: 18,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    extInstallBtn: {
      paddingHorizontal: 13,
      paddingVertical: 8,
      borderRadius: 999,
      flexShrink: 0,
    },
    extInstallBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkInverse,
    },
    emptyCard: {
      backgroundColor: colors.bgSurface,
      borderRadius: 16,
      padding: 20,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    emptyText: {
      fontSize: 13,
      color: colors.inkMuted,
      textAlign: 'center',
      lineHeight: 19,
    },
    pressedScale: {
      opacity: 0.78,
      transform: [{ scale: 0.96 }],
    },
    pressedSoft: {
      opacity: 0.75,
    },
  });
