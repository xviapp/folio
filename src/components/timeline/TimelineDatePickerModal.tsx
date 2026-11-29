import Feather from '@expo/vector-icons/Feather';
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import { ContentTransitionView } from '@/components/ui/ContentTransitionView';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import {
  buildMonthCalendarCells,
  formatLocalDate,
  formatLocalDateOffset,
} from '@/engine/date';
import { formatTimelineHeaderDate } from './timeline-utils';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const;

export interface TimelineDatePickerModalProps {
  visible: boolean;
  selectedDate: string;
  dateCounts: ReadonlyMap<string, number>;
  onSelectDate: (nextDate: string) => void;
  onClose: () => void;
}

function parseYearMonth(dateStr: string): { year: number; monthIndex0: number } {
  const match = ISO_DATE_RE.exec(dateStr.trim());
  if (match) {
    const year = Number(match[1]);
    const monthIndex0 = Number(match[2]) - 1;
    if (year >= 1900 && year <= 2150 && monthIndex0 >= 0 && monthIndex0 <= 11) {
      return { year, monthIndex0 };
    }
  }
  const now = new Date();
  return { year: now.getFullYear(), monthIndex0: now.getMonth() };
}

export function TimelineDatePickerModal({
  visible,
  selectedDate,
  dateCounts,
  onSelectDate,
  onClose,
}: TimelineDatePickerModalProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <BottomSheetModal
      visible={visible}
      onClose={onClose}
      maxHeight="84%"
      maxWidth={560}
      header={
        <View style={styles.header}>
          <View style={styles.headerTitleRow}>
            <Feather name="calendar" size={17} color={colors.brand} />
            <Text style={styles.headerTitle}>选择日期</Text>
          </View>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            accessibilityLabel="关闭日期选择器"
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
          >
            <Feather name="x" size={20} color={colors.inkSecondary} />
          </Pressable>
        </View>
      }
    >
      {visible ? (
        <TimelineDatePickerBody
          selectedDate={selectedDate}
          dateCounts={dateCounts}
          onSelectDate={(next) => {
            onSelectDate(next);
            onClose();
          }}
        />
      ) : null}
    </BottomSheetModal>
  );
}

function TimelineDatePickerBody({
  selectedDate,
  dateCounts,
  onSelectDate,
}: {
  selectedDate: string;
  dateCounts: ReadonlyMap<string, number>;
  onSelectDate: (nextDate: string) => void;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const todayStr = formatLocalDate();
  const yesterdayStr = formatLocalDateOffset(-1);
  const twoDaysAgoStr = formatLocalDateOffset(-2);

  const initialYm = parseYearMonth(selectedDate);
  const [viewYear, setViewYear] = useState(initialYm.year);
  const [viewMonth0, setViewMonth0] = useState(initialYm.monthIndex0);
  const [slideDir, setSlideDir] = useState<-1 | 0 | 1>(0);

  const monthPrefix = `${viewYear}-${String(viewMonth0 + 1).padStart(2, '0')}`;
  const dayCells = useMemo(
    () => buildMonthCalendarCells(viewYear, viewMonth0),
    [viewYear, viewMonth0]
  );

  const monthSummary = useMemo(() => {
    let activeDays = 0;
    let totalPosts = 0;
    for (const [dateStr, count] of dateCounts) {
      if (count > 0 && dateStr.startsWith(monthPrefix)) {
        activeDays += 1;
        totalPosts += count;
      }
    }
    return { activeDays, totalPosts };
  }, [dateCounts, monthPrefix]);

  const maxRecordedDate = useMemo(() => {
    let latest: string | null = null;
    for (const [dateStr, count] of dateCounts) {
      if (count <= 0) continue;
      if (!latest || dateStr > latest) {
        latest = dateStr;
      }
    }
    return latest;
  }, [dateCounts]);

  const maxMonthPrefix =
    maxRecordedDate && maxRecordedDate > todayStr
      ? maxRecordedDate.slice(0, 7)
      : todayStr.slice(0, 7);
  const canGoNextMonth = monthPrefix < maxMonthPrefix;

  const shiftMonth = (delta: -1 | 1) => {
    if (delta === 1 && !canGoNextMonth) return;
    const next = new Date(viewYear, viewMonth0 + delta, 1);
    setSlideDir(delta);
    setViewYear(next.getFullYear());
    setViewMonth0(next.getMonth());
  };

  const quickPresets = useMemo(() => {
    const items: Array<{ label: string; date: string }> = [
      { label: '今天', date: todayStr },
      { label: '昨天', date: yesterdayStr },
      { label: '前天', date: twoDaysAgoStr },
    ];
    if (
      maxRecordedDate &&
      maxRecordedDate !== todayStr &&
      maxRecordedDate !== yesterdayStr &&
      maxRecordedDate !== twoDaysAgoStr
    ) {
      const info = formatTimelineHeaderDate(maxRecordedDate);
      items.push({ label: `最近记录 · ${info.shortLabel}`, date: maxRecordedDate });
    }
    return items;
  }, [todayStr, yesterdayStr, twoDaysAgoStr, maxRecordedDate]);

  return (
    <View style={[styles.body, { paddingBottom: Math.max(insets.bottom, 16) + 6 }]}>
      {/* 快捷日期跳转 */}
      <View style={styles.quickRow}>
        {quickPresets.map((item) => {
          const active = selectedDate === item.date;
          const hasData = (dateCounts.get(item.date) ?? 0) > 0;
          return (
            <Pressable
              key={item.date}
              onPress={() => onSelectDate(item.date)}
              style={({ pressed }) => [
                styles.quickChip,
                active && styles.quickChipActive,
                pressed && { opacity: 0.78 },
              ]}
            >
              <Text style={[styles.quickChipText, active && styles.quickChipTextActive]}>
                {item.label}
              </Text>
              {hasData && !active ? <View style={styles.quickDot} /> : null}
            </Pressable>
          );
        })}
      </View>

      {/* 月历卡片 */}
      <View style={styles.calBox}>
        <View style={styles.calHeader}>
          <Pressable
            hitSlop={8}
            onPress={() => shiftMonth(-1)}
            accessibilityLabel="上个月"
            style={({ pressed }) => [styles.navBtn, pressed && { opacity: 0.65 }]}
          >
            <Feather name="chevron-left" size={17} color={colors.inkPrimary} />
          </Pressable>

          <View style={styles.monthTitleWrap}>
            <Text style={styles.monthTitle}>
              {viewYear} 年 {viewMonth0 + 1} 月
            </Text>
            <Text style={styles.monthSub}>
              {monthSummary.totalPosts > 0
                ? `本月记录 ${monthSummary.activeDays} 天 · 共 ${monthSummary.totalPosts} 条`
                : '本月暂无记录'}
            </Text>
          </View>

          <Pressable
            hitSlop={8}
            disabled={!canGoNextMonth}
            onPress={() => shiftMonth(1)}
            accessibilityLabel="下个月"
            style={({ pressed }) => [
              styles.navBtn,
              !canGoNextMonth && styles.navBtnDisabled,
              pressed && canGoNextMonth && { opacity: 0.65 },
            ]}
          >
            <Feather
              name="chevron-right"
              size={17}
              color={canGoNextMonth ? colors.inkPrimary : colors.inkMuted}
            />
          </Pressable>
        </View>

        <View style={styles.weekRow}>
          {WEEKDAY_LABELS.map((w) => (
            <Text key={w} style={styles.weekLabel}>
              {w}
            </Text>
          ))}
        </View>

        <ContentTransitionView
          transitionKey={monthPrefix}
          slideDirection={slideDir}
          style={styles.daysGrid}
        >
          {dayCells.map((dateStr, idx) => {
            if (!dateStr) {
              return <View key={`pad-${idx}`} style={styles.dayCell} />;
            }
            const count = dateCounts.get(dateStr) ?? 0;
            const selected = dateStr === selectedDate;
            const isToday = dateStr === todayStr;
            const isDisabledFuture = dateStr > todayStr && count === 0;
            const dayNum = Number(dateStr.slice(-2));

            return (
              <Pressable
                key={dateStr}
                disabled={isDisabledFuture}
                onPress={() => onSelectDate(dateStr)}
                accessibilityRole="button"
                accessibilityLabel={`${dateStr}${count > 0 ? `，${count} 条记录` : ''}`}
                style={({ pressed }) => [
                  styles.dayCell,
                  count > 0 && !selected && styles.dayCellHasData,
                  isToday && !selected && styles.dayCellToday,
                  selected && styles.dayCellSelected,
                  isDisabledFuture && styles.dayCellFuture,
                  pressed && !isDisabledFuture && { opacity: 0.72, transform: [{ scale: 0.94 }] },
                ]}
              >
                <Text
                  style={[
                    styles.dayNum,
                    count > 0 && !selected && styles.dayNumHasData,
                    isToday && !selected && styles.dayNumToday,
                    selected && styles.dayNumSelected,
                    isDisabledFuture && styles.dayNumFuture,
                  ]}
                >
                  {dayNum}
                </Text>
                <View
                  style={[
                    styles.recordDot,
                    count > 0
                      ? selected
                        ? styles.recordDotSelected
                        : styles.recordDotActive
                      : styles.recordDotHidden,
                  ]}
                />
              </Pressable>
            );
          })}
        </ContentTransitionView>
      </View>
    </View>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 13,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderHairline,
    },
    headerTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    headerTitle: {
      fontSize: 17,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.bgSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    body: {
      paddingHorizontal: 18,
      paddingTop: 14,
      gap: 12,
    },
    quickRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    quickChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    quickChipActive: {
      backgroundColor: colors.brand,
      borderColor: colors.brand,
    },
    quickChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    quickChipTextActive: {
      color: colors.inkInverse,
    },
    quickDot: {
      width: 5,
      height: 5,
      borderRadius: 2.5,
      backgroundColor: colors.brand,
    },
    calBox: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 16,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 8,
    },
    calHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 2,
    },
    navBtn: {
      width: 34,
      height: 34,
      borderRadius: 10,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    navBtnDisabled: {
      opacity: 0.38,
    },
    monthTitleWrap: {
      alignItems: 'center',
      gap: 1,
    },
    monthTitle: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.inkPrimary,
    },
    monthSub: {
      fontSize: 11,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    weekRow: {
      flexDirection: 'row',
    },
    weekLabel: {
      width: '14.28%',
      textAlign: 'center',
      fontSize: 11,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    daysGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      rowGap: 4,
    },
    dayCell: {
      width: '14.28%',
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 11,
      gap: 3,
    },
    dayCellHasData: {
      backgroundColor: colors.brandSoft,
    },
    dayCellToday: {
      borderWidth: 1.5,
      borderColor: colors.brand,
    },
    dayCellSelected: {
      backgroundColor: colors.brand,
    },
    dayCellFuture: {
      opacity: 0.34,
    },
    dayNum: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.inkPrimary,
      fontVariant: ['tabular-nums'],
    },
    dayNumHasData: {
      color: colors.brandHover,
      fontWeight: '700',
    },
    dayNumToday: {
      color: colors.brand,
      fontWeight: '800',
    },
    dayNumSelected: {
      color: colors.inkInverse,
      fontWeight: '800',
    },
    dayNumFuture: {
      color: colors.inkMuted,
    },
    recordDot: {
      width: 4,
      height: 4,
      borderRadius: 2,
    },
    recordDotActive: {
      backgroundColor: colors.brand,
    },
    recordDotSelected: {
      backgroundColor: 'rgba(255, 255, 255, 0.9)',
    },
    recordDotHidden: {
      backgroundColor: 'transparent',
    },
  });
