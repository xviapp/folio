import Feather from '@expo/vector-icons/Feather';
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Palette } from '@/constants/design-tokens';

export interface TimelinePendingBannerProps {
  pendingCount: number;
  failedCount?: number;
  hasApiKey: boolean;
  batchOrganizing: boolean;
  batchProgress: { done: number; total: number } | null;
  activeFilterStatus?: 'pending' | 'failed' | null;
  onToggleFilter?: (targetStatus: 'pending' | 'failed') => void;
  onOrganizeAll: () => void;
  onOpenSettings: () => void;
}

export function TimelinePendingBanner({
  pendingCount,
  failedCount = 0,
  hasApiKey,
  batchOrganizing,
  batchProgress,
  activeFilterStatus = null,
  onToggleFilter,
  onOrganizeAll,
  onOpenSettings,
}: TimelinePendingBannerProps) {
  const showFailedOnly = pendingCount === 0 && failedCount > 0;
  if (pendingCount <= 0 && failedCount <= 0 && !batchOrganizing) {
    return null;
  }

  const targetStatus: 'pending' | 'failed' = showFailedOnly ? 'failed' : 'pending';
  const isFilterActive = activeFilterStatus === targetStatus;
  const handleBannerPress =
    onToggleFilter && !batchOrganizing ? () => onToggleFilter(targetStatus) : undefined;

  const progressLabel = batchProgress
    ? `整理中 ${Math.min(batchProgress.done + 1, Math.max(batchProgress.total, 1))}/${batchProgress.total}…`
    : '整理中…';

  if (!hasApiKey) {
    const offlineTitle = showFailedOnly
      ? `有 ${failedCount} 条记录整理失败 · 配置助手后可重试`
      : `有 ${pendingCount} 条记录待整理 · 配置助手后可自动归类`;

    return (
      <Pressable
        onPress={handleBannerPress}
        disabled={!handleBannerPress}
        accessibilityRole={handleBannerPress ? 'button' : undefined}
        accessibilityLabel={
          showFailedOnly
            ? isFilterActive
              ? '取消筛选整理失败记录'
              : '筛选查看整理失败记录'
            : isFilterActive
              ? '取消筛选待整理记录'
              : '筛选查看待整理记录'
        }
        style={({ pressed }) => [
          styles.banner,
          showFailedOnly ? styles.bannerFailed : styles.bannerOffline,
          isFilterActive &&
            (showFailedOnly ? styles.bannerFailedActive : styles.bannerOfflineActive),
          pressed && handleBannerPress && { opacity: 0.88 },
        ]}
      >
        <View style={styles.leftRow}>
          <View
            style={[
              styles.iconWrap,
              showFailedOnly ? styles.iconWrapFailed : styles.iconWrapOffline,
            ]}
          >
            <Feather
              name={showFailedOnly ? 'alert-circle' : 'clock'}
              size={14}
              color={showFailedOnly ? Palette.danger : Palette.warning}
            />
          </View>
          <View style={styles.textBlock}>
            <Text style={[styles.offlineText, showFailedOnly && { color: Palette.danger }]}>
              {offlineTitle}
            </Text>
            {isFilterActive ? (
              <Text style={styles.subHint}>已筛选 · 轻触显示全部</Text>
            ) : !showFailedOnly && failedCount > 0 ? (
              <Text style={styles.subHint}>另有 {failedCount} 条上次整理失败</Text>
            ) : null}
          </View>
        </View>
        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            onOpenSettings();
          }}
          style={({ pressed }) => [
            styles.settingsBtn,
            showFailedOnly && styles.settingsBtnFailed,
            pressed && { opacity: 0.78 },
          ]}
        >
          <Text style={[styles.settingsBtnText, showFailedOnly && { color: Palette.danger }]}>
            去设置
          </Text>
          <Feather
            name="chevron-right"
            size={13}
            color={showFailedOnly ? Palette.danger : Palette.warning}
          />
        </Pressable>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={handleBannerPress}
      disabled={!handleBannerPress}
      accessibilityRole={handleBannerPress ? 'button' : undefined}
      accessibilityLabel={
        showFailedOnly
          ? isFilterActive
            ? '取消筛选整理失败记录'
            : '筛选查看整理失败记录'
          : isFilterActive
            ? '取消筛选待整理记录'
            : '筛选查看待整理记录'
      }
      style={({ pressed }) => [
        styles.banner,
        showFailedOnly && !batchOrganizing ? styles.bannerFailed : styles.bannerReady,
        isFilterActive &&
          (showFailedOnly && !batchOrganizing
            ? styles.bannerFailedActive
            : styles.bannerReadyActive),
        pressed && handleBannerPress && { opacity: 0.88 },
      ]}
    >
      <View style={styles.leftRow}>
        <View
          style={[
            styles.iconWrap,
            showFailedOnly && !batchOrganizing ? styles.iconWrapFailed : styles.iconWrapReady,
          ]}
        >
          {batchOrganizing ? (
            <ActivityIndicator size="small" color={Palette.brand} />
          ) : (
            <Feather
              name={showFailedOnly ? 'alert-circle' : 'zap'}
              size={14}
              color={showFailedOnly ? Palette.danger : Palette.brand}
            />
          )}
        </View>
        <View style={styles.textBlock}>
          <Text
            style={[
              styles.readyTitle,
              showFailedOnly && !batchOrganizing && { color: Palette.danger },
            ]}
          >
            {batchOrganizing
              ? '正在智能归类待整理记录'
              : showFailedOnly
                ? `有 ${failedCount} 条记录整理失败`
                : `有 ${pendingCount} 条记录待智能整理`}
          </Text>
          {!batchOrganizing && isFilterActive ? (
            <Text style={styles.subHint}>
              {!showFailedOnly && failedCount > 0
                ? `另有 ${failedCount} 条失败 · 已筛选，轻触显示全部`
                : '已筛选 · 轻触显示全部'}
            </Text>
          ) : !batchOrganizing && !showFailedOnly && failedCount > 0 ? (
            <Text style={styles.subHint}>另有 {failedCount} 条上次失败，将一并重试</Text>
          ) : null}
        </View>
      </View>

      <Pressable
        disabled={batchOrganizing}
        onPress={(e) => {
          e.stopPropagation();
          onOrganizeAll();
        }}
        style={({ pressed }) => [
          styles.organizeBtn,
          showFailedOnly && !batchOrganizing && styles.organizeBtnFailed,
          batchOrganizing && styles.organizeBtnDisabled,
          pressed && !batchOrganizing && { opacity: 0.85, transform: [{ scale: 0.97 }] },
        ]}
      >
        {batchOrganizing ? (
          <ActivityIndicator size="small" color={Palette.inkInverse} />
        ) : null}
        <Text style={styles.organizeBtnText}>
          {batchOrganizing
            ? progressLabel
            : showFailedOnly
              ? '一键重试'
              : '✨ 一键智能整理'}
        </Text>
      </Pressable>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: 1,
  },
  bannerReady: {
    backgroundColor: Palette.brandSoft,
    borderColor: '#CBE6E0',
  },
  bannerReadyActive: {
    borderColor: Palette.brand,
  },
  bannerOffline: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  bannerOfflineActive: {
    borderColor: Palette.warning,
  },
  bannerFailed: {
    backgroundColor: '#FFF5F6',
    borderColor: '#FECDD3',
  },
  bannerFailedActive: {
    borderColor: Palette.danger,
  },
  leftRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minWidth: 0,
  },
  iconWrap: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconWrapReady: {
    backgroundColor: 'rgba(15, 118, 110, 0.12)',
  },
  iconWrapOffline: {
    backgroundColor: Palette.warningSoft,
  },
  iconWrapFailed: {
    backgroundColor: Palette.dangerSoft,
  },
  textBlock: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  readyTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.brandHover,
    lineHeight: 18,
  },
  subHint: {
    fontSize: 11,
    fontWeight: '500',
    color: Palette.inkSecondary,
  },
  offlineText: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.warning,
    lineHeight: 17,
  },
  organizeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Palette.brand,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    flexShrink: 0,
  },
  organizeBtnFailed: {
    backgroundColor: Palette.danger,
  },
  organizeBtnDisabled: {
    opacity: 0.78,
  },
  organizeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.inkInverse,
  },
  settingsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: Palette.bgSurface,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#F5D08A',
    flexShrink: 0,
  },
  settingsBtnFailed: {
    borderColor: '#FDA4AF',
  },
  settingsBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.warning,
  },
});
