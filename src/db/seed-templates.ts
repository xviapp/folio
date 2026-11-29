import { formatLocalDateOffset } from '@/engine/date';
import type { DashboardWidget, LibraryBlueprint } from '@/schema/view-dsl';
import type {
  BuiltInExtensionTemplate,
  TimelineLinkRole,
  TimelinePostSource,
  TimelinePostStatus,
} from './models';

const offsetDateStr = (daysOffset: number): string => formatLocalDateOffset(daysOffset);

function offsetDateTimeMs(daysOffset: number, hour: number, minute: number): number {
  const now = new Date();
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + daysOffset,
    hour,
    minute,
    0,
    0
  ).getTime();
}

function makePosterSvgDataUri(title: string, subtitle: string, bgStart: string, bgEnd: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="480" viewBox="0 0 360 480">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bgStart}"/>
        <stop offset="100%" stop-color="${bgEnd}"/>
      </linearGradient>
    </defs>
    <rect width="360" height="480" rx="24" fill="url(#g)"/>
    <circle cx="290" cy="90" r="85" fill="rgba(255,255,255,0.08)"/>
    <circle cx="60" cy="390" r="110" fill="rgba(255,255,255,0.06)"/>
    <text x="32" y="340" fill="#ffffff" font-size="30" font-weight="700" font-family="sans-serif">${title}</text>
    <text x="32" y="382" fill="rgba(255,255,255,0.78)" font-size="17" font-family="sans-serif">${subtitle}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export interface SeedTimelinePost {
  occurredDate: string;
  occurredAt: number;
  rawInput: string;
  narrative: string;
  images?: string[];
  status?: TimelinePostStatus;
  source?: TimelinePostSource;
  links: Array<{
    entryTempRef: string;
    linkRole: TimelineLinkRole;
  }>;
}

export interface SeedBundle {
  libraries: LibraryBlueprint[];
  entriesBySlug: Record<
    string,
    Array<{
      tempRef?: string;
      data: Record<string, unknown>;
    }>
  >;
  timelinePosts: SeedTimelinePost[];
  widgets: DashboardWidget[];
}

export function buildDefaultSeedBundle(): SeedBundle {
  const libraries: LibraryBlueprint[] = [
    {
      slug: 'diary',
      name: '日记',
      description: '记录每天发生的事、心情、天气与生活随笔',
      aiPrompt:
        '仅当内容包含个人情绪抒发、生活随笔、感悟复盘或明确日记叙事时归入本分类；干脆的单一记账、购物、读书页码等纯事实流水不要额外凑数生成日记。尽量忠实保留用户的原始感受措辞。',
      icon: '✍️',
      color: 'emerald',
      showOnHome: true,
      isEnabled: true,
      autoSyncTimeline: true,
      autoOrganize: true,
      fields: [
        {
          key: 'content',
          label: '日记正文',
          type: 'text',
          multiline: true,
          required: true,
          placeholder: '写下今天发生的事或此刻的心情...',
          aiHint: '尽量保留用户原有的个人表达与情绪细节，不要生硬缩写成干瘪摘要',
        },
        { key: 'diary_date', label: '日期', type: 'date', required: true },
        {
          key: 'mood',
          label: '心情',
          type: 'select',
          required: false,
          options: [
            { value: '开心', color: '#059669' },
            { value: '平静', color: '#0d9488' },
            { value: '充实', color: '#2563eb' },
            { value: '疲惫', color: '#d97706' },
            { value: '低落', color: '#64748b' },
            { value: '灵感', color: '#7c3aed' },
          ],
        },
        {
          key: 'weather',
          label: '天气',
          type: 'select',
          required: false,
          options: [
            { value: '晴', color: '#f59e0b' },
            { value: '多云', color: '#64748b' },
            { value: '阴', color: '#475569' },
            { value: '雨', color: '#2563eb' },
            { value: '雪', color: '#0ea5e9' },
          ],
        },
        {
          key: 'tags',
          label: '标签',
          type: 'multi_select',
          required: false,
          aiHint: '最多选 2 个最贴切的标签，不匹配可留空',
          options: [
            { value: '生活碎片', color: '#059669' },
            { value: '阅读感悟', color: '#0d9488' },
            { value: '周末出行', color: '#d97706' },
            { value: '复盘思考', color: '#2563eb' },
          ],
        },
        { key: 'photo', label: '配图', type: 'image', required: false },
      ],
      views: {
        card: {
          titleFieldKey: 'content',
          subtitleFieldKey: 'diary_date',
          coverImageFieldKey: 'photo',
          rightBadgeFieldKey: 'mood',
          footerMetricKeys: ['weather', 'tags'],
          sortFieldKey: 'diary_date',
          sortDir: 'desc',
          highlightRules: [],
        },
        calendar: {
          dateFieldKey: 'diary_date',
          titleFieldKey: 'content',
          tagFieldKey: 'mood',
        },
      },
    },
    {
      slug: 'my_assets',
      name: '物品与购物',
      description: '追踪长期持有物品与心愿单、购入价、配件维护与真实日均持有成本',
      aiPrompt:
        '购买或种草耐用实物商品（数码、家电、服饰鞋包、家具、户外装备等）时归入本分类；日常餐饮外卖、日用消耗品或服务充值归入消费记录而非本分类。若实际已付款购买且启用了消费记录，可同时在消费记录记一笔购入支出。',
      icon: '🛍️',
      color: 'teal',
      showOnHome: true,
      isEnabled: true,
      autoSyncTimeline: true,
      autoOrganize: true,
      fields: [
        { key: 'item_name', label: '物品名称', type: 'text', required: true },
        {
          key: 'category',
          label: '品类',
          type: 'select',
          required: true,
          options: [
            { value: '数码电子', color: '#0d9488' },
            { value: '服饰鞋包', color: '#2563eb' },
            { value: '居家生活', color: '#059669' },
            { value: '运动户外', color: '#d97706' },
            { value: '其他好物', color: '#64748b' },
          ],
        },
        { key: 'buy_price', label: '购入价格', type: 'currency', required: true, unit: '元' },
        { key: 'resale_value', label: '预估残值', type: 'currency', required: false, unit: '元' },
        { key: 'buy_date', label: '购入日期', type: 'date', required: true },
        {
          key: 'status',
          label: '使用状态',
          type: 'select',
          required: true,
          aiHint: '已购入默认选「常用中」，仅表达种草或打算买时选「想买」',
          options: [
            { value: '想买', color: '#2563eb' },
            { value: '常用中', color: '#059669' },
            { value: '偶尔使用', color: '#d97706' },
            { value: '闲置待出', color: '#e11d48' },
            { value: '已出闲置', color: '#64748b' },
          ],
        },
        { key: 'photo', label: '物品照片', type: 'image', required: false },
        {
          key: 'extra_spend',
          label: '后续配件/维护投入',
          type: 'rollup',
          required: false,
          unit: '元',
          rollupConfig: {
            relationFieldKey: 'reverse:daily_bills.related_asset',
            targetFieldKey: 'amount',
            fn: 'SUM',
          },
        },
        {
          key: 'holding_days',
          label: '持有天数',
          type: 'formula',
          required: false,
          unit: '天',
          formulaExpr: 'MAX(1, DAYS_SINCE(buy_date))',
        },
        {
          key: 'daily_cost',
          label: '真实日均成本',
          type: 'formula',
          required: false,
          unit: '元/天',
          formulaExpr: 'ROUND((buy_price + extra_spend - resale_value) / MAX(1, DAYS_SINCE(buy_date)), 2)',
        },
      ],
      views: {
        card: {
          titleFieldKey: 'item_name',
          subtitleFieldKey: 'category',
          coverImageFieldKey: 'photo',
          rightBadgeFieldKey: 'status',
          footerMetricKeys: ['buy_price', 'extra_spend', 'daily_cost'],
          sortFieldKey: 'buy_date',
          sortDir: 'desc',
          highlightRules: [
            {
              fieldKey: 'status',
              operator: 'eq',
              value: '闲置待出',
              tone: 'warning',
              badgeText: '建议回血',
            },
          ],
        },
        calendar: {
          dateFieldKey: 'buy_date',
          titleFieldKey: 'item_name',
          metricFieldKey: 'buy_price',
          tagFieldKey: 'category',
        },
      },
    },
    {
      slug: 'daily_bills',
      name: '消费记录',
      description: '记录日常开销流水、消费分类与支付账户',
      aiPrompt:
        '凡涉及真实金钱支出、账单、充值或小票消费均归入本分类（小票图片提取商户/摘要与实付金额）。购买新物品或书籍时可与对应分类同时记一笔支出，但首次购入切勿填写关联物品字段，避免重复计费。',
      icon: '🧾',
      color: 'amber',
      showOnHome: true,
      isEnabled: true,
      autoSyncTimeline: true,
      autoOrganize: true,
      fields: [
        { key: 'title', label: '消费事项', type: 'text', required: true },
        { key: 'amount', label: '金额', type: 'currency', required: true, unit: '元' },
        {
          key: 'category',
          label: '消费分类',
          type: 'select',
          required: true,
          options: [
            { value: '餐饮美食', color: '#ea580c' },
            { value: '数码配件', color: '#0d9488' },
            { value: '居家日用', color: '#2563eb' },
            { value: '医疗健康', color: '#e11d48' },
            { value: '文化订阅', color: '#059669' },
          ],
        },
        {
          key: 'pay_account',
          label: '支付方式',
          type: 'select',
          required: false,
          options: [
            { value: '招商信用卡', color: '#dc2626' },
            { value: '微信零钱', color: '#16a34a' },
            { value: '支付宝', color: '#2563eb' },
          ],
        },
        { key: 'spent_at', label: '消费日期', type: 'date', required: true },
        {
          key: 'related_asset',
          label: '关联物品（配件/维护）',
          type: 'relation',
          required: false,
          aiHint:
            '首次购买新物品主体时必须留空（避免与物品购入价重复计费）；仅在为已有物品购买后续配件、维修或耗材时填入对应已有物品 ID',
          relationConfig: {
            targetLibrarySlug: 'my_assets',
            allowMultiple: false,
          },
        },
        { key: 'note', label: '备注', type: 'text', required: false },
      ],
      views: {
        card: {
          titleFieldKey: 'title',
          subtitleFieldKey: 'pay_account',
          rightBadgeFieldKey: 'category',
          footerMetricKeys: ['amount', 'spent_at'],
          sortFieldKey: 'spent_at',
          sortDir: 'desc',
          highlightRules: [
            {
              fieldKey: 'amount',
              operator: 'gte',
              value: 1000,
              tone: 'info',
              badgeText: '大额支出',
            },
          ],
        },
        calendar: {
          dateFieldKey: 'spent_at',
          titleFieldKey: 'title',
          metricFieldKey: 'amount',
          tagFieldKey: 'category',
        },
      },
    },
    {
      slug: 'books',
      name: '阅读书架',
      description: '在读与已读书单，关联附属「阅读记录」自动汇总当前页码、阅读进度与累计时长',
      aiPrompt:
        '买书、想读某本书，或首次记录某本尚未入库书籍的阅读进度时，先在本分类新建该书籍档案；若目录候选里已存在该书，直接引用已有书籍 ID 即可，切勿重复建书。',
      icon: '📚',
      color: 'teal',
      showOnHome: true,
      isEnabled: true,
      autoSyncTimeline: true,
      autoOrganize: true,
      fields: [
        { key: 'book_title', label: '书名', type: 'text', required: true },
        { key: 'author', label: '作者', type: 'text', required: false },
        {
          key: 'status',
          label: '阅读状态',
          type: 'select',
          required: true,
          options: [
            { value: '在读', color: '#0d9488' },
            { value: '已读完', color: '#059669' },
            { value: '想读', color: '#d97706' },
          ],
        },
        { key: 'total_pages', label: '总页数', type: 'number', required: false, unit: '页' },
        { key: 'rating', label: '个人评分', type: 'rating', required: false },
        { key: 'cover_image', label: '书籍封面', type: 'image', required: false },
        {
          key: 'summary_note',
          label: '全书总评',
          type: 'text',
          required: false,
          multiline: true,
          placeholder: '写下对整本书的印象与评价...',
        },
        {
          key: 'current_page',
          label: '当前读至',
          type: 'rollup',
          required: false,
          unit: '页',
          rollupConfig: {
            relationFieldKey: 'reverse:reading_logs.book',
            targetFieldKey: 'end_page',
            fn: 'MAX',
          },
        },
        {
          key: 'total_minutes',
          label: '累计时长',
          type: 'rollup',
          required: false,
          unit: '分钟',
          rollupConfig: {
            relationFieldKey: 'reverse:reading_logs.book',
            targetFieldKey: 'duration_min',
            fn: 'SUM',
          },
        },
        {
          key: 'log_count',
          label: '阅读记录',
          type: 'rollup',
          required: false,
          unit: '条',
          rollupConfig: {
            relationFieldKey: 'reverse:reading_logs.book',
            targetFieldKey: 'end_page',
            fn: 'COUNT',
          },
        },
        {
          key: 'progress_pct',
          label: '阅读进度',
          type: 'formula',
          required: false,
          unit: '%',
          formulaExpr: 'IF(total_pages > 0, MIN(100, ROUND(current_page / total_pages * 100, 1)), 0)',
        },
      ],
      views: {
        card: {
          titleFieldKey: 'book_title',
          subtitleFieldKey: 'author',
          coverImageFieldKey: 'cover_image',
          rightBadgeFieldKey: 'status',
          footerMetricKeys: ['progress_pct', 'total_minutes', 'log_count'],
          sortFieldKey: 'progress_pct',
          sortDir: 'desc',
          highlightRules: [
            {
              fieldKey: 'status',
              operator: 'eq',
              value: '在读',
              tone: 'info',
              badgeText: '正在共读',
            },
          ],
        },
        gallery: {
          titleFieldKey: 'book_title',
          subtitleFieldKey: 'author',
          coverImageFieldKey: 'cover_image',
          badgeFieldKey: 'status',
          ratingFieldKey: 'rating',
        },
      },
    },
    {
      slug: 'reading_logs',
      name: '阅读记录',
      description: '依附于「阅读书架」的进度打卡、金句书摘与章节随感流水',
      aiPrompt:
        '当记录具体读到多少页、阅读时长、金句书摘或章节读后感时归入本分类，并通过所属书籍字段关联目标书目（尚未入库的新书可在同批先建书籍档案再用 "@prev:0" 关联）。',
      icon: '📝',
      color: 'teal',
      parentLibrarySlug: 'books',
      showOnHome: false,
      isEnabled: true,
      autoSyncTimeline: true,
      autoOrganize: true,
      fields: [
        {
          key: 'book',
          label: '所属书籍',
          type: 'relation',
          required: false,
          aiHint: '优先匹配已有阅读书架中的书籍 ID；若同批刚新建该书则填 "@prev:<下标>"',
          relationConfig: {
            targetLibrarySlug: 'books',
            allowMultiple: false,
          },
        },
        {
          key: 'note',
          label: '书摘与随感',
          type: 'text',
          required: false,
          multiline: true,
          placeholder: '摘抄触动你的原句、章节要点或当下想法...',
          aiHint: '若有原文摘抄或个人读后感请完整保留原句',
        },
        { key: 'read_date', label: '阅读日期', type: 'date', required: true },
        { key: 'end_page', label: '读至页码', type: 'number', required: false, unit: '页' },
        { key: 'duration_min', label: '阅读时长', type: 'number', required: false, unit: '分钟' },
        {
          key: 'log_type',
          label: '记录类型',
          type: 'select',
          required: false,
          options: [
            { value: '进度打卡', color: '#0d9488' },
            { value: '金句书摘', color: '#d97706' },
            { value: '读后复盘', color: '#059669' },
          ],
        },
        { key: 'page_photo', label: '书页实拍', type: 'image', required: false },
      ],
      views: {
        card: {
          titleFieldKey: 'note',
          subtitleFieldKey: 'read_date',
          coverImageFieldKey: 'page_photo',
          rightBadgeFieldKey: 'log_type',
          footerMetricKeys: ['end_page', 'duration_min'],
          sortFieldKey: 'read_date',
          sortDir: 'desc',
          highlightRules: [],
        },
        calendar: {
          dateFieldKey: 'read_date',
          titleFieldKey: 'note',
          metricFieldKey: 'duration_min',
          tagFieldKey: 'log_type',
        },
      },
    },
  ];

  const entriesBySlug: SeedBundle['entriesBySlug'] = {
    diary: [
      {
        tempRef: 'diary_2d',
        data: {
          content:
            '周末去了趟山姆补货，买了牛排、蓝莓和鲜奶。晚上自己煎了块牛排配手冲咖啡，没有工作消息打扰，整个人彻底放松下来。',
          diary_date: offsetDateStr(-2),
          mood: '开心',
          weather: '多云',
          tags: ['周末出行', '生活碎片'],
        },
      },
      {
        tempRef: 'diary_today',
        data: {
          content:
            '傍晚散步吹到一点微风，回家后泡了杯热茶，把《长安的荔枝》往后推了不少。把零散的消费、读书和感受都顺手记在日常里，回看的时候特别踏实。',
          diary_date: offsetDateStr(0),
          mood: '充实',
          weather: '晴',
          tags: ['生活碎片', '阅读感悟'],
        },
      },
    ],
    my_assets: [
      {
        tempRef: 'asset_camera',
        data: {
          item_name: 'Sony A7C2 微单机身',
          category: '数码电子',
          buy_price: 13499,
          resale_value: 10800,
          buy_date: offsetDateStr(-240),
          status: '常用中',
        },
      },
      {
        tempRef: 'asset_mac',
        data: {
          item_name: 'MacBook Pro 14 M4',
          category: '数码电子',
          buy_price: 14999,
          resale_value: 11200,
          buy_date: offsetDateStr(-185),
          status: '常用中',
        },
      },
      {
        tempRef: 'asset_chair',
        data: {
          item_name: 'Aeron 人体工学椅',
          category: '居家生活',
          buy_price: 6800,
          resale_value: 4200,
          buy_date: offsetDateStr(-420),
          status: '常用中',
        },
      },
      {
        tempRef: 'asset_handheld',
        data: {
          item_name: '复古开源掌机 OLED',
          category: '数码电子',
          buy_price: 1699,
          resale_value: 1150,
          buy_date: offsetDateStr(-95),
          status: '闲置待出',
        },
      },
    ],
    daily_bills: [
      {
        tempRef: 'bill_lens',
        data: {
          title: '腾龙 28-75mm G2 挂机镜头',
          amount: 4580,
          category: '数码配件',
          pay_account: '招商信用卡',
          spent_at: offsetDateStr(-12),
          related_asset: ['@ref:asset_camera'],
          note: '旅行主力变焦头，计入相机系统总投入',
        },
      },
      {
        tempRef: 'bill_sdcard',
        data: {
          title: 'UHS-II 高速存储卡 + 备用电池',
          amount: 640,
          category: '数码配件',
          pay_account: '微信零钱',
          spent_at: offsetDateStr(-6),
          related_asset: ['@ref:asset_camera'],
          note: '4K 视频拍摄扩容配件',
        },
      },
      {
        tempRef: 'bill_dock',
        data: {
          title: '雷电 4 扩展坞与氮化镓充电器',
          amount: 799,
          category: '数码配件',
          pay_account: '招商信用卡',
          spent_at: offsetDateStr(-4),
          related_asset: ['@ref:asset_mac'],
          note: '桌面一线连改造',
        },
      },
      {
        tempRef: 'bill_sams',
        data: {
          title: '周末山姆超市生鲜采购',
          amount: 368.5,
          category: '餐饮美食',
          pay_account: '微信零钱',
          spent_at: offsetDateStr(-2),
          related_asset: [],
          note: '牛排、蓝莓、鲜奶补货',
        },
      },
      {
        tempRef: 'bill_coffee',
        data: {
          title: '精品手冲咖啡豆两袋',
          amount: 128,
          category: '餐饮美食',
          pay_account: '支付宝',
          spent_at: offsetDateStr(-1),
          related_asset: [],
          note: '埃塞水洗耶加雪菲',
        },
      },
      {
        tempRef: 'bill_cloud',
        data: {
          title: '年度云盘与阅读会员续费',
          amount: 198,
          category: '文化订阅',
          pay_account: '支付宝',
          spent_at: offsetDateStr(0),
          related_asset: [],
          note: '个人知识工具固定开支',
        },
      },
    ],
    books: [
      {
        tempRef: 'book_lizhi',
        data: {
          book_title: '长安的荔枝',
          author: '马伯庸',
          status: '在读',
          total_pages: 216,
          rating: 5,
          cover_image: makePosterSvgDataUri('长安的荔枝', '马伯庸 · 一骑红尘古今职场', '#0f766e', '#134e4a'),
          summary_note: '从五千里荔枝转运看盛唐基层小吏的求生与坚守，算账细节极扎实。',
        },
      },
      {
        tempRef: 'book_shinan',
        data: {
          book_title: '食南之徒',
          author: '马伯庸',
          status: '已读完',
          total_pages: 288,
          rating: 5,
          cover_image: makePosterSvgDataUri('食南之徒', '马伯庸 · 历史饮食奇旅', '#115e59', '#042f2e'),
          summary_note: '从一罐枸酱串起南越与汉廷的风物人情，极适合睡前慢读。',
        },
      },
    ],
    reading_logs: [
      {
        tempRef: 'rlog_shinan',
        data: {
          book: ['@ref:book_shinan'],
          read_date: offsetDateStr(-9),
          end_page: 288,
          duration_min: 65,
          log_type: '读后复盘',
          note: '全书读毕！唐蒙看似只是嘴馋寻味，实则从一条珠江水系的饮食流转推演出夜郎直下番禺的奇兵路线。',
        },
      },
      {
        tempRef: 'rlog_lizhi_3d',
        data: {
          book: ['@ref:book_lizhi'],
          read_date: offsetDateStr(-3),
          end_page: 108,
          duration_min: 45,
          log_type: '进度打卡',
          note: '李善德带队测算水陆并联路线与双层瓮冰耗这段节奏太紧凑了，简直是一份古代冷链项目管理复盘。',
        },
      },
      {
        tempRef: 'rlog_lizhi_today',
        data: {
          book: ['@ref:book_lizhi'],
          read_date: offsetDateStr(0),
          end_page: 148,
          duration_min: 35,
          log_type: '金句书摘',
          note: '“就算失败，我也想知道，自己倒在距离终点多远的地方。”\n读到岭南果农阿僮砍树那章，格外唏嘘。',
        },
      },
    ],
  };

  const timelinePosts: SeedTimelinePost[] = [
    {
      occurredDate: offsetDateStr(0),
      occurredAt: offsetDateTimeMs(0, 21, 15),
      rawInput:
        '傍晚散步吹到一点微风，回家后泡了杯热茶，把《长安的荔枝》往后推了不少。把零散的消费、读书和感受都顺手记在日常里，回看的时候特别踏实。',
      narrative:
        '傍晚散步吹到一点微风，回家后泡了杯热茶，把《长安的荔枝》往后推了不少。把零散的消费、读书和感受都顺手记在日常里，回看的时候特别踏实。',
      status: 'organized',
      source: 'timeline',
      links: [{ entryTempRef: 'diary_today', linkRole: 'created' }],
    },
    {
      occurredDate: offsetDateStr(0),
      occurredAt: offsetDateTimeMs(0, 15, 20),
      rawInput:
        '下午读了35分钟长安的荔枝到148页，阿僮砍树那段太唏嘘了；顺手续费了年度云盘和阅读会员198元',
      narrative:
        '阅读《长安的荔枝》35 分钟至第 148 页，摘下“就算失败，我也想知道，自己倒在距离终点多远的地方”；顺手续费了年度云盘与阅读会员（¥198）。',
      status: 'organized',
      source: 'timeline',
      links: [
        { entryTempRef: 'rlog_lizhi_today', linkRole: 'created' },
        { entryTempRef: 'book_lizhi', linkRole: 'referenced' },
        { entryTempRef: 'bill_cloud', linkRole: 'created' },
      ],
    },
    {
      occurredDate: offsetDateStr(-1),
      occurredAt: offsetDateTimeMs(-1, 10, 40),
      rawInput: '买了两袋手冲咖啡豆128，埃塞水洗耶加雪菲',
      narrative: '消费 ¥128 · 精品手冲咖啡豆两袋（餐饮美食）：埃塞水洗耶加雪菲。',
      status: 'organized',
      source: 'timeline',
      links: [{ entryTempRef: 'bill_coffee', linkRole: 'created' }],
    },
    {
      occurredDate: offsetDateStr(-2),
      occurredAt: offsetDateTimeMs(-2, 19, 30),
      rawInput:
        '周末去了趟山姆补货花了368.5，买了牛排蓝莓和鲜奶。晚上自己煎了块牛排配手冲咖啡，整个人彻底放松下来。',
      narrative:
        '周末去了趟山姆补货，买了牛排、蓝莓和鲜奶（¥368.5）。晚上自己煎了块牛排配手冲咖啡，没有工作消息打扰，整个人彻底放松下来。',
      status: 'organized',
      source: 'timeline',
      links: [
        { entryTempRef: 'diary_2d', linkRole: 'created' },
        { entryTempRef: 'bill_sams', linkRole: 'created' },
      ],
    },
    {
      occurredDate: offsetDateStr(-3),
      occurredAt: offsetDateTimeMs(-3, 22, 10),
      rawInput: '睡前读了45分钟长安的荔枝到108页，李善德算冰耗这段节奏太紧凑了',
      narrative:
        '阅读《长安的荔枝》45 分钟，读至第 108 页：李善德带队测算水陆并联路线与双层瓮冰耗这段节奏太紧凑了，简直是一份古代冷链项目管理复盘。',
      status: 'organized',
      source: 'timeline',
      links: [
        { entryTempRef: 'rlog_lizhi_3d', linkRole: 'created' },
        { entryTempRef: 'book_lizhi', linkRole: 'referenced' },
      ],
    },
    {
      occurredDate: offsetDateStr(-4),
      occurredAt: offsetDateTimeMs(-4, 16, 25),
      rawInput: '给 MacBook Pro 买了雷电4扩展坞和氮化镓充电器 799，完成桌面一线连',
      narrative:
        '给「MacBook Pro 14 M4」添置了雷电 4 扩展坞与氮化镓充电器（¥799），完成桌面一线连改造。',
      status: 'organized',
      source: 'timeline',
      links: [
        { entryTempRef: 'bill_dock', linkRole: 'created' },
        { entryTempRef: 'asset_mac', linkRole: 'referenced' },
      ],
    },
    {
      occurredDate: offsetDateStr(-12),
      occurredAt: offsetDateTimeMs(-12, 14, 0),
      rawInput: '给 A7C2 配了腾龙 28-75mm G2 挂机镜头 4580',
      narrative:
        '给「Sony A7C2 微单机身」购入腾龙 28-75mm G2 挂机镜头（¥4580），作为旅行主力变焦头。',
      status: 'organized',
      source: 'timeline',
      links: [
        { entryTempRef: 'bill_lens', linkRole: 'created' },
        { entryTempRef: 'asset_camera', linkRole: 'referenced' },
      ],
    },
  ];

  const widgets: DashboardWidget[] = [
    {
      id: 'w_total_bills',
      title: '消费累计支出',
      subtitle: '全部消费合计',
      chartType: 'kpi_number',
      readonlySql: 'SELECT ROUND(COALESCE(SUM(amount), 0), 2) AS total_spent FROM v_daily_bills',
      yKey: 'total_spent',
      unitPrefix: '¥',
      accentTone: 'amber',
    },
    {
      id: 'w_asset_net',
      title: '物品净投入',
      subtitle: '购入价减去预估残值',
      chartType: 'kpi_number',
      readonlySql: 'SELECT ROUND(COALESCE(SUM(buy_price - resale_value), 0), 0) AS net_cost FROM v_my_assets',
      yKey: 'net_cost',
      unitPrefix: '¥',
      accentTone: 'teal',
    },
    {
      id: 'w_bills_by_cat',
      title: '消费分类占比',
      subtitle: '按分类查看支出构成',
      chartType: 'pie',
      readonlySql:
        'SELECT category AS label, ROUND(SUM(amount), 2) AS total FROM v_daily_bills GROUP BY category ORDER BY total DESC',
      xKey: 'label',
      yKey: 'total',
      unitPrefix: '¥',
      accentTone: 'amber',
    },
    {
      id: 'w_asset_compare',
      title: '物品投入排行',
      subtitle: '含本体购入价与相关配件维护支出',
      chartType: 'bar',
      readonlySql: `SELECT
          a.item_name AS asset,
          ROUND(a.buy_price + COALESCE(SUM(b.amount), 0), 0) AS full_cost
        FROM v_my_assets a
        LEFT JOIN entry_relations r ON r.target_entry_id = a._id AND r.field_key = 'related_asset'
        LEFT JOIN v_daily_bills b ON b._id = r.source_entry_id
        GROUP BY a._id, a.item_name, a.buy_price
        ORDER BY full_cost DESC`,
      xKey: 'asset',
      yKey: 'full_cost',
      unitPrefix: '¥',
      accentTone: 'teal',
    },
  ];

  return { libraries, entriesBySlug, timelinePosts, widgets };
}

/**
 * 静态按需扩展模板目录（不会预置进数据库，也不含假数据，用户按需一键启用时实时建表建视图）
 */
export const BUILT_IN_EXTENSION_TEMPLATES: readonly BuiltInExtensionTemplate[] = [
  {
    key: 'media_vault',
    name: '影视游',
    description: '记录看过的电影、剧集、纪录片与通关游戏，自带海报画廊与评分日历',
    icon: '🎬',
    color: 'blue',
    libraries: [
      {
        slug: 'media_vault',
        name: '影视游',
        description: '观影、追剧与游戏通关海报墙，支持一句话补全简介与个人短评',
        aiPrompt:
          '观影、追剧、看纪录片或通关游戏时归入本分类；可结合常识或联网资料补全导演/制作人与准确媒介类型，个人短评忠实保留用户原话。',
        icon: '🎬',
        color: 'blue',
        showOnHome: true,
        isEnabled: true,
        autoSyncTimeline: true,
        autoOrganize: true,
        fields: [
          { key: 'work_title', label: '作品名称', type: 'text', required: true },
          { key: 'creator', label: '导演 / 制作人', type: 'text', required: false },
          {
            key: 'media_type',
            label: '媒介类型',
            type: 'select',
            required: true,
            options: [
              { value: '电影', color: '#2563eb' },
              { value: '剧集', color: '#d97706' },
              { value: '游戏', color: '#059669' },
              { value: '纪录片', color: '#0d9488' },
            ],
          },
          { key: 'rating', label: '个人评分', type: 'rating', required: false },
          { key: 'finished_date', label: '完成日期', type: 'date', required: false },
          { key: 'cover_image', label: '海报封面', type: 'image', required: false },
          { key: 'review_note', label: '短评随笔', type: 'text', required: false, multiline: true },
        ],
        views: {
          card: {
            titleFieldKey: 'work_title',
            subtitleFieldKey: 'creator',
            coverImageFieldKey: 'cover_image',
            rightBadgeFieldKey: 'media_type',
            footerMetricKeys: ['rating', 'finished_date'],
            sortFieldKey: 'finished_date',
            sortDir: 'desc',
            highlightRules: [],
          },
          gallery: {
            titleFieldKey: 'work_title',
            subtitleFieldKey: 'creator',
            coverImageFieldKey: 'cover_image',
            badgeFieldKey: 'media_type',
            ratingFieldKey: 'rating',
          },
          calendar: {
            dateFieldKey: 'finished_date',
            titleFieldKey: 'work_title',
            metricFieldKey: 'rating',
            tagFieldKey: 'media_type',
          },
        },
      },
    ],
  },
  {
    key: 'health_bundle',
    name: '家庭药箱与用药记录',
    description: '管理常备药品库存与 30 天临期预警，联动用药打卡自动累计服用次数',
    icon: '💊',
    color: 'rose',
    libraries: [
      {
        slug: 'med_cabinet',
        name: '家庭药箱',
        description: '药品库存与保质期预警，自动统计关联用药打卡次数',
        aiPrompt:
          '新购入或盘点家中常备药品、保健品库存与有效期时归入本分类（药盒照片提取药名、规格用量与有效期）；日常吃药打卡请归入健康与用药打卡而非重复建药。',
        icon: '💊',
        color: 'rose',
        showOnHome: true,
        isEnabled: true,
        autoSyncTimeline: true,
        autoOrganize: true,
        fields: [
          { key: 'med_name', label: '药品名称', type: 'text', required: true },
          {
            key: 'purpose',
            label: '主治分类',
            type: 'select',
            required: true,
            options: [
              { value: '退烧止痛', color: '#e11d48' },
              { value: '抗敏鼻炎', color: '#2563eb' },
              { value: '眼部护理', color: '#0d9488' },
              { value: '日常营养', color: '#059669' },
            ],
          },
          { key: 'stock_count', label: '剩余数量', type: 'number', required: true, unit: '粒/支' },
          { key: 'expiry_date', label: '有效期至', type: 'date', required: true },
          { key: 'dosage_tip', label: '用法用量备注', type: 'text', required: false },
          {
            key: 'days_to_expiry',
            label: '距过期天数',
            type: 'formula',
            required: false,
            unit: '天',
            formulaExpr: 'DAYS_UNTIL(expiry_date)',
          },
          {
            key: 'taken_count',
            label: '累计服用次数',
            type: 'rollup',
            required: false,
            unit: '次',
            rollupConfig: {
              relationFieldKey: 'reverse:health_logs.medicines',
              targetFieldKey: 'dose_units',
              fn: 'COUNT',
            },
          },
        ],
        views: {
          card: {
            titleFieldKey: 'med_name',
            subtitleFieldKey: 'dosage_tip',
            rightBadgeFieldKey: 'purpose',
            footerMetricKeys: ['stock_count', 'days_to_expiry', 'taken_count'],
            sortFieldKey: 'expiry_date',
            sortDir: 'asc',
            highlightRules: [
              {
                fieldKey: 'expiry_date',
                operator: 'days_until_lt',
                value: 30,
                tone: 'danger',
                badgeText: '30天内临期',
              },
              {
                fieldKey: 'stock_count',
                operator: 'lte',
                value: 4,
                tone: 'warning',
                badgeText: '库存偏低',
              },
            ],
          },
          calendar: {
            dateFieldKey: 'expiry_date',
            titleFieldKey: 'med_name',
            metricFieldKey: 'stock_count',
            tagFieldKey: 'purpose',
          },
        },
      },
      {
        slug: 'health_logs',
        name: '健康与用药打卡',
        description: '记录身体不适症状、睡眠精力与关联服药流水',
        aiPrompt:
          '记录身体不适症状、睡眠精力状态或日常服药打卡时归入本分类；若服用了家庭药箱中已有的药品，请在服用药品字段关联对应药品 ID。',
        icon: '🩺',
        color: 'emerald',
        showOnHome: true,
        isEnabled: true,
        autoSyncTimeline: true,
        autoOrganize: true,
        fields: [
          { key: 'log_title', label: '记录摘要', type: 'text', required: true },
          { key: 'log_date', label: '日期', type: 'date', required: true },
          {
            key: 'medicines',
            label: '服用药品',
            type: 'relation',
            required: false,
            relationConfig: {
              targetLibrarySlug: 'med_cabinet',
              allowMultiple: true,
            },
          },
          { key: 'dose_units', label: '单次剂量', type: 'number', required: false, unit: '粒/滴' },
          { key: 'feeling_score', label: '体感状态分', type: 'rating', required: false },
        ],
        views: {
          card: {
            titleFieldKey: 'log_title',
            subtitleFieldKey: 'log_date',
            footerMetricKeys: ['dose_units', 'feeling_score'],
            sortFieldKey: 'log_date',
            sortDir: 'desc',
            highlightRules: [],
          },
          calendar: {
            dateFieldKey: 'log_date',
            titleFieldKey: 'log_title',
            metricFieldKey: 'feeling_score',
          },
        },
      },
    ],
  },
];
