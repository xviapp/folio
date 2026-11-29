import Feather from '@expo/vector-icons/Feather';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ArchitectPlan } from '@/ai/schemas';
import type { ThemeTokens } from '@/constants/design-tokens';
import { FIELD_TYPE_META } from '@/constants/schema-meta';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { ArchitectLibraryDiff, LibraryRecord } from '@/db/models';

export interface ArchitectPlanViewProps {
  plan: ArchitectPlan;
  diffs: ArchitectLibraryDiff[];
  hasDestructiveChanges: boolean;
  existingSlugs: Set<string>;
  libMap: Map<string, LibraryRecord>;
}

export function ArchitectPlanView({
  plan,
  diffs,
  hasDestructiveChanges,
  existingSlugs,
  libMap,
}: ArchitectPlanViewProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.resultSection}>
      <Text style={styles.sectionTitle}>方案预览（确认前不会改动数据）</Text>
      <Text style={styles.summaryText}>{plan.summary}</Text>

      {diffs.length > 0 ? (
        <View style={[styles.diffWarnBanner, hasDestructiveChanges && styles.diffDangerBanner]}>
          <Feather
            name="alert-triangle"
            size={15}
            color={hasDestructiveChanges ? colors.danger : colors.warning}
          />
          <View style={{ flex: 1, gap: 3 }}>
            <Text
              style={[styles.diffWarnTitle, hasDestructiveChanges && { color: colors.danger }]}
            >
              {hasDestructiveChanges
                ? '注意：此方案会移除或改动已有字段类型，旧记录中对应值可能无法显示或保存'
                : '存量字段变更提示'}
            </Text>
            {diffs.map((d) => (
              <Text key={d.slug} style={styles.diffWarnLine}>
                • {d.name}（{d.entryCount} 条记录）：
                {[
                  d.removedFields.length > 0
                    ? `移除 ${d.removedFields.map((f) => f.label).join('、')}`
                    : '',
                  d.typeChangedFields.length > 0
                    ? `类型变更 ${d.typeChangedFields
                        .map(
                          (f) =>
                            `${f.label}(${FIELD_TYPE_META[f.fromType].label}→${FIELD_TYPE_META[f.toType].label})`
                        )
                        .join('、')}`
                    : '',
                  d.newlyRequiredFields.length > 0
                    ? `新增必填 ${d.newlyRequiredFields.map((f) => f.label).join('、')}`
                    : '',
                ]
                  .filter(Boolean)
                  .join('；')}
              </Text>
            ))}
          </View>
        </View>
      ) : null}

      {plan.libraries.map((bp) => {
        const isUpdate = existingSlugs.has(bp.slug);
        const parentLibName = bp.parentLibrarySlug
          ? (plan.libraries.find((x) => x.slug === bp.parentLibrarySlug)?.name ??
            libMap.get(bp.parentLibrarySlug)?.name ??
            bp.parentLibrarySlug)
          : null;

        const previewViews =
          bp.viewList && bp.viewList.length > 0
            ? bp.viewList
            : [
                { name: '列表', viewType: 'card' as const },
                ...(bp.views.gallery ? [{ name: '画廊', viewType: 'gallery' as const }] : []),
                ...(bp.views.calendar ? [{ name: '日历', viewType: 'calendar' as const }] : []),
              ];

        return (
          <View key={bp.slug} style={styles.resultCard}>
            <View style={styles.draftHeader}>
              <View style={styles.planLibTitleRow}>
                <Text style={styles.draftLibBadge}>
                  {bp.icon} {bp.name}
                </Text>
                {parentLibName ? (
                  <View style={styles.subLibBadge}>
                    <Text style={styles.subLibBadgeText}>
                      附属 · {parentLibName}
                      {bp.showOnHome === false ? '（收纳）' : ''}
                    </Text>
                  </View>
                ) : null}
              </View>
              <View
                style={[
                  styles.opBadge,
                  { backgroundColor: isUpdate ? colors.infoSoft : colors.successSoft },
                ]}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: isUpdate ? colors.info : colors.success,
                  }}
                >
                  {isUpdate ? '更新' : '新建'}
                </Text>
              </View>
            </View>

            <View style={styles.planViewsRow}>
              <Feather name="layout" size={12} color={colors.brand} />
              <Text style={styles.planViewsLabel}>视图：</Text>
              {previewViews.map((v, vi) => (
                <View key={`${v.viewType}_${vi}`} style={styles.planViewBadge}>
                  <Text style={styles.planViewBadgeText}>{v.name}</Text>
                </View>
              ))}
            </View>

            {bp.aiPrompt?.trim() || bp.autoOrganize === false ? (
              <View style={styles.aiPromptPreviewBox}>
                <Feather name="cpu" size={12} color={colors.brand} style={{ marginTop: 2 }} />
                <Text style={styles.aiPromptPreviewText}>
                  {bp.autoOrganize === false ? '【仅作参考关联，不自动建稿】' : ''}
                  {bp.aiPrompt?.trim() || ''}
                </Text>
              </View>
            ) : null}

            <View style={styles.fieldsWrap}>
              {bp.fields.map((f) => (
                <View key={f.key} style={styles.fieldChip}>
                  <Text style={styles.fieldChipText}>
                    {f.label} · {f.multiline ? '多行文本' : FIELD_TYPE_META[f.type]?.label ?? f.type}
                    {f.aiHint?.trim() ? ' · 含AI提示' : ''}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        );
      })}

      {plan.dashboardWidgets.length > 0 ? (
        <Text style={styles.assistantNote}>
          同时会在统计页添加 {plan.dashboardWidgets.length} 张配套图表
        </Text>
      ) : null}

      {(plan.reminderRules?.length ?? 0) > 0 ? (
        <View style={styles.resultCard}>
          <View style={styles.planViewsRow}>
            <Feather name="bell" size={13} color={colors.brand} />
            <Text style={styles.draftLibBadge}>
              配套提醒与激励（{plan.reminderRules!.length} 条）
            </Text>
          </View>
          {plan.reminderRules!.map((rule, idx) => {
            const targetName = rule.librarySlug
              ? (plan.libraries.find((l) => l.slug === rule.librarySlug)?.name ??
                libMap.get(rule.librarySlug)?.name ??
                rule.librarySlug)
              : '日常通用日程';
            const freqText =
              rule.scheduleType === 'weekly' ? '每周指定日' : '每天';
            const modeText =
              rule.mode === 'ai_prompt' ? 'AI 分析提醒' : '快捷打卡';
            const detailText =
              rule.mode === 'ai_prompt'
                ? rule.checkPrompt?.trim()
                : rule.remindText?.trim();

            return (
              <View key={`${rule.title}_${idx}`} style={styles.aiPromptPreviewBox}>
                <Feather
                  name={rule.mode === 'ai_prompt' ? 'cpu' : 'check-circle'}
                  size={12}
                  color={colors.brand}
                  style={{ marginTop: 2 }}
                />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.reminderRuleTitle}>
                    {rule.title} · {targetName} · {freqText} {rule.timeHHmm ?? '21:00'}（{modeText}）
                  </Text>
                  {detailText ? (
                    <Text style={styles.aiPromptPreviewText}>{detailText}</Text>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    resultSection: {
      gap: 10,
    },
    sectionTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    summaryText: {
      fontSize: 13,
      color: colors.inkSecondary,
      lineHeight: 20,
    },
    assistantNote: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.brand,
    },
    diffWarnBanner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      backgroundColor: colors.warningSoft,
      padding: 12,
      borderRadius: 12,
    },
    diffDangerBanner: {
      backgroundColor: colors.dangerSoft,
    },
    diffWarnTitle: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.warning,
      lineHeight: 17,
    },
    diffWarnLine: {
      fontSize: 12,
      color: colors.inkSecondary,
      lineHeight: 17,
    },
    resultCard: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 14,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 8,
    },
    draftHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    planLibTitleRow: {
      flex: 1,
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    draftLibBadge: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    subLibBadge: {
      backgroundColor: colors.brandSoft,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
    },
    subLibBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
    },
    opBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
    },
    planViewsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    planViewsLabel: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    planViewBadge: {
      backgroundColor: colors.brandSoft,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
    },
    planViewBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
    },
    fieldsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    aiPromptPreviewBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 6,
      backgroundColor: colors.bgSurface,
      borderRadius: 9,
      paddingHorizontal: 9,
      paddingVertical: 7,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    aiPromptPreviewText: {
      flex: 1,
      fontSize: 11,
      lineHeight: 16,
      color: colors.inkSecondary,
    },
    reminderRuleTitle: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    fieldChip: {
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
    },
    fieldChipText: {
      fontSize: 11,
      color: colors.inkSecondary,
      fontWeight: '600',
    },
  });
