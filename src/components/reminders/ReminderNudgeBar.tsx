import Feather from '@expo/vector-icons/Feather';
import React, { useState } from 'react';
import { LayoutAnimation, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { EvaluatedReminderView } from '@/engine/reminder-engine';

const MAX_COLLAPSED_CARDS = 2;

export interface ReminderNudgeBarProps {
  items: readonly EvaluatedReminderView[];
  onAction: (item: EvaluatedReminderView) => void;
  onDismiss: (ruleId: string) => void;
}

export function ReminderNudgeBar({
  items,
  onAction,
  onDismiss,
}: ReminderNudgeBarProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [expanded, setExpanded] = useState(false);

  if (items.length === 0) return null;

  const visibleItems = expanded ? items : items.slice(0, MAX_COLLAPSED_CARDS);
  const hiddenCount = Math.max(0, items.length - visibleItems.length);

  return (
    <View style={styles.stack}>
      {visibleItems.map((item) => {
        const isAchieved = item.status === 'achieved';
        const isAi = item.rule.mode === 'ai_prompt';
        const streakLabel =
          item.streakCount > 0
            ? `连续 ${item.streakCount} ${item.rule.period === 'week' ? '周' : '天'}`
            : null;

        return (
          <View
            key={item.rule.id}
            style={[
              styles.card,
              isAchieved ? styles.cardAchieved : styles.cardRemind,
            ]}
          >
            <View
              style={[
                styles.iconWrap,
                isAchieved ? styles.iconWrapAchieved : styles.iconWrapRemind,
              ]}
            >
              {isAchieved ? (
                <Feather name="award" size={15} color={colors.success} />
              ) : (
                <Feather
                  name={isAi ? 'zap' : 'bell'}
                  size={15}
                  color={colors.warning}
                />
              )}
            </View>

            <View style={styles.bodyCol}>
              <View style={styles.titleRow}>
                <Text
                  style={[
                    styles.title,
                    isAchieved ? { color: colors.success } : { color: colors.inkPrimary },
                  ]}
                  numberOfLines={1}
                >
                  {item.rule.libraryIcon ? `${item.rule.libraryIcon} ` : ''}
                  {item.headline}
                </Text>
                {isAchieved && streakLabel ? (
                  <View style={styles.streakPill}>
                    <Text style={styles.streakText}>🔥 {streakLabel}</Text>
                  </View>
                ) : null}
              </View>

              {item.message ? (
                <Text style={styles.message} numberOfLines={2}>
                  {item.message}
                </Text>
              ) : null}
            </View>

            {!isAchieved ? (
              <Pressable
                onPress={() => onAction(item)}
                style={({ pressed }) => [
                  styles.actionBtn,
                  pressed && { opacity: 0.84, transform: [{ scale: 0.97 }] },
                ]}
              >
                <Text style={styles.actionBtnText}>去记录</Text>
              </Pressable>
            ) : null}

            <Pressable
              hitSlop={8}
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                onDismiss(item.rule.id);
              }}
              accessibilityLabel={isAchieved ? '收起激励提示' : '今日跳过此提醒'}
              style={({ pressed }) => [styles.dismissBtn, pressed && { opacity: 0.6 }]}
            >
              <Feather name="x" size={14} color={colors.inkMuted} />
            </Pressable>
          </View>
        );
      })}

      {items.length > MAX_COLLAPSED_CARDS ? (
        <Pressable
          onPress={() => {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setExpanded((prev) => !prev);
          }}
          style={({ pressed }) => [styles.moreBtn, pressed && { opacity: 0.72 }]}
        >
          <Text style={styles.moreBtnText}>
            {expanded ? '收起部分提醒' : `展开其余 ${hiddenCount} 项提醒与激励`}
          </Text>
          <Feather
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={13}
            color={colors.inkSecondary}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    stack: {
      gap: 8,
    },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 13,
      paddingVertical: 11,
      borderRadius: 15,
      borderWidth: 1,
    },
    cardRemind: {
      backgroundColor: colors.warningSurface,
      borderColor: colors.warningBorder,
    },
    cardAchieved: {
      backgroundColor: colors.successSoft,
      borderColor: colors.successBorder,
    },
    iconWrap: {
      width: 30,
      height: 30,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    iconWrapRemind: {
      backgroundColor: colors.warningSoft,
    },
    iconWrapAchieved: {
      backgroundColor: colors.bgSurface,
    },
    bodyCol: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    title: {
      flexShrink: 1,
      fontSize: 13,
      fontWeight: '800',
    },
    streakPill: {
      backgroundColor: colors.bgSurface,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      flexShrink: 0,
    },
    streakText: {
      fontSize: 10,
      fontWeight: '700',
      color: colors.success,
    },
    message: {
      fontSize: 12,
      lineHeight: 17,
      color: colors.inkSecondary,
    },
    actionBtn: {
      backgroundColor: colors.brand,
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
      flexShrink: 0,
    },
    actionBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkInverse,
    },
    dismissBtn: {
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    moreBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingVertical: 3,
    },
    moreBtnText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
  });
