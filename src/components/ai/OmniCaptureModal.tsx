import Feather from '@expo/vector-icons/Feather';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { runAnalystAgent, runArchitectAgent } from '@/ai/agents';
import { isAbortError } from '@/ai/deepseek-client';
import type { AnalystAnswer, ArchitectPlan } from '@/ai/schemas';
import { AnalystResultView } from '@/components/ai/omni-capture/AnalystResultView';
import { ArchitectPlanView } from '@/components/ai/omni-capture/ArchitectPlanView';
import {
  buildContextualExamples,
  getPrimarySendLabel,
  getRoleSafetyHint,
  getSceneHeaderConfig,
  getSceneInputPlaceholder,
  resolveRoleForScene,
} from '@/components/ai/omni-capture/scene-config';
import { useVoiceRecorder } from '@/components/ai/omni-capture/useVoiceRecorder';
import { BottomSheetModal } from '@/components/ui/BottomSheetModal';
import type { ThemeTokens } from '@/constants/design-tokens';
import {
  readAtRevision,
  useOmniModalActions,
  useOmniModalState,
  useRepository,
} from '@/context/omni-context';
import { useReminders } from '@/context/reminder-context';
import { useTheme, useThemedStyles } from '@/context/theme-context';
import type { ArchitectLibraryDiff } from '@/db/models';
import { createId } from '@/engine/id';
import type { DashboardWidget } from '@/schema/view-dsl';
import { useSafeNavigation } from '@/utils/navigation';

type ModalResult =
  | { role: 'architect'; plan: ArchitectPlan }
  | { role: 'analyst'; answer: AnalystAnswer };

export function OmniCaptureModal() {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { libraries } = useRepository();
  const { omniModalVisible, omniScene, omniTargetSlug, omniInitialAction } = useOmniModalState();
  const { closeOmniCapture } = useOmniModalActions();

  const targetLib = useMemo(
    () => (omniTargetSlug ? libraries.find((l) => l.slug === omniTargetSlug) : undefined),
    [libraries, omniTargetSlug]
  );

  const headerConfig = getSceneHeaderConfig(omniScene, targetLib);
  const sessionKey = `${omniScene}::${omniTargetSlug ?? ''}::${omniInitialAction}`;

  return (
    <BottomSheetModal
      visible={omniModalVisible}
      onClose={closeOmniCapture}
      maxHeight="90%"
      maxWidth={680}
      header={
        <View style={styles.header}>
          <View style={styles.headerTitleRow}>
            <Feather name={headerConfig.icon} size={18} color={colors.brand} />
            <Text style={styles.headerTitle} numberOfLines={1}>
              {headerConfig.title}
            </Text>
            <View style={styles.roleBadge}>
              <Text style={styles.roleBadgeText}>{headerConfig.roleBadge}</Text>
            </View>
          </View>
          <Pressable
            onPress={closeOmniCapture}
            hitSlop={8}
            style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}
          >
            <Feather name="x" size={20} color={colors.inkSecondary} />
          </Pressable>
        </View>
      }
    >
      {omniModalVisible ? <OmniCaptureBody key={sessionKey} /> : null}
    </BottomSheetModal>
  );
}

function OmniCaptureBody() {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const nav = useSafeNavigation();
  const insets = useSafeAreaInsets();
  const { repo, libraries, revision, hasApiKey } = useRepository();
  const { notificationPermission, requestNotificationPermission } = useReminders();
  const { omniScene, omniTargetSlug, omniInitialAction } = useOmniModalState();
  const { closeOmniCapture } = useOmniModalActions();

  const [inputText, setInputText] = useState('');
  const [loadingStep, setLoadingStep] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [result, setResult] = useState<ModalResult | null>(null);
  const [composerExpanded, setComposerExpanded] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const didTriggerActionRef = useRef(false);

  const handleVoiceTranscribed = useCallback((text: string) => {
    setInputText((prev) => (prev ? `${prev} ${text}` : text));
  }, []);

  const {
    isRecording,
    recordPulse,
    formattedRecordTime,
    startRecording,
    toggleRecording,
  } = useVoiceRecorder({
    onTranscribed: handleVoiceTranscribed,
    onLoadingChange: setLoadingStep,
    onError: setErrorMsg,
  });

  // 弹窗卸载或关闭时立即中止所有在途网络请求，避免竞态回写
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (didTriggerActionRef.current || omniInitialAction !== 'voice') return;
    didTriggerActionRef.current = true;

    const timer = setTimeout(() => {
      if (Platform.OS !== 'web' && !hasApiKey) {
        setErrorMsg('语音听写需要先在「设置」中配置 DeepSeek API Key');
        return;
      }
      void startRecording();
    }, 180);

    return () => clearTimeout(timer);
  }, [omniInitialAction, hasApiKey, startRecording]);

  const role = resolveRoleForScene(omniScene);
  const isArchitectRole = role === 'architect';
  const libMap = useMemo(() => new Map(libraries.map((l) => [l.slug, l])), [libraries]);
  const existingSlugs = useMemo(() => new Set(libraries.map((l) => l.slug)), [libraries]);
  const targetLib = omniTargetSlug ? libMap.get(omniTargetSlug) : undefined;
  const showComposerBody = !result || composerExpanded;

  const handleToggleVoicePress = () => {
    setErrorMsg(null);
    if (!isRecording && Platform.OS !== 'web' && !hasApiKey) {
      setErrorMsg('语音听写需要先在「设置」中配置 DeepSeek API Key');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    void toggleRecording(controller.signal);
  };

  const handleSend = async () => {
    if (!repo) return;
    const cleanText = inputText.trim();
    if (!cleanText) {
      setErrorMsg(
        isArchitectRole
          ? '请描述你想新建或定制的专题分类与字段，也可以直接语音输入'
          : '请输入你想统计的问题或图表需求，也可以直接语音提问'
      );
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      setErrorMsg(null);
      setSuccessMsg(null);
      setResult(null);

      const onProgress = (msg: string) => {
        if (!controller.signal.aborted) {
          setLoadingStep(msg);
        }
      };

      if (isArchitectRole) {
        const plan = await runArchitectAgent(repo, cleanText, onProgress, {
          targetLibrarySlug: omniTargetSlug,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setResult({ role: 'architect', plan });
        setComposerExpanded(false);
      } else {
        const answer = await runAnalystAgent(repo, cleanText, onProgress, {
          targetLibrarySlug: omniTargetSlug,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setResult({ role: 'analyst', answer });
        setComposerExpanded(false);
      }
    } catch (err) {
      if (isAbortError(err)) return;
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      if (abortRef.current === controller) {
        setLoadingStep(null);
      }
    }
  };

  const architectDiffs: ArchitectLibraryDiff[] = useMemo(
    () =>
      isArchitectRole && result?.role === 'architect'
        ? readAtRevision(repo, revision, (r) => r.analyzeArchitectPlanDiff(result.plan), [])
        : [],
    [repo, revision, isArchitectRole, result]
  );
  const hasDestructivePlanChanges = architectDiffs.some((d) => d.hasDestructiveChanges);

  const handleConfirmPlan = () => {
    if (!repo || !isArchitectRole || result?.role !== 'architect') return;
    try {
      const hasEnabledReminders = (result.plan.reminderRules ?? []).some(
        (r) => r.isEnabled !== false
      );
      repo.applyArchitectPlan(result.plan, {
        allowDestructiveFieldChanges: hasDestructivePlanChanges,
      });
      if (hasEnabledReminders && notificationPermission === 'undetermined') {
        void requestNotificationPermission();
      }
      closeOmniCapture();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePinWidget = (w: DashboardWidget) => {
    if (!repo) return;
    try {
      const targetSlugForWidget = omniTargetSlug ?? null;
      repo.saveDashboardWidget({ ...w, id: createId('wdg') }, targetSlugForWidget);
      setSuccessMsg(
        targetSlugForWidget && targetLib
          ? `已将「${w.title}」固定到「${targetLib.name}」与统计总览！`
          : `已将「${w.title}」固定到统计总览！`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const inputPlaceholder = getSceneInputPlaceholder({
    scene: omniScene,
    targetLib,
  });

  const contextualExamples = buildContextualExamples({
    scene: omniScene,
    targetLib,
  });

  return (
    <>
      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        keyboardShouldPersistTaps="handled"
      >
        {!hasApiKey ? (
          <Pressable
            onPress={() => {
              closeOmniCapture();
              setTimeout(() => {
                nav.navigate('/(tabs)/settings');
              }, 200);
            }}
            style={({ pressed }) => [styles.keyNotice, pressed && { opacity: 0.78 }]}
          >
            <Feather name="key" size={15} color={colors.warning} />
            <Text style={styles.keyNoticeText}>
              还未填写 API Key，点这里去「设置」连接后即可使用 →
            </Text>
          </Pressable>
        ) : null}

        {result && !composerExpanded ? (
          <Pressable
            onPress={() => {
              LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
              setComposerExpanded(true);
            }}
            style={({ pressed }) => [styles.collapsedPromptBar, pressed && { opacity: 0.78 }]}
          >
            <Feather name="message-square" size={14} color={colors.brand} />
            <Text style={styles.collapsedPromptText} numberOfLines={1}>
              {inputText.trim() || '已发送请求'}
            </Text>
            <View style={styles.collapsedPromptAction}>
              <Text style={styles.collapsedPromptActionText}>修改</Text>
              <Feather name="chevron-down" size={13} color={colors.brand} />
            </View>
          </Pressable>
        ) : null}

        {showComposerBody ? (
          <>
            <TextInput
              value={inputText}
              onChangeText={setInputText}
              multiline
              placeholder={inputPlaceholder}
              placeholderTextColor={colors.inkMuted}
              style={styles.omniInput}
            />

            <View style={styles.toolsRow}>
              <Pressable
                onPress={handleToggleVoicePress}
                style={[styles.toolChip, isRecording && styles.toolChipRecording]}
              >
                {isRecording ? (
                  <Animated.View style={[styles.recordingPulseDot, { opacity: recordPulse }]} />
                ) : (
                  <Feather name="mic" size={15} color={colors.brand} />
                )}
                <Text style={[styles.toolChipText, isRecording && { color: colors.inkInverse }]}>
                  {isRecording ? `停止 ${formattedRecordTime}` : '语音'}
                </Text>
              </Pressable>

              <Text style={styles.modeSafetyHint}>{getRoleSafetyHint(role)}</Text>
            </View>

            {isRecording ? (
              <View style={styles.recordingBanner}>
                <Animated.View style={[styles.recordingBannerDot, { opacity: recordPulse }]} />
                <Text style={styles.recordingBannerText}>
                  正在录音 {formattedRecordTime} · 说完后点上方停止按钮自动转文字
                </Text>
              </View>
            ) : null}

            {!result && !loadingStep && contextualExamples.length > 0 ? (
              <View style={styles.examplesBox}>
                {contextualExamples.map((ex, i) => (
                  <Pressable
                    key={i}
                    onPress={() => setInputText(ex.text)}
                    style={styles.examplePill}
                  >
                    <Text style={styles.exampleTag}>{ex.tag}</Text>
                    <Text style={styles.exampleText} numberOfLines={1}>
                      {ex.text}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        ) : null}

        {errorMsg ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {successMsg ? (
          <View style={styles.successBanner}>
            <Feather name="check-circle" size={15} color={colors.success} />
            <Text style={styles.successText}>{successMsg}</Text>
          </View>
        ) : null}

        {loadingStep ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="small" color={colors.brand} />
            <Text style={styles.loadingText}>{loadingStep}</Text>
          </View>
        ) : null}

        {isArchitectRole && result?.role === 'architect' ? (
          <ArchitectPlanView
            plan={result.plan}
            diffs={architectDiffs}
            hasDestructiveChanges={hasDestructivePlanChanges}
            existingSlugs={existingSlugs}
            libMap={libMap}
          />
        ) : null}

        {result?.role === 'analyst' ? (
          <AnalystResultView answer={result.answer} onPinWidget={handlePinWidget} />
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 14) }]}>
        {isArchitectRole && result?.role === 'architect' ? (
          <>
            <Pressable
              onPress={() => {
                setResult(null);
                setComposerExpanded(true);
              }}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>取消</Text>
            </Pressable>
            <Pressable
              onPress={handleConfirmPlan}
              style={[
                styles.primaryBtn,
                hasDestructivePlanChanges && { backgroundColor: colors.danger },
              ]}
            >
              <Feather name="check" size={16} color={colors.inkInverse} />
              <Text style={styles.primaryBtnText}>
                {hasDestructivePlanChanges ? '已知晓风险，仍要应用' : '确认应用'}
              </Text>
            </Pressable>
          </>
        ) : result?.role === 'analyst' ? (
          <>
            <Pressable
              onPress={() => {
                setResult(null);
                setSuccessMsg(null);
                setComposerExpanded(true);
              }}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>继续问</Text>
            </Pressable>
            <Pressable onPress={closeOmniCapture} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>完成</Text>
            </Pressable>
          </>
        ) : (
          <Pressable
            disabled={Boolean(loadingStep) || isRecording}
            onPress={() => void handleSend()}
            style={[
              styles.primaryBtn,
              { flex: 1 },
              (Boolean(loadingStep) || isRecording) && { opacity: 0.5 },
            ]}
          >
            <Feather
              name={isArchitectRole ? 'sliders' : 'bar-chart-2'}
              size={15}
              color={colors.inkInverse}
            />
            <Text style={styles.primaryBtnText}>{getPrimarySendLabel(role)}</Text>
          </Pressable>
        )}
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
      paddingTop: 10,
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.borderHairline,
    },
    headerTitleRow: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginRight: 8,
    },
    headerTitle: {
      flexShrink: 1,
      fontSize: 16,
      fontWeight: '700',
      color: colors.inkPrimary,
    },
    roleBadge: {
      backgroundColor: colors.brandSoft,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
    },
    roleBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
    },
    closeBtn: {
      padding: 4,
    },
    body: {
      paddingHorizontal: 20,
    },
    bodyContent: {
      paddingVertical: 14,
      gap: 12,
    },
    collapsedPromptBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    collapsedPromptText: {
      flex: 1,
      fontSize: 13,
      fontWeight: '600',
      color: colors.inkPrimary,
    },
    collapsedPromptAction: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
    },
    collapsedPromptActionText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand,
    },
    recordingPulseDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.inkInverse,
    },
    recordingBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.dangerSoft,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
    },
    recordingBannerDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.danger,
    },
    recordingBannerText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      color: colors.danger,
    },
    keyNotice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.warningSoft,
      padding: 12,
      borderRadius: 12,
    },
    keyNoticeText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      color: colors.warning,
    },
    omniInput: {
      minHeight: 88,
      backgroundColor: colors.bgCanvas,
      borderWidth: 1,
      borderColor: colors.borderHairline,
      borderRadius: 14,
      padding: 14,
      fontSize: 15,
      color: colors.inkPrimary,
      textAlignVertical: 'top',
      lineHeight: 22,
    },
    toolsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 8,
    },
    toolChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: colors.brandSoft,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 999,
    },
    toolChipRecording: {
      backgroundColor: colors.danger,
    },
    toolChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.brand,
    },
    modeSafetyHint: {
      flex: 1,
      textAlign: 'right',
      fontSize: 11,
      fontWeight: '600',
      color: colors.inkMuted,
    },
    examplesBox: {
      gap: 7,
    },
    examplePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.bgCanvas,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: colors.borderHairline,
    },
    exampleTag: {
      fontSize: 11,
      fontWeight: '700',
      color: colors.brand,
      backgroundColor: colors.brandSoft,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
    },
    exampleText: {
      flex: 1,
      fontSize: 12,
      color: colors.inkSecondary,
    },
    errorBanner: {
      backgroundColor: colors.dangerSoft,
      padding: 12,
      borderRadius: 12,
    },
    errorText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.danger,
    },
    successBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.successSoft,
      padding: 12,
      borderRadius: 12,
    },
    successText: {
      flex: 1,
      fontSize: 13,
      fontWeight: '700',
      color: colors.success,
    },
    loadingCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: colors.brandSoft,
      padding: 14,
      borderRadius: 12,
    },
    loadingText: {
      flex: 1,
      fontSize: 13,
      fontWeight: '600',
      color: colors.brand,
    },
    footer: {
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 20,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: colors.borderHairline,
    },
    secondaryBtn: {
      flex: 1,
      paddingVertical: 13,
      borderRadius: 12,
      backgroundColor: colors.bgSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkSecondary,
    },
    primaryBtn: {
      flex: 2,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 13,
      borderRadius: 12,
      backgroundColor: colors.brand,
    },
    primaryBtnText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.inkInverse,
    },
  });
