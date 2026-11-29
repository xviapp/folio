import Feather from '@expo/vector-icons/Feather';
import React, { useMemo, useState } from 'react';
import {
  LayoutAnimation,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import {
  buildMonthCalendarCells,
  formatLocalDate,
  formatLocalDateOffset,
} from '@/engine/date';

export interface InlineDatePreset {
  label: string;
  offsetDays: number;
}

const DEFAULT_PRESETS: readonly InlineDatePreset[] = [
  { label: '今天', offsetDays: 0 },
  { label: '昨天', offsetDays: -1 },
  { label: '+30天', offsetDays: 30 },
  { label: '+1年', offsetDays: 365 },
];

interface InlineDatePickerProps {
  value: string;
  onChange: (nextDate: string) => void;
  accentColor?: string;
  presets?: ReadonlyArray<InlineDatePreset>;
}

function parseIsoDate(raw: string): { year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  if (year < 1900 || year > 2150 || month < 0 || month > 11) return null;
  return { year, month };
}

export function InlineDatePicker({
  value,
  onChange,
  accentColor,
  presets,
}: InlineDatePickerProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const resolvedAccent = accentColor ?? colors.brand;
  const quickPresets = presets ?? DEFAULT_PRESETS;
  const todayStr = formatLocalDate();
  const [calendarOpen, setCalendarOpen] = useState(false);

  const parsedInitial = parseIsoDate(value);
  const now = new Date();
  const [viewYear, setViewYear] = useState(parsedInitial?.year ?? now.getFullYear());
  const [viewMonth, setViewMonth] = useState(parsedInitial?.month ?? now.getMonth());

  const toggleCalendar = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    if (!calendarOpen) {
      const p = parseIsoDate(value);
      if (p) {
        setViewYear(p.year);
        setViewMonth(p.month);
      }
    }
    setCalendarOpen((v) => !v);
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const dayCells = useMemo(
    () => buildMonthCalendarCells(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.inputRow}>
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={colors.inkMuted}
          style={styles.textInput}
        />
        <Pressable
          onPress={toggleCalendar}
          style={({ pressed }) => [
            styles.calToggleBtn,
            calendarOpen && { backgroundColor: `${resolvedAccent}22`, borderColor: resolvedAccent },
            pressed && { opacity: 0.75 },
          ]}
          accessibilityLabel="展开日期选择日历"
        >
          <Feather
            name="calendar"
            size={15}
            color={calendarOpen ? resolvedAccent : colors.inkSecondary}
          />
          <Text style={[styles.calToggleText, calendarOpen && { color: resolvedAccent }]}>
            {calendarOpen ? '收起' : '选日期'}
          </Text>
        </Pressable>
      </View>

      {quickPresets.length > 0 ? (
        <View style={styles.quickChipsRow}>
          {quickPresets.map((q) => {
            const target = formatLocalDateOffset(q.offsetDays);
            const active = value === target;
            return (
              <Pressable
                key={`${q.label}-${q.offsetDays}`}
                onPress={() => {
                  onChange(target);
                  const p = parseIsoDate(target);
                  if (p) {
                    setViewYear(p.year);
                    setViewMonth(p.month);
                  }
                }}
                style={({ pressed }) => [
                  styles.quickChip,
                  active && { backgroundColor: resolvedAccent },
                  pressed && { opacity: 0.75 },
                ]}
              >
                <Text style={[styles.quickChipText, active && { color: colors.inkInverse }]}>
                  {q.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {calendarOpen ? (
        <View style={styles.calBox}>
          <View style={styles.calHeader}>
            <Pressable
              hitSlop={8}
              onPress={() => shiftMonth(-1)}
              style={({ pressed }) => [styles.navBtn, pressed && { opacity: 0.65 }]}
            >
              <Feather name="chevron-left" size={16} color={colors.inkPrimary} />
            </Pressable>
            <Text style={styles.monthTitle}>
              {viewYear} 年 {viewMonth + 1} 月
            </Text>
            <Pressable
              hitSlop={8}
              onPress={() => shiftMonth(1)}
              style={({ pressed }) => [styles.navBtn, pressed && { opacity: 0.65 }]}
            >
              <Feather name="chevron-right" size={16} color={colors.inkPrimary} />
            </Pressable>
          </View>

          <View style={styles.weekRow}>
            {['日', '一', '二', '三', '四', '五', '六'].map((w) => (
              <Text key={w} style={styles.weekLabel}>
                {w}
              </Text>
            ))}
          </View>

          <View style={styles.daysGrid}>
            {dayCells.map((dateStr, idx) => {
              if (!dateStr) return <View key={`pad-${idx}`} style={styles.dayCell} />;
              const selected = value === dateStr;
              const isToday = dateStr === todayStr;
              const dayNum = Number(dateStr.slice(-2));
              return (
                <Pressable
                  key={dateStr}
                  onPress={() => {
                    onChange(dateStr);
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setCalendarOpen(false);
                  }}
                  style={({ pressed }) => [
                    styles.dayCell,
                    isToday && !selected && { borderWidth: 1.5, borderColor: resolvedAccent },
                    selected && { backgroundColor: resolvedAccent },
                    pressed && { opacity: 0.75 },
                  ]}
                >
                  <Text
                    style={[
                      styles.dayText,
                      isToday && !selected && { color: resolvedAccent, fontWeight: '800' },
                      selected && { color: colors.inkInverse, fontWeight: '800' },
                    ]}
                  >
                    {dayNum}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    wrap: {
      gap: 8,
    },
    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    textInput: {
      flex: 1,
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 11,
      fontSize: 15,
      color: colors.inkPrimary,
    },
    calToggleBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      height: 44,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    calToggleText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    quickChipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    quickChip: {
      backgroundColor: colors.bgSubtle,
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 8,
    },
    quickChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    calBox: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 14,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 6,
    },
    calHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 2,
    },
    navBtn: {
      width: 30,
      height: 30,
      borderRadius: 8,
      backgroundColor: colors.bgSurface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    monthTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkPrimary,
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
    },
    dayCell: {
      width: '14.28%',
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 9,
    },
    dayText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.inkPrimary,
    },
  });
