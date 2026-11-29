import type { AssistantScene } from '@/ai/agents';
import type { FeatherIconName } from '@/constants/schema-meta';
import type { LibraryRecord } from '@/db/models';

export type AssistantRole = 'analyst' | 'architect';

export interface QuickExample {
  tag: string;
  text: string;
}

const STATS_OVERVIEW_EXAMPLES: QuickExample[] = [
  { tag: '消费占比', text: '按消费分类统计消费记录的支出占比，并生成饼图' },
  { tag: '物品投入', text: '算一下物品与购物里每件物品加上后续配件的总花费，并画柱状图' },
  { tag: '阅读统计', text: '统计阅读书架中每本书的累计阅读时长和阅读记录条数' },
  { tag: '日记情绪', text: '统计最近日记的情绪分布与每周记录次数，并画柱状图' },
];

const SETTINGS_ARCHITECT_EXAMPLES: QuickExample[] = [
  { tag: '新建分类', text: '帮我新建「宠物档案」和附属「疫苗医疗记录」，自动统计总花费' },
  { tag: '定期提醒', text: '每天 21:30 检查我今天有没有学编程或阅读，没学的话温和提醒我' },
  { tag: '新增字段', text: '给「消费记录」新增「是否报销」开关字段，未报销时高亮提醒' },
  { tag: '调整视图', text: '给「物品与购物」开启画廊视图，方便按照片浏览所有物品' },
];

/**
 * 弹窗仅保留两种专职角色：专题/分类结构定制师（architect）与数据分析师（analyst）
 */
export function resolveRoleForScene(scene: AssistantScene): AssistantRole {
  return scene === 'stats' ? 'analyst' : 'architect';
}

export function getSceneHeaderConfig(
  scene: AssistantScene,
  targetLib?: LibraryRecord
): { icon: FeatherIconName; title: string; roleBadge: string } {
  if (resolveRoleForScene(scene) === 'architect') {
    return {
      icon: 'sliders',
      title: targetLib ? `定制分类 · ${targetLib.name}` : 'AI 分类定制',
      roleBadge: '分类结构定制师',
    };
  }
  return {
    icon: 'bar-chart-2',
    title: targetLib ? `问数据 · ${targetLib.name}` : '问数据 · 统计总览',
    roleBadge: '数据分析师',
  };
}

export function getSceneInputPlaceholder(params: {
  scene: AssistantScene;
  targetLib?: LibraryRecord;
}): string {
  const { scene, targetLib } = params;
  if (resolveRoleForScene(scene) === 'architect') {
    if (targetLib) {
      return `说明想给「${targetLib.name}」调整的字段、自动计算、提醒高亮或视图样式...`;
    }
    return '描述你想新建或定制的专题分类、记录字段、关联方式或配套统计图表...';
  }
  if (targetLib) {
    return `向「${targetLib.name}」提问统计，或描述想画的图表（柱状图/折线图/占比/数字卡）...`;
  }
  return '问任何消费统计、物品投入、阅读进度或日记回顾，也可以直接说出想画的图表...';
}

export function getPrimarySendLabel(role: AssistantRole): string {
  return role === 'architect' ? '生成方案' : '开始分析';
}

export function getRoleSafetyHint(role: AssistantRole): string {
  return role === 'architect'
    ? '先预览分类与字段变更差异，确认后再应用'
    : '仅只读查询本地记录，不会改动数据';
}

export function buildContextualExamples(params: {
  scene: AssistantScene;
  targetLib?: LibraryRecord;
}): QuickExample[] {
  const { scene, targetLib } = params;

  if (resolveRoleForScene(scene) === 'architect') {
    if (targetLib) {
      return [
        {
          tag: '新增字段',
          text: `给「${targetLib.name}」新增实用字段、自动汇总或提醒高亮规则`,
        },
        {
          tag: '定期提醒',
          text: `给「${targetLib.name}」设置每天晚上 21:00 的定期打卡或 AI 检查提醒`,
        },
        {
          tag: '配套图表',
          text: `为「${targetLib.name}」设计一张实用统计图表并加入统计视图`,
        },
      ];
    }
    return SETTINGS_ARCHITECT_EXAMPLES;
  }

  if (targetLib) {
    const numField = targetLib.fields.find((f) => f.type === 'currency' || f.type === 'number');
    const selectField = targetLib.fields.find((f) => f.type === 'select');
    const dateField = targetLib.fields.find((f) => f.type === 'date');
    const items: QuickExample[] = [];

    if (selectField && numField) {
      items.push({
        tag: '分类占比',
        text: `按「${selectField.label}」汇总「${targetLib.name}」的${numField.label}，并画柱状图`,
      });
    } else if (selectField) {
      items.push({
        tag: '分布统计',
        text: `统计「${targetLib.name}」各「${selectField.label}」的记录数量占比并画饼图`,
      });
    }
    if (dateField && numField) {
      items.push({
        tag: '时间趋势',
        text: `按「${dateField.label}」统计「${targetLib.name}」的${numField.label}变化趋势`,
      });
    }
    items.push({
      tag: '核心指标',
      text: `帮我汇总「${targetLib.name}」的关键统计指标并生成一张总览数字卡`,
    });
    return items.slice(0, 3);
  }

  return STATS_OVERVIEW_EXAMPLES;
}
