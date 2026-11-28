import type { AssistantIntent, AssistantMode, AssistantScene, CaptureEntryContext } from '@/ai/agents';
import type { FeatherIconName } from '@/constants/schema-meta';
import type { LibraryRecord } from '@/db/models';

export const INTENT_LABELS: Record<AssistantIntent, string> = {
  capture: '记一笔',
  architect: '定制分类',
  analyst: '问数据',
};

export interface ModeOption {
  mode: AssistantMode;
  label: string;
  icon: FeatherIconName;
}

export interface QuickExample {
  tag: string;
  mode?: AssistantMode;
  text: string;
}

const HOME_QUICK_EXAMPLES: QuickExample[] = [
  { tag: '记一笔', mode: 'capture', text: '昨晚读《三体》40 分钟到第 185 页，顺便买了杯拿铁 28 元' },
  { tag: '写日记', mode: 'capture', text: '傍晚散步吹着微风很放松，把这周的思路理顺了不少' },
  { tag: '问数据', mode: 'analyst', text: '最近一个月消费记录里各分类分别花了多少钱？' },
];

const STATS_OVERVIEW_EXAMPLES: QuickExample[] = [
  { tag: '消费占比', mode: 'analyst', text: '按消费分类统计消费记录的支出占比，并生成饼图' },
  { tag: '物品投入', mode: 'analyst', text: '算一下物品与购物里每件物品加上后续配件的总花费，并画柱状图' },
  { tag: '阅读统计', mode: 'analyst', text: '统计阅读书架中每本书的累计阅读时长和阅读记录条数' },
];

const SETTINGS_ARCHITECT_EXAMPLES: QuickExample[] = [
  { tag: '新建专题', mode: 'architect', text: '帮我新建「宠物档案」和附属「疫苗医疗记录」，自动统计总花费' },
  { tag: '新增字段', mode: 'architect', text: '给「消费记录」新增「是否报销」开关字段，未报销时高亮提醒' },
  { tag: '调整视图', mode: 'architect', text: '给「物品与购物」开启画廊视图，方便按照片浏览所有物品' },
];

export function getDefaultModeForScene(
  scene: AssistantScene,
  entryContext?: CaptureEntryContext
): AssistantMode {
  if (scene === 'settings') return 'architect';
  if (scene === 'stats') return 'analyst';
  if (scene === 'entry' && entryContext?.activeTab && entryContext.activeTab !== 'detail') {
    return 'capture';
  }
  return 'auto';
}

export function getModeOptionsForScene(
  scene: AssistantScene,
  entryContext?: CaptureEntryContext
): ModeOption[] {
  if (scene === 'settings') {
    return [{ mode: 'architect', label: '定制分类', icon: 'sliders' }];
  }
  if (scene === 'stats') {
    return [
      { mode: 'analyst', label: '问数据', icon: 'bar-chart-2' },
      { mode: 'capture', label: '记一笔', icon: 'edit-3' },
    ];
  }
  if (scene === 'library') {
    return [
      { mode: 'auto', label: '自动', icon: 'zap' },
      { mode: 'capture', label: '记一条', icon: 'edit-3' },
      { mode: 'analyst', label: '问专题', icon: 'bar-chart-2' },
    ];
  }
  if (scene === 'entry') {
    if (entryContext?.activeTab && entryContext.activeTab !== 'detail') {
      return [
        { mode: 'capture', label: '记关联', icon: 'plus-circle' },
        { mode: 'analyst', label: '问此记录', icon: 'bar-chart-2' },
      ];
    }
    return [
      { mode: 'auto', label: '自动', icon: 'zap' },
      { mode: 'capture', label: '记关联', icon: 'plus-circle' },
      { mode: 'analyst', label: '问此记录', icon: 'bar-chart-2' },
    ];
  }
  return [
    { mode: 'auto', label: '自动', icon: 'zap' },
    { mode: 'capture', label: '记一笔', icon: 'edit-3' },
    { mode: 'analyst', label: '问数据', icon: 'bar-chart-2' },
  ];
}

export function getSceneHeaderConfig(
  scene: AssistantScene,
  targetLib?: LibraryRecord,
  entryContext?: CaptureEntryContext
): { icon: FeatherIconName; title: string; roleBadge: string } {
  if (scene === 'settings') {
    return {
      icon: 'sliders',
      title: targetLib ? `定制分类 · ${targetLib.name}` : 'AI 结构定制助手',
      roleBadge: '定制分类',
    };
  }
  if (scene === 'stats') {
    return {
      icon: 'bar-chart-2',
      title: targetLib ? `问数据 · ${targetLib.name}` : '问数据 · 统计总览',
      roleBadge: '数据分析师',
    };
  }
  if (scene === 'entry' && entryContext) {
    return {
      icon: 'link-2',
      title: `${entryContext.libraryIcon} ${entryContext.title}`,
      roleBadge: '随行助理',
    };
  }
  if (scene === 'library' && targetLib) {
    return {
      icon: 'layers',
      title: `${targetLib.icon} ${targetLib.name}`,
      roleBadge: '专题助理',
    };
  }
  return {
    icon: 'message-circle',
    title: '随手说',
    roleBadge: '智能助手',
  };
}

export function getSceneInputPlaceholder(params: {
  scene: AssistantScene;
  mode: AssistantMode;
  targetLib?: LibraryRecord;
  entryContext?: CaptureEntryContext;
  childLibs: LibraryRecord[];
  reverseRelLibs: LibraryRecord[];
}): string {
  const { scene, mode, targetLib, entryContext, childLibs, reverseRelLibs } = params;

  if (mode === 'analyst') {
    if (scene === 'entry' && entryContext) {
      return `针对「${entryContext.title}」提问明细、累计数据或趋势分析...`;
    }
    if (targetLib) {
      return `向「${targetLib.name}」提问统计，或描述想画的图表（柱状图/折线图/占比/数字卡）...`;
    }
    return '问任何消费统计、日常趋势对比，或直接说出你想看的图表...';
  }
  if (mode === 'architect' || scene === 'settings') {
    if (targetLib) {
      return `说明想给「${targetLib.name}」调整的字段、自动计算、提醒高亮或视图样式...`;
    }
    return '描述你想新建或定制的专题分类、记录字段、关联方式或配套统计图表...';
  }
  if (scene === 'entry' && entryContext) {
    if (entryContext.activeChildName) {
      return `为「${entryContext.title}」快速记一条${entryContext.activeChildName}，支持文字、语音或拍照...`;
    }
    if (childLibs.length > 0) {
      return `围绕「${entryContext.title}」记录${childLibs[0].name}，或直接提问汇总数据...`;
    }
    if (reverseRelLibs.length > 0) {
      return `围绕「${entryContext.title}」记录关联${reverseRelLibs[0].name}，或提问明细统计...`;
    }
    return `围绕「${entryContext.title}」补充关联记录，或针对这条记录提问...`;
  }
  if (scene === 'library' && targetLib) {
    return mode === 'capture'
      ? `说一句话或拍张照，自动整理并存入「${targetLib.name}」...`
      : `在「${targetLib.name}」里记一条，或直接统计分析本专题数据...`;
  }
  return '记一笔消费、写段日记、查开销趋势或拍张小票，直接说就行...';
}

export function getPrimarySendLabel(mode: AssistantMode): string {
  if (mode === 'analyst') return '开始分析';
  if (mode === 'architect') return '生成方案';
  if (mode === 'capture') return '整理草稿';
  return '发送';
}

export function buildContextualExamples(params: {
  scene: AssistantScene;
  mode: AssistantMode;
  targetLib?: LibraryRecord;
  entryContext?: CaptureEntryContext;
  childLibs: LibraryRecord[];
  reverseRelLibs: LibraryRecord[];
}): QuickExample[] {
  const { scene, mode, targetLib, entryContext, childLibs, reverseRelLibs } = params;

  if (scene === 'settings') {
    if (targetLib) {
      return [
        {
          tag: '新增字段',
          mode: 'architect',
          text: `给「${targetLib.name}」新增实用字段、自动汇总或提醒高亮规则`,
        },
        {
          tag: '调整视图',
          mode: 'architect',
          text: `优化「${targetLib.name}」的展示视图与卡片摘要信息`,
        },
      ];
    }
    return SETTINGS_ARCHITECT_EXAMPLES;
  }

  if (scene === 'stats') {
    if (targetLib) {
      const numField = targetLib.fields.find(
        (f) => f.type === 'currency' || f.type === 'number'
      );
      const selectField = targetLib.fields.find((f) => f.type === 'select');
      const dateField = targetLib.fields.find((f) => f.type === 'date');
      const items: QuickExample[] = [];

      if (selectField && numField) {
        items.push({
          tag: '分类占比',
          mode: 'analyst',
          text: `按「${selectField.label}」汇总「${targetLib.name}」的${numField.label}，并画柱状图`,
        });
      } else if (selectField) {
        items.push({
          tag: '分布统计',
          mode: 'analyst',
          text: `统计「${targetLib.name}」各「${selectField.label}」的记录数量占比并画饼图`,
        });
      }
      if (dateField && numField) {
        items.push({
          tag: '时间趋势',
          mode: 'analyst',
          text: `按「${dateField.label}」统计「${targetLib.name}」的${numField.label}变化趋势`,
        });
      }
      items.push({
        tag: '核心指标',
        mode: 'analyst',
        text: `帮我汇总「${targetLib.name}」的关键统计指标并生成一张总览数字卡`,
      });
      return items.slice(0, 3);
    }
    return STATS_OVERVIEW_EXAMPLES;
  }

  if (scene === 'entry' && entryContext) {
    const primaryRelatedLib =
      (entryContext.activeChildSlug
        ? childLibs.find((c) => c.slug === entryContext.activeChildSlug)
        : undefined) ??
      childLibs[0] ??
      reverseRelLibs[0];

    const items: QuickExample[] = [];
    if (mode !== 'analyst') {
      if (primaryRelatedLib) {
        items.push({
          tag: `记${primaryRelatedLib.name}`,
          mode: 'capture',
          text: `为「${entryContext.title}」记一条新的${primaryRelatedLib.name}`,
        });
      } else {
        items.push({
          tag: '记关联',
          mode: 'capture',
          text: `围绕「${entryContext.title}」补充一条新的关联记录`,
        });
      }
    }
    items.push({
      tag: '问此记录',
      mode: 'analyst',
      text: `汇总分析「${entryContext.title}」的全部关联明细与核心数据`,
    });
    return items;
  }

  if (scene === 'library' && targetLib) {
    const items: QuickExample[] = [];
    if (mode === 'auto' || mode === 'capture') {
      items.push({
        tag: '记一条',
        mode: 'capture',
        text: `在「${targetLib.name}」中快速记录一条今天的新条目`,
      });
    }
    if (mode === 'auto' || mode === 'analyst') {
      items.push({
        tag: '问专题',
        mode: 'analyst',
        text: `帮我统计分析「${targetLib.name}」的数据分布并画一张图表`,
      });
    }
    return items;
  }

  return HOME_QUICK_EXAMPLES;
}
