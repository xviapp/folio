import Feather from '@expo/vector-icons/Feather';
import React, { useState } from 'react';
import {
  LayoutAnimation,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { ThemeTokens } from '@/constants/design-tokens';
import { ACCENT_TONES, CURATED_EMOJIS } from '@/constants/schema-meta';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { LibraryRecord } from '@/db/models';
import type { AccentTone } from '@/schema/view-dsl';

export interface BasicSettingsTabProps {
  width: number;
  existingLibrary?: LibraryRecord | null;
  name: string;
  description: string;
  aiPrompt: string;
  icon: string;
  color: AccentTone;
  parentLibrarySlug: string;
  showOnHome: boolean;
  autoSyncTimeline: boolean;
  autoOrganize: boolean;
  parentCandidates: LibraryRecord[];
  onOpenAiArchitect?: () => void;
  onChangeName: (name: string) => void;
  onChangeDescription: (description: string) => void;
  onChangeAiPrompt: (aiPrompt: string) => void;
  onChangeIcon: (icon: string) => void;
  onChangeColor: (color: AccentTone) => void;
  onSelectParent: (slug: string) => void;
  onChangeShowOnHome: (show: boolean) => void;
  onChangeAutoSyncTimeline: (sync: boolean) => void;
  onChangeAutoOrganize: (autoOrganize: boolean) => void;
  onCreateSubLibrary?: (parentSlug: string) => void;
  onDeleteLibrary: () => void;
}

export function BasicSettingsTab({
  width,
  existingLibrary,
  name,
  description,
  aiPrompt,
  icon,
  color,
  parentLibrarySlug,
  showOnHome,
  autoSyncTimeline,
  autoOrganize,
  parentCandidates,
  onOpenAiArchitect,
  onChangeName,
  onChangeDescription,
  onChangeAiPrompt,
  onChangeIcon,
  onChangeColor,
  onSelectParent,
  onChangeShowOnHome,
  onChangeAutoSyncTimeline,
  onChangeAutoOrganize,
  onCreateSubLibrary,
  onDeleteLibrary,
}: BasicSettingsTabProps) {
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const tone = tones[color] ?? tones.teal;

  return (
    <ScrollView
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
      style={{ width }}
      contentContainerStyle={styles.scrollContent}
    >
      {/* 跳转到安全的 Diff 预览 AI 定制流 */}
      {existingLibrary && onOpenAiArchitect ? (
        <Pressable
          onPress={onOpenAiArchitect}
          style={({ pressed }) => [styles.aiLaunchBtn, pressed && styles.pressedSoft]}
          accessibilityLabel="让 AI 协助调整此分类"
        >
          <View style={styles.aiLaunchLeft}>
            <Text style={styles.aiLaunchTitle}>✨ 让 AI 协助调整此分类</Text>
            <Text style={styles.aiLaunchSub}>
              用自然语言增改字段、视图或统计，应用前可预览变更对比
            </Text>
          </View>
          <Feather name="chevron-right" size={16} color={colors.brand} />
        </Pressable>
      ) : null}

      {/* 名称与样式 */}
      <Text style={styles.sectionTitle}>名称与样式</Text>
      <View style={styles.rowGap}>
        <Pressable
          onPress={() => {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setEmojiPickerOpen((v) => !v);
          }}
          style={({ pressed }) => [
            styles.emojiTriggerBtn,
            emojiPickerOpen && styles.emojiTriggerBtnOpen,
            pressed && { opacity: 0.78 },
          ]}
          accessibilityLabel="选择分类图标"
        >
          <Text style={styles.emojiTriggerText}>{icon || '📒'}</Text>
        </Pressable>
        <TextInput
          value={name}
          onChangeText={onChangeName}
          placeholder="分类名称（如 阅读记录）"
          placeholderTextColor={colors.inkMuted}
          style={[styles.input, { flex: 1 }]}
        />
      </View>

      {emojiPickerOpen ? (
        <View style={styles.emojiPanel}>
          <View style={styles.emojiGrid}>
            {CURATED_EMOJIS.map((em) => {
              const active = icon === em;
              return (
                <Pressable
                  key={em}
                  onPress={() => {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    onChangeIcon(em);
                    setEmojiPickerOpen(false);
                  }}
                  style={({ pressed }) => [
                    styles.emojiCell,
                    active && styles.emojiCellActive,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Text style={styles.emojiCellText}>{em}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.customEmojiRow}>
            <Text style={styles.subFieldHint}>自定义图标：</Text>
            <TextInput
              value={icon}
              onChangeText={onChangeIcon}
              maxLength={2}
              placeholder="输入 Emoji"
              placeholderTextColor={colors.inkMuted}
              style={[styles.smallInput, { width: 96, textAlign: 'center' }]}
            />
          </View>
        </View>
      ) : null}

      <View style={styles.tonesRow}>
        {ACCENT_TONES.map((t) => {
          const active = color === t;
          return (
            <Pressable
              key={t}
              onPress={() => onChangeColor(t)}
              style={[
                styles.toneCircle,
                { backgroundColor: tones[t].solid },
                active && styles.toneCircleActive,
              ]}
            />
          );
        })}
      </View>

      <TextInput
        value={description}
        onChangeText={onChangeDescription}
        placeholder="分类简介（可选，展示在界面卡片上）"
        placeholderTextColor={colors.inkMuted}
        maxLength={120}
        style={styles.input}
      />

      {/* AI 识别与日常联动 */}
      <View style={styles.optionBox}>
        <Text style={styles.sectionTitle}>AI 识别与日常联动</Text>

        <View style={styles.switchRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.switchTitle}>参与日常 AI 自动归类</Text>
            <Text style={styles.switchDesc}>
              开启后，随手记日常时 AI 会按规则自动提取并归入本分类；关闭后仅作静态参考供关联引用
            </Text>
          </View>
          <Switch
            value={autoOrganize}
            onValueChange={onChangeAutoOrganize}
            trackColor={{ false: colors.borderStrong, true: tone.solid }}
          />
        </View>

        <View style={styles.aiPromptBlock}>
          <View style={styles.aiPromptHeader}>
            <Feather name="cpu" size={13} color={colors.brand} />
            <Text style={styles.aiPromptLabel}>AI 专属识别与操作规则（Prompt）</Text>
          </View>
          <TextInput
            value={aiPrompt}
            onChangeText={onChangeAiPrompt}
            multiline
            textAlignVertical="top"
            maxLength={500}
            placeholder="告诉 AI 什么内容该归入或排除、拍照重点提取什么、跨表联动或统计口径（例：仅记录周末长跑打卡，日常散步不归入）..."
            placeholderTextColor={colors.inkMuted}
            style={styles.aiPromptInput}
          />
        </View>

        <View style={[styles.switchRow, styles.switchRowDivider]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.switchTitle}>手动录入自动同步到日常</Text>
            <Text style={styles.switchDesc}>
              在专题页或详情页直接新增记录时，自动同步生成一条日常动态
            </Text>
          </View>
          <Switch
            value={autoSyncTimeline}
            onValueChange={onChangeAutoSyncTimeline}
            trackColor={{ false: colors.borderStrong, true: tone.solid }}
          />
        </View>
      </View>

      {/* 归属与层级 */}
      {parentCandidates.length > 0 ? (
        <View style={styles.optionBox}>
          <Text style={styles.sectionTitle}>归属与层级</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.typeChipsRow}>
              <Pressable
                onPress={() => onSelectParent('')}
                style={[styles.typeChip, !parentLibrarySlug && styles.typeChipActive]}
              >
                <Text
                  style={[
                    styles.typeChipText,
                    !parentLibrarySlug && styles.typeChipTextActive,
                  ]}
                >
                  独立主分类
                </Text>
              </Pressable>
              {parentCandidates.map((cand) => {
                const active = parentLibrarySlug === cand.slug;
                return (
                  <Pressable
                    key={cand.slug}
                    onPress={() => onSelectParent(cand.slug)}
                    style={[styles.typeChip, active && styles.typeChipActive]}
                  >
                    <Text style={[styles.typeChipText, active && styles.typeChipTextActive]}>
                      归属：{cand.icon} {cand.name}
                      {!cand.isEnabled ? '（已停用）' : ''}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>

          {parentLibrarySlug ? (
            <View style={[styles.switchRow, styles.switchRowDivider]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.switchTitle}>在「专题」页独立显示卡片</Text>
                <Text style={styles.switchDesc}>
                  关闭后将收纳进主分类内部切换栏与记录详情时间轴中
                </Text>
              </View>
              <Switch
                value={showOnHome}
                onValueChange={onChangeShowOnHome}
                trackColor={{ false: colors.borderStrong, true: tone.solid }}
              />
            </View>
          ) : null}

          {existingLibrary && !parentLibrarySlug && onCreateSubLibrary ? (
            <Pressable
              onPress={() => onCreateSubLibrary(existingLibrary.slug)}
              style={styles.spawnSubBtn}
            >
              <Feather name="corner-down-right" size={14} color={colors.brand} />
              <Text style={styles.spawnSubText}>
                为「{existingLibrary.name}」新建子分类（如阅读记录 / 跟进流水）
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* 删除分类 */}
      {existingLibrary ? (
        <View style={styles.dangerBox}>
          <Text style={styles.dangerTitle}>删除分类</Text>
          <Text style={styles.dangerHint}>
            将删除「{existingLibrary.name}」及里面的全部 {existingLibrary.entryCount}{' '}
            条记录。删除前会自动留存一份备份，可在「设置 → 最近操作记录」里随时撤销。
          </Text>
          {confirmDelete ? (
            <View style={styles.dangerActionsRow}>
              <Pressable onPress={() => setConfirmDelete(false)} style={styles.dangerCancelBtn}>
                <Text style={styles.dangerCancelText}>先不删</Text>
              </Pressable>
              <Pressable onPress={onDeleteLibrary} style={styles.dangerConfirmBtn}>
                <Feather name="trash-2" size={14} color={colors.inkInverse} />
                <Text style={styles.dangerConfirmText}>确认删除</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable onPress={() => setConfirmDelete(true)} style={styles.dangerTriggerBtn}>
              <Feather name="trash-2" size={14} color={colors.danger} />
              <Text style={styles.dangerTriggerText}>删除此分类</Text>
            </Pressable>
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    scrollContent: {
      paddingHorizontal: 18,
      paddingVertical: 14,
      gap: 12,
    },
    aiLaunchBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      backgroundColor: colors.brandSoft,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 14,
    },
    aiLaunchLeft: {
      flex: 1,
      gap: 2,
    },
    aiLaunchTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.brand,
    },
    aiLaunchSub: {
      fontSize: 11,
      color: colors.inkSecondary,
      lineHeight: 16,
    },
    pressedSoft: {
      opacity: 0.78,
    },
    sectionTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.inkPrimary,
      marginTop: 2,
    },
    rowGap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    input: {
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      color: colors.inkPrimary,
    },
    smallInput: {
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 13,
      color: colors.inkPrimary,
    },
    emojiTriggerBtn: {
      width: 52,
      height: 44,
      borderRadius: 12,
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emojiTriggerBtnOpen: {
      backgroundColor: colors.brandSoft,
      borderColor: colors.brand,
    },
    emojiTriggerText: {
      fontSize: 22,
    },
    emojiPanel: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 14,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 10,
    },
    emojiGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    emojiCell: {
      width: '15%',
      flexGrow: 1,
      height: 38,
      borderRadius: 10,
      backgroundColor: colors.bgSurface,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    emojiCellActive: {
      backgroundColor: colors.brandSoft,
      borderColor: colors.brand,
    },
    emojiCellText: {
      fontSize: 19,
    },
    customEmojiRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
    },
    subFieldHint: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    tonesRow: {
      flexDirection: 'row',
      gap: 12,
      paddingVertical: 4,
    },
    toneCircle: {
      width: 28,
      height: 28,
      borderRadius: 14,
    },
    toneCircleActive: {
      borderWidth: 3,
      borderColor: colors.inkPrimary,
    },
    optionBox: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 10,
    },
    typeChipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    typeChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    typeChipActive: {
      backgroundColor: colors.brand,
      borderColor: colors.brand,
    },
    typeChipText: {
      fontSize: 12,
      color: colors.inkSecondary,
      fontWeight: '600',
    },
    typeChipTextActive: {
      color: colors.inkInverse,
    },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    switchRowDivider: {
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
    },
    switchTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    switchDesc: {
      fontSize: 11,
      color: colors.inkMuted,
      lineHeight: 16,
    },
    spawnSubBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.brandSoft,
      paddingHorizontal: 11,
      paddingVertical: 9,
      borderRadius: 10,
    },
    spawnSubText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand,
    },
    aiPromptBlock: {
      gap: 6,
      paddingTop: 2,
    },
    aiPromptHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    aiPromptLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    aiPromptInput: {
      minHeight: 76,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      borderRadius: 11,
      paddingHorizontal: 11,
      paddingVertical: 9,
      fontSize: 13,
      lineHeight: 19,
      color: colors.inkPrimary,
    },
    dangerBox: {
      marginTop: 8,
      backgroundColor: colors.dangerSoft,
      borderRadius: 14,
      padding: 14,
      gap: 8,
    },
    dangerTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.danger,
    },
    dangerHint: {
      fontSize: 12,
      color: colors.inkSecondary,
      lineHeight: 18,
    },
    dangerTriggerBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.danger,
      paddingVertical: 10,
      borderRadius: 10,
      marginTop: 2,
    },
    dangerTriggerText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.danger,
    },
    dangerActionsRow: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 2,
    },
    dangerCancelBtn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: colors.bgSurface,
    },
    dangerCancelText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    dangerConfirmBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: colors.danger,
    },
    dangerConfirmText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkInverse,
    },
  });
