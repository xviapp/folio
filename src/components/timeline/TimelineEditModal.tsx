import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import { InlineDatePicker, type InlineDatePreset } from '@/components/ui/InlineDatePicker';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { TimelinePostRecord } from '@/db/models';
import {
  pickImageAsset,
  resolveImageUri,
  savePickedImageToStorage,
} from '@/engine/image-storage';
import { hasDistinctRawInput } from './timeline-utils';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_POST_IMAGES = 6;
const DAILY_DATE_PRESETS: readonly InlineDatePreset[] = [
  { label: '今天', offsetDays: 0 },
  { label: '昨天', offsetDays: -1 },
  { label: '前天', offsetDays: -2 },
];

export interface TimelineEditModalProps {
  post: TimelinePostRecord | null;
  onClose: () => void;
  onSave: (
    postId: string,
    patch: { narrative: string; occurredDate: string; images: string[] }
  ) => void;
  onUnlinkEntry: (postId: string, entryId: string) => void;
}

export function TimelineEditModal({
  post,
  onClose,
  onSave,
  onUnlinkEntry,
}: TimelineEditModalProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [cachedPost, setCachedPost] = useState<TimelinePostRecord | null>(post);
  if (post && post !== cachedPost) {
    setCachedPost(post);
  }
  const activePost = post ?? cachedPost;

  return (
    <BottomSheetModal
      visible={Boolean(post)}
      onClose={onClose}
      maxHeight="90%"
      maxWidth={640}
      header={
        <View style={styles.header}>
          <Text style={styles.headerTitle}>编辑日常记录</Text>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
          >
            <Feather name="x" size={20} color={colors.inkSecondary} />
          </Pressable>
        </View>
      }
    >
      {post && activePost ? (
        <TimelineEditBody
          key={post.id}
          post={post}
          onClose={onClose}
          onSave={onSave}
          onUnlinkEntry={onUnlinkEntry}
        />
      ) : null}
    </BottomSheetModal>
  );
}

function TimelineEditBody({
  post,
  onClose,
  onSave,
  onUnlinkEntry,
}: {
  post: TimelinePostRecord;
  onClose: () => void;
  onSave: (
    postId: string,
    patch: { narrative: string; occurredDate: string; images: string[] }
  ) => void;
  onUnlinkEntry: (postId: string, entryId: string) => void;
}) {
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const [narrative, setNarrative] = useState(() => post.narrative || post.rawInput);
  const [occurredDate, setOccurredDate] = useState(() => post.occurredDate);
  const [images, setImages] = useState<string[]>(() => [...post.images]);
  const [pickingImage, setPickingImage] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const distinctRaw = hasDistinctRawInput(post);

  const handleAddImage = async (fromCamera: boolean) => {
    if (pickingImage) return;
    if (images.length >= MAX_POST_IMAGES) {
      setErrorMsg(`单条日常最多附带 ${MAX_POST_IMAGES} 张图片`);
      return;
    }
    try {
      setErrorMsg(null);
      setPickingImage(true);
      const asset = await pickImageAsset(fromCamera, '需要相机权限才能直接拍照');
      if (!mountedRef.current) return;
      if (asset) {
        const storedPath = await savePickedImageToStorage(asset);
        if (!mountedRef.current) return;
        setImages((prev) => [...prev, storedPath]);
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current) {
        setPickingImage(false);
      }
    }
  };

  const handleRemoveImage = (index: number) => {
    setImages((prev) => prev.filter((_, idx) => idx !== index));
    if (errorMsg) setErrorMsg(null);
  };

  const handleSave = () => {
    const trimmedNarrative = narrative.trim();
    const trimmedDate = occurredDate.trim();

    if (!trimmedNarrative && images.length === 0) {
      setErrorMsg('请输入日常文字内容或添加至少一张照片');
      return;
    }
    if (!ISO_DATE_RE.test(trimmedDate)) {
      setErrorMsg('请填写有效日期，格式为 YYYY-MM-DD');
      return;
    }

    setErrorMsg(null);
    onSave(post.id, {
      narrative: trimmedNarrative || '图片记录',
      occurredDate: trimmedDate,
      images,
    });
    onClose();
  };

  return (
    <>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>记录正文</Text>
          <TextInput
            value={narrative}
            onChangeText={(val) => {
              setNarrative(val);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="记录今天发生的事或此刻的心情..."
            placeholderTextColor={colors.inkMuted}
            multiline
            textAlignVertical="top"
            style={styles.textArea}
          />
        </View>

        <View style={styles.fieldGroup}>
          <View style={styles.imagesHeaderRow}>
            <Text style={styles.label}>
              图片{images.length > 0 ? ` (${images.length}/${MAX_POST_IMAGES})` : ''}
            </Text>
            {Platform.OS !== 'web' && images.length < MAX_POST_IMAGES ? (
              <Pressable
                disabled={pickingImage}
                onPress={() => void handleAddImage(true)}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.cameraChip,
                  pickingImage && { opacity: 0.45 },
                  pressed && { opacity: 0.72 },
                ]}
              >
                <Feather name="camera" size={12} color={colors.brand} />
                <Text style={styles.cameraChipText}>拍照</Text>
              </Pressable>
            ) : null}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.imagesStrip}
          >
            {images.map((storedImg, idx) => {
              const uri = resolveImageUri(storedImg);
              if (!uri) return null;
              return (
                <View key={`${storedImg}-${idx}`} style={styles.imageItem}>
                  <View style={styles.imageThumbWrap}>
                    <Image source={{ uri }} style={styles.imageThumb} contentFit="cover" />
                  </View>
                  <Pressable
                    onPress={() => handleRemoveImage(idx)}
                    hitSlop={6}
                    accessibilityLabel="移除图片"
                    style={({ pressed }) => [
                      styles.removeImgBtn,
                      pressed && { opacity: 0.75 },
                    ]}
                  >
                    <Feather name="x" size={11} color={colors.inkInverse} />
                  </Pressable>
                </View>
              );
            })}

            {images.length < MAX_POST_IMAGES ? (
              <Pressable
                disabled={pickingImage}
                onPress={() => void handleAddImage(false)}
                accessibilityRole="button"
                accessibilityLabel="添加照片"
                style={({ pressed }) => [
                  styles.addImageTile,
                  pickingImage && { opacity: 0.55 },
                  pressed && !pickingImage && { opacity: 0.76 },
                ]}
              >
                {pickingImage ? (
                  <ActivityIndicator size="small" color={colors.brand} />
                ) : (
                  <>
                    <Feather name="plus" size={18} color={colors.brand} />
                    <Text style={styles.addImageText}>添加照片</Text>
                  </>
                )}
              </Pressable>
            ) : null}
          </ScrollView>
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>发生日期</Text>
          <InlineDatePicker
            value={occurredDate}
            presets={DAILY_DATE_PRESETS}
            onChange={(next) => {
              setOccurredDate(next);
              if (errorMsg) setErrorMsg(null);
            }}
          />
        </View>

        {distinctRaw ? (
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>原始输入（只读参考）</Text>
            <View style={styles.rawCard}>
              <Text style={styles.rawText}>{post.rawInput.trim()}</Text>
            </View>
          </View>
        ) : null}

        {post.links.length > 0 ? (
          <View style={styles.fieldGroup}>
            <View style={styles.linksHeaderRow}>
              <Text style={styles.label}>关联的专题条目 ({post.links.length})</Text>
              <Text style={styles.unlinkHint}>点 × 仅取消关联，不删除条目</Text>
            </View>
            <View style={styles.linksList}>
              {post.links.map((link) => {
                const tone = tones[link.libraryColor] ?? tones.teal;
                return (
                  <View key={link.id} style={styles.linkRow}>
                    <View style={[styles.linkIconWrap, { backgroundColor: tone.soft }]}>
                      <Text style={styles.linkEmoji}>{link.libraryIcon}</Text>
                    </View>
                    <View style={styles.linkTextWrap}>
                      <Text style={styles.linkTitle} numberOfLines={1}>
                        {link.entryTitle}
                      </Text>
                      <Text style={styles.linkMeta} numberOfLines={1}>
                        {link.libraryName}
                        {link.keySummary && link.keySummary !== link.entryTitle
                          ? ` · ${link.keySummary}`
                          : ''}
                        {link.linkRole === 'created' ? ' · 自动生成' : ' · 引用'}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => onUnlinkEntry(post.id, link.entryId)}
                      hitSlop={8}
                      accessibilityLabel={`取消关联${link.entryTitle}`}
                      style={({ pressed }) => [styles.unlinkBtn, pressed && { opacity: 0.6 }]}
                    >
                      <Feather name="x" size={15} color={colors.inkMuted} />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {errorMsg ? (
          <View style={styles.errorBox}>
            <Feather name="alert-circle" size={14} color={colors.danger} />
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 14) + 6 }]}>
        <Pressable
          onPress={onClose}
          style={({ pressed }) => [styles.cancelBtn, pressed && { opacity: 0.76 }]}
        >
          <Text style={styles.cancelBtnText}>取消</Text>
        </Pressable>
        <Pressable
          disabled={pickingImage}
          onPress={handleSave}
          style={({ pressed }) => [
            styles.saveBtn,
            pickingImage && { opacity: 0.55 },
            pressed && !pickingImage && { opacity: 0.85 },
          ]}
        >
          <Text style={styles.saveBtnText}>保存修改</Text>
        </Pressable>
      </View>
    </>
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
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderHairline,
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
    scroll: {
      maxHeight: 520,
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 18,
      gap: 16,
    },
    fieldGroup: {
      gap: 8,
    },
    label: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    textArea: {
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 112,
      fontSize: 15,
      lineHeight: 22,
      color: colors.inkPrimary,
    },
    imagesHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    cameraChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: colors.brandSoft,
    },
    cameraChipText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
    },
    imagesStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingTop: 6,
      paddingRight: 6,
    },
    imageItem: {
      position: 'relative',
    },
    imageThumbWrap: {
      width: 72,
      height: 72,
      borderRadius: 12,
      overflow: 'hidden',
      backgroundColor: colors.bgSubtle,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    imageThumb: {
      width: '100%',
      height: '100%',
    },
    removeImgBtn: {
      position: 'absolute',
      top: -6,
      right: -6,
      width: 21,
      height: 21,
      borderRadius: 11,
      backgroundColor: 'rgba(24, 26, 25, 0.84)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    addImageTile: {
      width: 72,
      height: 72,
      borderRadius: 12,
      borderWidth: 1.2,
      borderStyle: 'dashed',
      borderColor: colors.brandBorder,
      backgroundColor: colors.brandSoft,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
    },
    addImageText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
    },
    rawCard: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    rawText: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.inkSecondary,
    },
    linksHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    unlinkHint: {
      fontSize: 11,
      color: colors.inkMuted,
    },
    linksList: {
      gap: 8,
    },
    linkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: colors.bgCanvas,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 9,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    linkIconWrap: {
      width: 32,
      height: 32,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    linkEmoji: {
      fontSize: 16,
    },
    linkTextWrap: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    linkTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    linkMeta: {
      fontSize: 11,
      color: colors.inkMuted,
    },
    unlinkBtn: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.bgSurface,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.dangerSoft,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 10,
    },
    errorText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.danger,
    },
    footer: {
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 20,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
      backgroundColor: colors.bgSurface,
    },
    cancelBtn: {
      flex: 1,
      paddingVertical: 12,
      borderRadius: 13,
      backgroundColor: colors.bgSubtle,
      alignItems: 'center',
    },
    cancelBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    saveBtn: {
      flex: 1.4,
      paddingVertical: 12,
      borderRadius: 13,
      backgroundColor: colors.brand,
      alignItems: 'center',
    },
    saveBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkInverse,
    },
  });
