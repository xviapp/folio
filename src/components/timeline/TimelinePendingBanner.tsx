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
  onOrganizeAll: () => void;
  onOpenSettings: () => void;
}

export function TimelinePendingBanner({
  pendingCount,
  failedCount = 0,
  hasApiKey,
  batchOrganizing,
  batchProgress,
  onOrganizeAll,
  onOpenSettings,
}: TimelinePendingBannerProps) {
  const showFailedOnly = pendingCount === 0 && failedCount > 0 && hasApiKey;
  if (pendingCount <= 0 && !batchOrganizing && !showFailedOnly) {
    return null;
  }

  const progressLabel = batchProgress
    ? `整理中 ${Math.min(batchProgress.done + 1, Math.max(batchProgress.total, 1))}/${batchProgress.total}…`
    : '整理中…';

  if (!hasApiKey) {
    return (
      <View style={[styles.banner, styles.bannerOffline]}>
        <View style={styles.leftRow}>
          <View style={[styles.iconWrap, styles.iconWrapOffline]}>
            <Feather name="clock" size={14} color={Palette.warning} />
          </View>
          <Text style={styles.offlineText}>
            有 {pendingCount} 条记录待整理 · 配置助手后可自动归类
          </Text>
        </View>
        <Pressable
          onPress={onOpenSettings}
          style={({ pressed }) => [styles.settingsBtn, pressed && { opacity: 0.78 }]}
        >
          <Text style={styles.settingsBtnText}>去设置</Text>
          <Feather name="chevron-right" size={13} color={Palette.warning} />
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[styles.banner, showFailedOnly && !batchOrganizing ? styles.bannerFailed : styles.bannerReady]}>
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
          {!batchOrganizing && !showFailedOnly && failedCount > 0 ? (
            <Text style={styles.subHint}>另有 {failedCount} 条上次失败，将一并重试</Text>
          ) : null}
        </View>
      </View>

      <Pressable
        disabled={batchOrganizing}
        onPress={onOrganizeAll}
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
    </View>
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
  bannerOffline: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  bannerFailed: {
    backgroundColor: '#FFF5F6',
    borderColor: '#FECDD3',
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
    flex: 1,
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
  settingsBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.warning,
  },
});
