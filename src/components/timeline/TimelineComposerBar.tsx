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
import { useVoiceRecorder } from '@/components/ai/omni-capture/useVoiceRecorder';
import { Palette, ToneMap } from '@/constants/design-tokens';
import type { LibraryRecord } from '@/db/models';
import {
  pickImageAsset,
  resolveImageUri,
  savePickedImageToStorage,
} from '@/engine/image-storage';

const MAX_ATTACHED_IMAGES = 6;

export interface TimelineComposerBarProps {
  enabledTopLibraries: LibraryRecord[];
  hasApiKey: boolean;
  onSubmitPost: (payload: { text: string; images: string[] }) => void;
  onSelectManualLibrary: (lib: LibraryRecord) => void;
  onPreviewImage?: (uri: string, caption?: string) => void;
  onComposerInteract?: () => void;
}

export function TimelineComposerBar({
  enabledTopLibraries,
  hasApiKey,
  onSubmitPost,
  onSelectManualLibrary,
  onPreviewImage,
  onComposerInteract,
}: TimelineComposerBarProps) {
  const [text, setText] = useState('');
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  const [pickingImage, setPickingImage] = useState(false);
  const [voiceLoadingMsg, setVoiceLoadingMsg] = useState<string | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [manualPickerOpen, setManualPickerOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleVoiceTranscribed = useCallback((transcribed: string) => {
    const clean = transcribed.trim();
    if (!clean) return;
    setText((prev) => (prev.trim() ? `${prev.trimEnd()} ${clean}` : clean));
  }, []);

  const {
    isRecording,
    recordPulse,
    formattedRecordTime,
    toggleRecording,
  } = useVoiceRecorder({
    onTranscribed: handleVoiceTranscribed,
    onLoadingChange: setVoiceLoadingMsg,
    onError: setComposerError,
  });

  const handleToggleVoice = useCallback(async () => {
    onComposerInteract?.();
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
  }, [isRecording, hasApiKey, toggleRecording, onComposerInteract]);

  const handlePickPhoto = useCallback(
    async (fromCamera: boolean) => {
      onComposerInteract?.();
      if (pickingImage) return;
      if (attachedImages.length >= MAX_ATTACHED_IMAGES) {
        setComposerError(`单条日常最多附带 ${MAX_ATTACHED_IMAGES} 张图片`);
        return;
      }
      try {
        setComposerError(null);
        setPickingImage(true);
        const asset = await pickImageAsset(fromCamera, '需要相机权限才能直接拍照');
        if (asset) {
          const storedPath = await savePickedImageToStorage(asset);
          setAttachedImages((prev) => [...prev, storedPath]);
        }
      } catch (err) {
        setComposerError(err instanceof Error ? err.message : String(err));
      } finally {
        setPickingImage(false);
      }
    },
    [pickingImage, attachedImages.length, onComposerInteract]
  );

  const handleRemoveImage = useCallback((index: number) => {
    setAttachedImages((prev) => prev.filter((_, idx) => idx !== index));
  }, []);

  const handleToggleManualPicker = useCallback(() => {
    onComposerInteract?.();
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setManualPickerOpen((prev) => !prev);
  }, [onComposerInteract]);

  const canSend =
    (Boolean(text.trim()) || attachedImages.length > 0) &&
    !isRecording &&
    !voiceLoadingMsg &&
    !pickingImage;

  const handleSend = useCallback(() => {
    if (!canSend) return;
    const trimmed = text.trim();
    const imagesToSend = [...attachedImages];

    // 立即清空输入区，确保 0ms 非阻塞体验
    setText('');
    setAttachedImages([]);
    setComposerError(null);
    setManualPickerOpen(false);

    onSubmitPost({ text: trimmed, images: imagesToSend });
  }, [canSend, text, attachedImages, onSubmitPost]);

  return (
    <View style={styles.outer}>
      <View style={styles.inner}>
        {/* 错误提示条 */}
        {composerError ? (
          <View style={styles.errorStrip}>
            <Feather name="alert-circle" size={13} color={Palette.danger} />
            <Text style={styles.errorText} numberOfLines={2}>
              {composerError}
            </Text>
            <Pressable hitSlop={8} onPress={() => setComposerError(null)}>
              <Feather name="x" size={14} color={Palette.danger} />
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
              <Feather name="square" size={11} color={Palette.inkInverse} />
              <Text style={styles.stopChipText}>停止</Text>
            </View>
          </Pressable>
        ) : voiceLoadingMsg ? (
          <View style={styles.transcribingBar}>
            <ActivityIndicator size="small" color={Palette.brand} />
            <Text style={styles.transcribingText}>{voiceLoadingMsg}</Text>
          </View>
        ) : null}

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
                const tone = ToneMap[lib.color] ?? ToneMap.teal;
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
                  <Pressable
                    onPress={() => onPreviewImage?.(uri, '待发送图片')}
                    style={styles.previewThumbWrap}
                  >
                    <Image source={{ uri }} style={styles.previewThumb} contentFit="cover" />
                  </Pressable>
                  <Pressable
                    onPress={() => handleRemoveImage(idx)}
                    hitSlop={6}
                    accessibilityLabel="移除图片"
                    style={({ pressed }) => [
                      styles.removeImgBtn,
                      pressed && { opacity: 0.75 },
                    ]}
                  >
                    <Feather name="x" size={11} color={Palette.inkInverse} />
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        ) : null}

        {/* 主输入行与发送按钮 */}
        <View style={styles.inputRow}>
          <TextInput
            id="input-timeline-composer"
            value={text}
            onFocus={() => onComposerInteract?.()}
            onChangeText={(val) => {
              onComposerInteract?.();
              setText(val);
              if (composerError) setComposerError(null);
            }}
            placeholder="记点什么… 消费、读书进度、好物或此刻心情"
            placeholderTextColor={Palette.inkMuted}
            multiline
            maxLength={4000}
            style={styles.input}
          />
          <Pressable
            id="btn-timeline-send"
            disabled={!canSend}
            onPress={handleSend}
            accessibilityLabel="发送日常记录"
            style={({ pressed }) => [
              styles.sendBtn,
              !canSend && styles.sendBtnDisabled,
              pressed && canSend && { opacity: 0.85, transform: [{ scale: 0.95 }] },
            ]}
          >
            <Feather
              name="arrow-up"
              size={18}
              color={canSend ? Palette.inkInverse : Palette.inkMuted}
            />
          </Pressable>
        </View>

        {/* 底部紧凑工具栏 */}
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
                <ActivityIndicator size="small" color={Palette.brand} style={styles.miniSpinner} />
              ) : (
                <Feather name="image" size={15} color={Palette.inkSecondary} />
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
                <Feather name="camera" size={15} color={Palette.inkSecondary} />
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
                color={isRecording ? Palette.danger : Palette.inkSecondary}
              />
              <Text
                style={[styles.toolBtnText, isRecording && styles.toolBtnRecordingText]}
              >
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
                color={manualPickerOpen ? Palette.brand : Palette.inkSecondary}
              />
              <Text
                style={[
                  styles.manualToggleText,
                  manualPickerOpen && { color: Palette.brand },
                ]}
              >
                手动分类记
              </Text>
              <Feather
                name={manualPickerOpen ? 'chevron-down' : 'chevron-up'}
                size={13}
                color={manualPickerOpen ? Palette.brand : Palette.inkMuted}
              />
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    width: '100%',
    backgroundColor: Palette.bgSurface,
    borderTopWidth: 1,
    borderTopColor: Palette.borderHairline,
    shadowColor: '#181A19',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 6,
  },
  inner: {
    width: '100%',
    maxWidth: 880,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 9,
    gap: 8,
  },
  errorStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Palette.dangerSoft,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: Palette.danger,
  },
  recordingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFF5F6',
    borderWidth: 1,
    borderColor: '#FECDD3',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  recordDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Palette.danger,
  },
  recordingText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: Palette.danger,
  },
  stopChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Palette.danger,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  stopChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: Palette.inkInverse,
  },
  transcribingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Palette.brandSoft,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  transcribingText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.brand,
  },
  manualDrawer: {
    backgroundColor: Palette.bgCanvas,
    borderRadius: 13,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    gap: 7,
  },
  manualDrawerLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: Palette.inkMuted,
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
    color: Palette.inkMuted,
  },
  previewStrip: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 4,
    paddingRight: 6,
  },
  previewItem: {
    position: 'relative',
  },
  previewThumbWrap: {
    width: 58,
    height: 58,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: Palette.bgSubtle,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
  },
  previewThumb: {
    width: '100%',
    height: '100%',
  },
  removeImgBtn: {
    position: 'absolute',
    top: -5,
    right: -5,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(24, 26, 25, 0.82)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 9,
    backgroundColor: Palette.bgCanvas,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Palette.borderHairline,
    paddingLeft: 13,
    paddingRight: 7,
    paddingVertical: 6,
  },
  input: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    color: Palette.inkPrimary,
    minHeight: 34,
    maxHeight: 112,
    paddingTop: Platform.OS === 'ios' ? 7 : 5,
    paddingBottom: Platform.OS === 'ios' ? 7 : 5,
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: Palette.brand,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sendBtnDisabled: {
    backgroundColor: Palette.bgMuted,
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
    gap: 4,
  },
  toolBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 9,
    backgroundColor: Palette.bgCanvas,
  },
  toolBtnRecording: {
    backgroundColor: Palette.dangerSoft,
  },
  toolBtnRecordingText: {
    color: Palette.danger,
  },
  miniSpinner: {
    transform: [{ scale: 0.72 }],
  },
  toolBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.inkSecondary,
  },
  manualToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: Palette.bgSubtle,
  },
  manualToggleBtnActive: {
    backgroundColor: Palette.brandSoft,
  },
  manualToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.inkSecondary,
  },
});
