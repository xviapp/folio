import type { OmniRepository } from '@/db/repository';
import { formatLocalDate } from '@/engine/date';
import {
  callDeepSeekChat,
  enrichTextWithDeepSeekWeb,
  runDeepSeekToolLoop,
  type ChatContentBlock,
} from './deepseek-client';
import {
  buildAnalystSystemPrompt,
  buildArchitectSystemPrompt,
  buildDatabaseCatalogPrompt,
  buildReminderCheckSystemPrompt,
  buildTimelineOrganizeSystemPrompt,
} from './prompts';
import {
  AnalystAnswerSchema,
  ArchitectPlanSchema,
  getAnalystJsonSchema,
  getArchitectJsonSchema,
  getReminderCheckJsonSchema,
  getTimelineOrganizeJsonSchema,
  parseAndValidateAiJson,
  ReminderCheckResultSchema,
  TimelineOrganizeResultSchema,
  type AnalystAnswer,
  type ArchitectPlan,
  type ReminderCheckResult,
  type TimelineOrganizeResult,
} from './schemas';
import { getAiPreferences } from './settings-store';

export type AssistantScene = 'stats' | 'topics' | 'settings';

/**
 * 1. AI 建筑师（Architect Agent，用于专题页定制胶囊、分类管理与分类结构设置）
 */
export async function runArchitectAgent(
  repo: OmniRepository,
  userPrompt: string,
  onProgress?: (msg: string) => void,
  context?: {
    targetLibrarySlug?: string;
    signal?: AbortSignal;
    /** 可注入自定义聊天调用函数（供单测确定性验证） */
    chatRunner?: typeof callDeepSeekChat;
  }
): Promise<ArchitectPlan> {
  const prefs = await getAiPreferences();
  onProgress?.('正在构思分类结构与视图方案...');

  const allLibs = repo.listLibraries();
  const focusLib = context?.targetLibrarySlug
    ? allLibs.find((l) => l.slug === context.targetLibrarySlug)
    : undefined;

  const fullDetailLibs = allLibs.filter(
    (l) => l.isEnabled || (focusLib !== undefined && l.slug === focusLib.slug)
  );
  const fullDetailSlugSet = new Set(fullDetailLibs.map((l) => l.slug));

  const existingLibs = fullDetailLibs.map((l) => ({
    slug: l.slug,
    name: l.name,
    description: l.description,
    aiPrompt: l.aiPrompt || undefined,
    icon: l.icon,
    color: l.color,
    parentLibrarySlug: l.parentLibrarySlug ?? undefined,
    showOnHome: l.showOnHome,
    isEnabled: l.isEnabled,
    autoSyncTimeline: l.autoSyncTimeline,
    autoOrganize: l.autoOrganize,
    fields: l.fields,
    viewList: l.viewList.map((v) => ({ name: v.name, viewType: v.viewType })),
    views: l.views,
  }));

  const disabledLibSummaries = allLibs
    .filter((l) => !fullDetailSlugSet.has(l.slug))
    .map((l) => ({
      slug: l.slug,
      name: l.name,
      isEnabled: false as const,
    }));

  const existingRelations = repo
    .listLibraryRelations()
    .filter(
      (r) => fullDetailSlugSet.has(r.sourceLibrarySlug) && fullDetailSlugSet.has(r.targetLibrarySlug)
    )
    .map((r) => ({
      sourceLibrarySlug: r.sourceLibrarySlug,
      targetLibrarySlug: r.targetLibrarySlug,
      fieldKey: r.fieldKey,
      relationKind: r.relationKind,
      allowMultiple: r.allowMultiple,
    }));

  const schemaSpec = JSON.stringify(getArchitectJsonSchema());
  const systemPrompt = buildArchitectSystemPrompt(schemaSpec);

  const focusBlock = focusLib
    ? `\n\n[当前聚焦专题]：用户正在调整「${focusLib.icon} ${focusLib.name}」(slug: "${focusLib.slug}")，当前启用视图：${focusLib.viewList.map((v) => `${v.name}(${v.viewType})`).join(' / ')}。若用户未明确指定其他专题（例如说“新增字段/加公式/改视图/关掉日历/加画廊/建附属分类”），请默认围绕 "${focusLib.slug}" 进行增量演进并完整保留其原有字段。`
    : '';

  const disabledBlock =
    disabledLibSummaries.length > 0
      ? `\n\n已停用分类精简清单（仅防 slug 冲突，除非用户明确指定否则勿修改）：\n${JSON.stringify(disabledLibSummaries)}`
      : '';

  const relBlock =
    existingRelations.length > 0
      ? `\n\n当前表间关系（library_relations）：\n${JSON.stringify(existingRelations)}`
      : '';

  const existingReminders = repo.listReminderRules().map((r) => ({
    id: r.id,
    librarySlug: r.librarySlug,
    title: r.title,
    scheduleType: r.scheduleType,
    weekdays: r.weekdays,
    timeHHmm: r.timeHHmm,
    mode: r.mode,
    isEnabled: r.isEnabled,
  }));

  const reminderBlock =
    existingReminders.length > 0
      ? `\n\n当前已配置提醒规则（除非用户要求新增或调整提醒，否则 reminderRules 请返回空数组 []，勿重复生成已有规则）：\n${JSON.stringify(existingReminders)}`
      : '';

  const userMessage = `当前已启用分类结构与视图 JSON：\n${JSON.stringify(existingLibs)}${disabledBlock}${relBlock}${reminderBlock}${focusBlock}\n\n用户的分类/视图定制需求：\n${userPrompt}`;

  const chatRunner = context?.chatRunner ?? callDeepSeekChat;
  const { message } = await chatRunner({
    thinking: true,
    reasoningEffort: prefs.architectEffort,
    jsonMode: true,
    signal: context?.signal,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
  });

  return parseAndValidateAiJson(message.content ?? '{}', ArchitectPlanSchema);
}

/**
 * 2. 日常时间线单次自动归类 Agent（单次调用完成自然语言整理 + 多专题拆解）
 */
export async function runTimelineOrganizeAgent(
  repo: OmniRepository,
  params: {
    text: string;
    currentNarrative?: string;
    imageBase64DataUrl?: string;
    occurredDateHint?: string;
    excludeCatalogEntryIds?: readonly string[];
    useWebSearch?: boolean;
    signal?: AbortSignal;
  },
  onProgress?: (msg: string) => void
): Promise<TimelineOrganizeResult> {
  const prefs = await getAiPreferences();
  const todayStr = formatLocalDate();

  let webContext = '';
  const shouldEnrich =
    Boolean(prefs.enableWebEnrich) &&
    (Boolean(params.useWebSearch) || /https?:\/\/[^\s]+/i.test(params.text));

  if (shouldEnrich && params.text.trim()) {
    onProgress?.('正在联网补充相关信息...');
    const enriched = await enrichTextWithDeepSeekWeb(
      params.text,
      Boolean(params.useWebSearch),
      params.signal
    );
    if (enriched) {
      webContext = `\n\n[联网/网页链接补充事实]：\n${enriched}`;
    }
  }

  onProgress?.('正在自动整理并归类...');

  const excludedIdSet =
    params.excludeCatalogEntryIds && params.excludeCatalogEntryIds.length > 0
      ? new Set(params.excludeCatalogEntryIds)
      : null;
  const rawCatalogItems = repo.getLibraryCatalogItems(true, { enabledOnly: true });
  const catalogItems = excludedIdSet
    ? rawCatalogItems.map((item) =>
        item.recentEntries
          ? {
              ...item,
              recentEntries: item.recentEntries.filter((entry) => !excludedIdSet.has(entry.id)),
            }
          : item
      )
    : rawCatalogItems;

  const catalog = buildDatabaseCatalogPrompt(catalogItems);
  const schemaSpec = JSON.stringify(getTimelineOrganizeJsonSchema());
  const systemPrompt = buildTimelineOrganizeSystemPrompt(schemaSpec);

  const dateHintLine = params.occurredDateHint?.trim()
    ? `\n动态默认日期: ${params.occurredDateHint.trim()}`
    : '';
  const currentNarrativeTrimmed = params.currentNarrative?.trim() ?? '';
  const currentNarrativeLine =
    currentNarrativeTrimmed && currentNarrativeTrimmed !== params.text.trim()
      ? `\n当前正文（若与原始记录存在金额/日期/内容等事实差异，说明用户已手动订正，请以当前正文事实为准；若原始记录包含尚未归类的细节可一并补充）: ${currentNarrativeTrimmed}`
      : '';

  const promptBody = `今天日期（本地时区）: ${todayStr}${dateHintLine}\n\n${catalog}\n\n用户原始记录: ${params.text.trim() || '（用户仅上传了照片，请结合图片内容整理自然语言描述并提取可归类记录）'}${currentNarrativeLine}${webContext}`;

  const userContent: string | ChatContentBlock[] = params.imageBase64DataUrl
    ? [
        { type: 'text', text: promptBody },
        {
          type: 'image_url',
          image_url: { url: params.imageBase64DataUrl, detail: 'auto' },
        },
      ]
    : promptBody;

  const { message } = await callDeepSeekChat({
    thinking: false,
    jsonMode: true,
    signal: params.signal,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
  });

  return parseAndValidateAiJson(message.content ?? '{}', TimelineOrganizeResultSchema);
}

/**
 * 3. AI 数据分析师（Analyst Agent）
 */
export async function runAnalystAgent(
  repo: OmniRepository,
  question: string,
  onProgress?: (msg: string) => void,
  context?: {
    targetLibrarySlug?: string;
    signal?: AbortSignal;
    /** 可注入自定义工具推理循环（供单测确定性验证） */
    toolLoopRunner?: typeof runDeepSeekToolLoop;
  }
): Promise<AnalystAnswer> {
  const todayStr = formatLocalDate();
  const catalog = buildDatabaseCatalogPrompt(
    repo.getLibraryCatalogItems(false, { enabledOnly: true })
  );
  const answerSchemaSpec = JSON.stringify(getAnalystJsonSchema());

  onProgress?.('正在核对你的本地记录...');

  const systemPrompt = buildAnalystSystemPrompt(answerSchemaSpec);

  let focusContext = '';
  if (context?.targetLibrarySlug) {
    const lib = repo.getLibraryBySlug(context.targetLibrarySlug);
    if (lib && lib.isEnabled) {
      const childLibs = repo.listChildLibraries(context.targetLibrarySlug, { enabledOnly: true });
      const childDesc =
        childLibs.length > 0
          ? `（关联附属子专题视图：${childLibs.map((c) => `\`v_${c.slug}\``).join('、')}）`
          : '';
      focusContext = `\n\n[当前聚焦专题]：用户正停留在「${lib.icon} ${lib.name}」(逻辑视图 \`v_${lib.slug}\`)${childDesc}。若用户未指定其他专题，请默认分析该专题及其关联数据，并优先产出适合固定到该专题统计页的图表。`;
    }
  }

  const toolLoopRunner = context?.toolLoopRunner ?? runDeepSeekToolLoop;
  const { finalContent } = await toolLoopRunner({
    reasoningEffort: 'high',
    signal: context?.signal,
    onProgress,
    initialMessages: [
      { role: 'system', content: `${systemPrompt}\n\n${catalog}` },
      { role: 'user', content: `今天日期（本地时区）：${todayStr}${focusContext}\n\n${question}` },
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: 'execute_readonly_sql',
          description: '在本地 SQLite 只读连接上执行单条 SELECT / WITH 查询并返回 JSON 行数组',
          parameters: {
            type: 'object',
            properties: {
              sql: {
                type: 'string',
                description:
                  '只读 SQLite SELECT 语句，可查询 v_<slug>、v_timeline、timeline_entry_links 与 entry_relations',
              },
            },
            required: ['sql'],
          },
        },
      },
    ],
    executeTool: (name, args) => {
      if (name !== 'execute_readonly_sql') {
        return JSON.stringify({ error: `未知工具: ${name}` });
      }
      try {
        const rows = repo.executeReadOnlyQuery(String(args.sql ?? ''));
        return JSON.stringify({ rowCount: rows.length, rows: rows.slice(0, 50) });
      } catch (err) {
        return JSON.stringify({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  });

  return parseAndValidateAiJson(finalContent, AnalystAnswerSchema);
}

/**
 * 4. 定期提醒与激励智能检查 Agent（按需结合本地数据判定 remind / achieved / skip）
 */
export async function runReminderCheckAgent(
  repo: OmniRepository,
  params: {
    title: string;
    checkPrompt: string;
    targetLibrarySlug?: string | null;
    nowDateStr?: string;
    nowTimeHHmm?: string;
    weekdayLabel?: string;
    signal?: AbortSignal;
    toolLoopRunner?: typeof runDeepSeekToolLoop;
  }
): Promise<ReminderCheckResult> {
  const todayStr = params.nowDateStr ?? formatLocalDate();
  const catalog = buildDatabaseCatalogPrompt(
    repo.getLibraryCatalogItems(false, { enabledOnly: true })
  );
  const schemaSpec = JSON.stringify(getReminderCheckJsonSchema());
  const systemPrompt = buildReminderCheckSystemPrompt(schemaSpec);

  const recentPosts = repo
    .listTimelinePosts({ limit: 25 })
    .map((p) => `[${p.occurredDate}] ${p.narrative || p.rawInput}`)
    .join('\n');

  let targetLibEntriesText = '';
  if (params.targetLibrarySlug) {
    const lib = repo.getLibraryBySlug(params.targetLibrarySlug);
    if (lib && lib.isEnabled) {
      const recentEntries = repo
        .listHydratedEntries(lib.slug)
        .slice(0, 15)
        .map((e) => `- (${formatLocalDate(e.createdAt)}) ${e.titleSummary}: ${JSON.stringify(e.rawData)}`)
        .join('\n');
      targetLibEntriesText = `\n\n关联专题「${lib.icon} ${lib.name}」(slug: \`${lib.slug}\`) 最近记录：\n${recentEntries || '（暂无记录）'}`;
    }
  }

  const timeMeta = [
    `今天日期：${todayStr}`,
    params.weekdayLabel ? `星期：${params.weekdayLabel}` : '',
    params.nowTimeHHmm ? `当前时间：${params.nowTimeHHmm}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const userPrompt = `${timeMeta}
规则标题：${params.title}
检查与提醒条件：${params.checkPrompt}

最近日常时间线记录（供快速核对，如需更精确统计请调用 execute_readonly_sql）：
${recentPosts || '（暂无日常动态）'}${targetLibEntriesText}`;

  const toolLoopRunner = params.toolLoopRunner ?? runDeepSeekToolLoop;
  const { finalContent } = await toolLoopRunner({
    reasoningEffort: 'low',
    maxIterations: 3,
    signal: params.signal,
    initialMessages: [
      { role: 'system', content: `${systemPrompt}\n\n${catalog}` },
      { role: 'user', content: userPrompt },
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: 'execute_readonly_sql',
          description: '在本地 SQLite 只读连接上执行单条 SELECT / WITH 查询并返回 JSON 行数组',
          parameters: {
            type: 'object',
            properties: {
              sql: {
                type: 'string',
                description:
                  '只读 SQLite SELECT 语句，可查询 v_<slug>、v_timeline、timeline_entry_links 与 entry_relations',
              },
            },
            required: ['sql'],
          },
        },
      },
    ],
    executeTool: (name, args) => {
      if (name !== 'execute_readonly_sql') {
        return JSON.stringify({ error: `未知工具: ${name}` });
      }
      try {
        const rows = repo.executeReadOnlyQuery(String(args.sql ?? ''));
        return JSON.stringify({ rowCount: rows.length, rows: rows.slice(0, 30) });
      } catch (err) {
        return JSON.stringify({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  });

  return parseAndValidateAiJson(finalContent, ReminderCheckResultSchema);
}
