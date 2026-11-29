import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  LayoutAnimation,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVoiceRecorder } from '@/components/ai/omni-capture/useVoiceRecorder';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import type { ThemeTokens } from '@/constants/design-tokens';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { LibraryRecord } from '@/db/models';
import {
  pickImageAsset,
  resolveImageUri,
  savePickedImageToStorage,
} from '@/engine/image-storage';

const MAX_ATTACHED_IMAGES = 6;

export type TimelineComposerInitialAction = 'text' | 'voice';

export interface TimelineComposerModalProps {
  visible: boolean;
  initialAction?: TimelineComposerInitialAction;
  /** 目标记录日期（非今天时在面板头部展示补记日期提示） */
  targetDateLabel?: string;
  enabledTopLibraries: LibraryRecord[];
  hasApiKey: boolean;
  onClose: () => void;
  onSubmitPost: (payload: { text: string; images: string[] }) => void;
  onSelectManualLibrary: (lib: LibraryRecord) => void;
  onHasDraftChange?: (hasDraft: boolean) => void;
}

export function TimelineComposerModal({
  visible,
  initialAction = 'text',
  targetDateLabel,
  enabledTopLibraries,
  hasApiKey,
  onClose,
  onSubmitPost,
  onSelectManualLibrary,
  onHasDraftChange,
}: TimelineComposerModalProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  // 草稿状态保留在弹窗外层，误触关闭后再次打开不丢内容，发送后立即清空
  const [text, setText] = useState('');
  const [attachedImages, setAttachedImages] = useState<string[]>([]);

  const handleClose = useCallback(() => {
    onHasDraftChange?.(Boolean(text.trim()) || attachedImages.length > 0);
    onClose();
  }, [text, attachedImages.length, onHasDraftChange, onClose]);

  const handleSubmit = useCallback(
    (payload: { text: string; images: string[] }) => {
      setText('');
      setAttachedImages([]);
      onHasDraftChange?.(false);
      onClose();
      onSubmitPost(payload);
    },
    [onHasDraftChange, onClose, onSubmitPost]
  );

  const handleSelectManual = useCallback(
    (lib: LibraryRecord) => {
      onHasDraftChange?.(Boolean(text.trim()) || attachedImages.length > 0);
      onClose();
      onSelectManualLibrary(lib);
    },
    [text, attachedImages.length, onHasDraftChange, onClose, onSelectManualLibrary]
  );

  return (
    <BottomSheetModal
      visible={visible}
      onClose={handleClose}
      maxHeight="88%"
      maxWidth={680}
      header={
        <View style={styles.header}>
          <View style={styles.headerTitleRow}>
            <Feather name="feather" size={17} color={colors.brand} />
            <Text style={styles.headerTitle}>记一条日常</Text>
            {targetDateLabel ? (
              <View style={styles.targetDateBadge}>
                <Text style={styles.targetDateText}>补记 · {targetDateLabel}</Text>
              </View>
            ) : null}
          </View>
          <Pressable
            onPress={handleClose}
            hitSlop={8}
            accessibilityLabel="关闭记录弹窗"
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
          >
            <Feather name="x" size={20} color={colors.inkSecondary} />
          </Pressable>
        </View>
      }
    >
      {visible ? (
        <TimelineComposerBody
          initialAction={initialAction}
          text={text}
          setText={setText}
          attachedImages={attachedImages}
          setAttachedImages={setAttachedImages}
          enabledTopLibraries={enabledTopLibraries}
          hasApiKey={hasApiKey}
          onSubmit={handleSubmit}
          onSelectManualLibrary={handleSelectManual}
        />
      ) : null}
    </BottomSheetModal>
  );
}

interface TimelineComposerBodyProps {
  initialAction: TimelineComposerInitialAction;
  text: string;
  setText: React.Dispatch<React.SetStateAction<string>>;
  attachedImages: string[];
  setAttachedImages: React.Dispatch<React.SetStateAction<string[]>>;
  enabledTopLibraries: LibraryRecord[];
  hasApiKey: boolean;
  onSubmit: (payload: { text: string; images: string[] }) => void;
  onSelectManualLibrary: (lib: LibraryRecord) => void;
}

function TimelineComposerBody({
  initialAction,
  text,
  setText,
  attachedImages,
  setAttachedImages,
  enabledTopLibraries,
  hasApiKey,
  onSubmit,
  onSelectManualLibrary,
}: TimelineComposerBodyProps) {
  const { colors, tones } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const [pickingImage, setPickingImage] = useState(false);
  const [voiceLoadingMsg, setVoiceLoadingMsg] = useState<string | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [manualPickerOpen, setManualPickerOpen] = useState(false);

  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const didTriggerActionRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const handleVoiceTranscribed = useCallback(
    (transcribed: string) => {
      const clean = transcribed.trim();
      if (!clean) return;
      setText((prev) => (prev.trim() ? `${prev.trimEnd()} ${clean}` : clean));
    },
    [setText]
  );

  const {
    isRecording,
    recordPulse,
    formattedRecordTime,
    startRecording,
    toggleRecording,
  } = useVoiceRecorder({
    onTranscribed: handleVoiceTranscribed,
    onLoadingChange: setVoiceLoadingMsg,
    onError: setComposerError,
    webUnsupportedMessage: '网页预览暂不支持录音，请直接打字或选择图片（手机端支持语音输入）',
  });

  useEffect(() => {
    if (didTriggerActionRef.current) return;
    didTriggerActionRef.current = true;

    if (initialAction === 'voice') {
      const timer = setTimeout(() => {
        if (!mountedRef.current) return;
        if (Platform.OS !== 'web' && !hasApiKey) {
          setComposerError('语音听写需要先在「设置」中配置 DeepSeek API Key');
          return;
        }
        void startRecording();
      }, 180);
      return () => clearTimeout(timer);
    }

    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 160);
    return () => clearTimeout(timer);
  }, [initialAction, hasApiKey, startRecording]);

  const handleToggleVoice = useCallback(async () => {
    setComposerError(null);
    if (!isRecording && Platform.OS !== 'web' && !hasApiKey) {
      setComposerError('语音听写需要先在「设置」中配置 DeepSeek API Key');
      return;
    }
    if (isRecording) {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      await toggleRecording(controller.signal);
    } else {
      await toggleRecording();
    }
  }, [isRecording, hasApiKey, toggleRecording]);

  const handlePickPhoto = useCallback(
    async (fromCamera: boolean) => {
      if (pickingImage) return;
      if (attachedImages.length >= MAX_ATTACHED_IMAGES) {
        setComposerError(`单条日常最多附带 ${MAX_ATTACHED_IMAGES} 张图片`);
        return;
      }
      try {
        setComposerError(null);
        setPickingImage(true);
        const asset = await pickImageAsset(fromCamera, '需要相机权限才能直接拍照');
        if (!mountedRef.current) return;
        if (asset) {
          const storedPath = await savePickedImageToStorage(asset);
          if (!mountedRef.current) return;
          setAttachedImages((prev) => [...prev, storedPath]);
        }
      } catch (err) {
        if (mountedRef.current) {
          setComposerError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (mountedRef.current) {
          setPickingImage(false);
        }
      }
    },
    [pickingImage, attachedImages.length, setAttachedImages]
  );

  const handleRemoveImage = useCallback(
    (index: number) => {
      setAttachedImages((prev) => prev.filter((_, idx) => idx !== index));
      setComposerError(null);
    },
    [setAttachedImages]
  );

  const handleToggleManualPicker = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setManualPickerOpen((prev) => !prev);
  }, []);

  const canSend =
    (Boolean(text.trim()) || attachedImages.length > 0) &&
    !isRecording &&
    !voiceLoadingMsg &&
    !pickingImage;

  const handleSend = useCallback(() => {
    if (!canSend) return;
    onSubmit({ text: text.trim(), images: [...attachedImages] });
  }, [canSend, text, attachedImages, onSubmit]);

  return (
    <>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* 错误提示条 */}
        {composerError ? (
          <View style={styles.errorStrip}>
            <Feather name="alert-circle" size={13} color={colors.danger} />
            <Text style={styles.errorText} numberOfLines={2}>
              {composerError}
            </Text>
            <Pressable hitSlop={8} onPress={() => setComposerError(null)}>
              <Feather name="x" size={14} color={colors.danger} />
            </Pressable>
          </View>
        ) : null}

        {/* 录音或语音听写状态条 */}
        {isRecording ? (
          <Pressable
            onPress={() => void handleToggleVoice()}
            style={({ pressed }) => [styles.recordingBar, pressed && { opacity: 0.85 }]}
          >
            <Animated.View style={[styles.recordDot, { opacity: recordPulse }]} />
            <Text style={styles.recordingText}>
              正在录音 {formattedRecordTime} · 点击结束并转为文字
            </Text>
            <View style={styles.stopChip}>
              <Feather name="square" size={11} color={colors.inkInverse} />
              <Text style={styles.stopChipText}>停止</Text>
            </View>
          </Pressable>
        ) : voiceLoadingMsg ? (
          <View style={styles.transcribingBar}>
            <ActivityIndicator size="small" color={colors.brand} />
            <Text style={styles.transcribingText}>{voiceLoadingMsg}</Text>
          </View>
        ) : null}

        {/* 主输入框 */}
        <TextInput
          ref={inputRef}
          id="input-timeline-composer"
          value={text}
          onChangeText={(val) => {
            setText(val);
            if (composerError) setComposerError(null);
          }}
          placeholder="记点什么… 消费、读书进度、好物或此刻心情"
          placeholderTextColor={colors.inkMuted}
          multiline
          textAlignVertical="top"
          maxLength={4000}
          style={styles.input}
        />

        {/* 本地图片预览条 */}
        {attachedImages.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.previewStrip}
          >
            {attachedImages.map((storedImg, idx) => {
              const uri = resolveImageUri(storedImg);
              if (!uri) return null;
              return (
                <View key={`${storedImg}-${idx}`} style={styles.previewItem}>
                  <View style={styles.previewThumbWrap}>
                    <Image source={{ uri }} style={styles.previewThumb} contentFit="cover" />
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
          </ScrollView>
        ) : null}

        {/* 快捷工具行：选图 / 拍照 / 语音 / 手动分类记 */}
        <View style={styles.toolbarRow}>
          <View style={styles.mediaTools}>
            <Pressable
              disabled={pickingImage || isRecording}
              onPress={() => void handlePickPhoto(false)}
              style={({ pressed }) => [
                styles.toolBtn,
                (pickingImage || isRecording) && { opacity: 0.45 },
                pressed && { opacity: 0.7 },
              ]}
            >
              {pickingImage ? (
                <ActivityIndicator size="small" color={colors.brand} style={styles.miniSpinner} />
              ) : (
                <Feather name="image" size={15} color={colors.inkSecondary} />
              )}
              <Text style={styles.toolBtnText}>选图</Text>
            </Pressable>

            {Platform.OS !== 'web' ? (
              <Pressable
                disabled={pickingImage || isRecording}
                onPress={() => void handlePickPhoto(true)}
                style={({ pressed }) => [
                  styles.toolBtn,
                  (pickingImage || isRecording) && { opacity: 0.45 },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Feather name="camera" size={15} color={colors.inkSecondary} />
                <Text style={styles.toolBtnText}>拍照</Text>
              </Pressable>
            ) : null}

            <Pressable
              disabled={Boolean(voiceLoadingMsg)}
              onPress={() => void handleToggleVoice()}
              accessibilityLabel={isRecording ? '正在录音，点击停止' : '语音输入'}
              style={({ pressed }) => [
                styles.toolBtn,
                isRecording && styles.toolBtnRecording,
                Boolean(voiceLoadingMsg) && { opacity: 0.45 },
                pressed && { opacity: 0.72 },
              ]}
            >
              <Feather
                name="mic"
                size={15}
                color={isRecording ? colors.danger : colors.inkSecondary}
              />
              <Text style={[styles.toolBtnText, isRecording && styles.toolBtnRecordingText]}>
                {isRecording ? '录音中' : '语音'}
              </Text>
            </Pressable>
          </View>

          {enabledTopLibraries.length > 0 ? (
            <Pressable
              onPress={handleToggleManualPicker}
              style={({ pressed }) => [
                styles.manualToggleBtn,
                manualPickerOpen && styles.manualToggleBtnActive,
                pressed && { opacity: 0.75 },
              ]}
            >
              <Feather
                name="layers"
                size={13}
                color={manualPickerOpen ? colors.brand : colors.inkSecondary}
              />
              <Text
                style={[styles.manualToggleText, manualPickerOpen && { color: colors.brand }]}
              >
                手动分类记
              </Text>
              <Feather
                name={manualPickerOpen ? 'chevron-up' : 'chevron-down'}
                size={13}
                color={manualPickerOpen ? colors.brand : colors.inkMuted}
              />
            </Pressable>
          ) : null}
        </View>

        {/* 手动分类记抽屉 */}
        {manualPickerOpen && enabledTopLibraries.length > 0 ? (
          <View style={styles.manualDrawer}>
            <Text style={styles.manualDrawerLabel}>选择分类直接记录</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.manualChipList}
            >
              {enabledTopLibraries.map((lib) => {
                const tone = tones[lib.color] ?? tones.teal;
                return (
                  <Pressable
                    key={lib.id}
                    onPress={() => {
                      setManualPickerOpen(false);
                      onSelectManualLibrary(lib);
                    }}
                    style={({ pressed }) => [
                      styles.manualLibChip,
                      { backgroundColor: tone.soft },
                      pressed && { opacity: 0.76, transform: [{ scale: 0.97 }] },
                    ]}
                  >
                    <Text style={styles.manualLibIcon}>{lib.icon}</Text>
                    <Text style={[styles.manualLibName, { color: tone.ink }]}>{lib.name}</Text>
                    {!lib.autoSyncTimeline ? (
                      <Text style={styles.manualLibSyncBadge}>仅专题</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
      </ScrollView>

      {/* 底部发送栏 */}
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]}>
        <Text style={styles.footerHint} numberOfLines={1}>
          {hasApiKey ? '发送后自动归类到对应专题' : '离线直存 · 连接助手后可智能整理'}
        </Text>
        <Pressable
          id="btn-timeline-send"
          disabled={!canSend}
          onPress={handleSend}
          accessibilityLabel="发送日常记录"
          style={({ pressed }) => [
            styles.sendBtn,
            !canSend && styles.sendBtnDisabled,
            pressed && canSend && { opacity: 0.86, transform: [{ scale: 0.97 }] },
          ]}
        >
          <Feather
            name="arrow-up"
            size={16}
            color={canSend ? colors.inkInverse : colors.inkMuted}
          />
          <Text style={[styles.sendBtnText, !canSend && styles.sendBtnTextDisabled]}>发送</Text>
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
    targetDateBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: colors.brandSoft,
    },
    targetDateText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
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
      maxHeight: 460,
    },
    scrollContent: {
      paddingHorizontal: 18,
      paddingTop: 14,
      paddingBottom: 14,
      gap: 12,
    },
    errorStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.dangerSoft,
      paddingHorizontal: 11,
      paddingVertical: 8,
      borderRadius: 11,
    },
    errorText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      color: colors.danger,
    },
    recordingBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.dangerSurface,
      borderWidth: 1,
      borderColor: colors.dangerBorder,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    recordDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.danger,
    },
    recordingText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      color: colors.danger,
    },
    stopChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: colors.danger,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
    },
    stopChipText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.inkInverse,
    },
    transcribingBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.brandSoft,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    transcribingText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand,
    },
    input: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 112,
      maxHeight: 210,
      fontSize: 15,
      lineHeight: 23,
      color: colors.inkPrimary,
    },
    previewStrip: {
      flexDirection: 'row',
      gap: 10,
      paddingTop: 4,
      paddingRight: 6,
    },
    previewItem: {
      position: 'relative',
    },
    previewThumbWrap: {
      width: 68,
      height: 68,
      borderRadius: 12,
      overflow: 'hidden',
      backgroundColor: colors.bgSubtle,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    previewThumb: {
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
    toolbarRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    mediaTools: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    toolBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    toolBtnRecording: {
      backgroundColor: colors.dangerSoft,
      borderColor: colors.dangerBorder,
    },
    toolBtnRecordingText: {
      color: colors.danger,
    },
    miniSpinner: {
      transform: [{ scale: 0.72 }],
    },
    toolBtnText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    manualToggleBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.bgSubtle,
    },
    manualToggleBtnActive: {
      backgroundColor: colors.brandSoft,
    },
    manualToggleText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.inkSecondary,
    },
    manualDrawer: {
      backgroundColor: colors.bgCanvas,
      borderRadius: 13,
      paddingHorizontal: 11,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      gap: 8,
    },
    manualDrawerLabel: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.inkMuted,
      marginLeft: 2,
    },
    manualChipList: {
      flexDirection: 'row',
      gap: 7,
    },
    manualLibChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 10,
    },
    manualLibIcon: {
      fontSize: 14,
    },
    manualLibName: {
      fontSize: 12,
      fontWeight: '700',
    },
    manualLibSyncBadge: {
      fontSize: 10,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    footer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingHorizontal: 18,
      paddingTop: 11,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
      backgroundColor: colors.bgSurface,
    },
    footerHint: {
      flex: 1,
      fontSize: 12,
      fontWeight: '500',
      color: colors.inkMuted,
    },
    sendBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      paddingHorizontal: 18,
      paddingVertical: 10,
      borderRadius: 999,
      backgroundColor: colors.brand,
      flexShrink: 0,
    },
    sendBtnDisabled: {
      backgroundColor: colors.bgMuted,
    },
    sendBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkInverse,
    },
    sendBtnTextDisabled: {
      color: colors.inkMuted,
    },
  });
