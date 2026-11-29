import Feather from '@expo/vector-icons/Feather';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { AnalystAnswer } from '@/ai/schemas';
import { SqlWidgetCard } from '@/components/charts/SqlWidgetCard';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { DashboardWidget } from '@/schema/view-dsl';

export interface AnalystResultViewProps {
  answer: AnalystAnswer;
  onPinWidget: (w: DashboardWidget) => void;
}

export function AnalystResultView({
  answer,
  onPinWidget,
}: AnalystResultViewProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.resultSection}>
      <View style={styles.resultCard}>
        <View style={styles.insightHeader}>
          <Feather name="check-circle" size={15} color={colors.brand} />
          <Text style={styles.insightHeaderTitle}>统计结果</Text>
        </View>
        <Text style={styles.insightBody}>{answer.markdownInsight}</Text>
      </View>

      {answer.suggestedWidget ? (
        <SqlWidgetCard widget={answer.suggestedWidget} onPin={onPinWidget} />
      ) : null}
    </View>
  );
}

const createStyles = ({ colors }: ThemeTokens) =>
  StyleSheet.create({
    resultSection: {
      gap: 10,
    },
    resultCard: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 14,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 8,
    },
    insightHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    insightHeaderTitle: {
      fontSize: 14,
      fontWeight: '800',
      color: colors.brand,
    },
    insightBody: {
      fontSize: 14,
      lineHeight: 22,
      color: colors.inkPrimary,
    },
  });
