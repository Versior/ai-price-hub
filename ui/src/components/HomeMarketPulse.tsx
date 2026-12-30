import * as React from 'react';
import {
  ArrowDownRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Flame,
  Loader2,
  Maximize2,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Badge, Button } from '@/components/ui/primitives';
import {
  invokeCategoryTrend,
  invokeMarketCatalog,
  invokeMarketChanges,
  invokeProductHistory,
  openExternalURL,
} from '@/lib/bridge';
import { cn, effectivePrice, effectiveStock, fmtPrice } from '@/lib/utils';
import type {
  CategoryTrendPoint,
  MarketCategory,
  MarketChangeEvent,
  OfferItem,
} from '@/types';

interface HomeMarketPulseProps {
  activeQuery: string;
  tier: number;
  channelLabel?: string;
  subQuery: string;
  items: OfferItem[];
  loading: boolean;
  onInspect: (item: OfferItem) => void;
  onOpenFullTrends: () => void;
}

/** 仅当搜索词真正对应某个大盘分类时才匹配，绝不胡乱兜底到无关品类 */
function matchCategoryStrictly(
  query: string,
  tier: number,
  categories: MarketCategory[]
): MarketCategory | null {
  if (categories.length === 0) return null;
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const findBy = (pred: (c: MarketCategory) => boolean) => categories.find(pred) || null;

  if (q.includes('claude')) {
    return (
      (q.includes('max') && findBy((c) => c.code.includes('claude_max'))) ||
      findBy((c) => c.code.includes('claude_pro')) ||
      findBy((c) => c.platform_key === 'claude')
    );
  }
  if (q.includes('gemini')) {
    return (
      (q.includes('ultra') && findBy((c) => c.code.includes('gemini_ultra'))) ||
      findBy((c) => c.code.includes('gemini_pro')) ||
      findBy((c) => c.platform_key === 'gemini')
    );
  }
  if (q.includes('cursor')) {
    return findBy((c) => c.code.includes('cursor') || c.name.toLowerCase().includes('cursor'));
  }
  if (q.includes('grok')) {
    return findBy((c) => c.code.includes('grok') || c.name.toLowerCase().includes('grok'));
  }
  if (q.includes('pro') && !q.includes('team') && !q.includes('business')) {
    if (q.includes('20x') || tier === 20) {
      const hit = findBy((c) => c.code.includes('pro_20x'));
      if (hit) return hit;
    }
    if (q.includes('10x') || tier === 10) {
      const hit = findBy((c) => c.code.includes('pro_10x'));
      if (hit) return hit;
    }
    if (q.includes('5x') || tier === 5) {
      const hit = findBy((c) => c.code.includes('pro_5x'));
      if (hit) return hit;
    }
  }
  if (q.includes('plus')) {
    return (
      findBy((c) => c.code === 'openai_chatgpt_plus') ||
      findBy((c) => c.code.includes('plus') && !c.code.includes('trial'))
    );
  }
  if (q.includes('team') || q.includes('business') || q.includes('codex')) {
    return findBy((c) => c.code.includes('business') || c.code.includes('team'));
  }

  // 通用严格匹配：去掉纯倍率词后，所有剩余词项都必须命中品类名称或代码
  const tokens = q
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^\d+x$/i.test(t));
  if (tokens.length === 0) return null;
  return findBy((c) => {
    const hay = `${c.name} ${c.code}`.toLowerCase();
    return tokens.every((tok) => hay.includes(tok));
  });
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

interface PriceBucket {
  lo: number;
  hi: number;
  count: number;
}

function buildPriceHistogram(sortedPrices: number[], bucketCount = 12): PriceBucket[] {
  if (sortedPrices.length === 0) return [];
  // 用 P95 截断极端离群高价，避免柱状图全部挤在最左边
  const minP = sortedPrices[0];
  const p95 = percentile(sortedPrices, 0.95);
  const maxP = Math.max(minP + 1, p95 > minP ? p95 : sortedPrices[sortedPrices.length - 1]);
  const step = (maxP - minP) / bucketCount;
  const buckets: PriceBucket[] = Array.from({ length: bucketCount }, (_, i) => ({
    lo: minP + i * step,
    hi: minP + (i + 1) * step,
    count: 0,
  }));
  for (const price of sortedPrices) {
    const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((price - minP) / step)));
    buckets[idx].count += 1;
  }
  return buckets;
}

function matchesSearchFilter(
  ev: MarketChangeEvent,
  activeQuery: string,
  subQuery: string,
  tier: number,
  matchedCategoryCode?: string
): boolean {
  const hay = `${ev.product_name} ${ev.category_name} ${ev.shop_name}`.toLowerCase();
  // 倍率过滤：若选中了具体倍率（如 5x / 10x），必须显式命中该倍率
  if (tier > 0) {
    const tierRe = new RegExp(`(^|[^0-9])${tier}\\s*[xX倍]`, 'i');
    if (!tierRe.test(ev.product_name)) return false;
  }
  // 结果内二次过滤词必须全部命中
  const subTokens = subQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  for (const tok of subTokens) {
    if (!hay.includes(tok)) return false;
  }
  const qTokens = activeQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (qTokens.length === 0) return true;
  // 若品类完全匹配且只有一个通用大类词（如 "team"），放行该品类下所有条目
  if (matchedCategoryCode && ev.category_code === matchedCategoryCode && qTokens.length === 1) {
    return true;
  }
  // 多词或具体商品名：每个词项都必须命中商品名或品类名
  return qTokens.every((tok) => {
    if (/^\d+x$/i.test(tok)) {
      const n = tok.slice(0, -1);
      return new RegExp(`(^|[^0-9])${n}\\s*[xX倍]`, 'i').test(hay);
    }
    if (tok === 'team') {
      return hay.includes('team') || hay.includes('business');
    }
    return hay.includes(tok);
  });
}

export const HomeMarketPulse = React.memo(function HomeMarketPulse({
  activeQuery,
  tier,
  channelLabel,
  subQuery,
  items,
  loading,
  onInspect,
  onOpenFullTrends,
}: HomeMarketPulseProps) {
  const [collapsed, setCollapsed] = React.useState(false);
  const [chartMode, setChartMode] = React.useState<'dist' | 'trend'>('dist');
  const [rightTab, setRightTab] = React.useState<'drops' | 'picks'>('drops');
  const [categories, setCategories] = React.useState<MarketCategory[]>([]);
  const [trendPoints, setTrendPoints] = React.useState<CategoryTrendPoint[]>([]);
  const [drops, setDrops] = React.useState<MarketChangeEvent[]>([]);
  const [loadingTrend, setLoadingTrend] = React.useState(false);
  const [openingId, setOpeningId] = React.useState<string | null>(null);

  // 拉取大盘分类目录和最新降价流（Rust 端 5 分钟缓存，极快）
  React.useEffect(() => {
    let active = true;
    invokeMarketCatalog(false)
      .then((res) => {
        if (active && res.ok) setCategories(res.categories);
      })
      .catch(() => {});
    invokeMarketChanges('price_drop')
      .then((res) => {
        if (active && res.ok) setDrops(res.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // 当前搜索商品的真实实盘统计（100% 同步下方商品表）
  const liveStats = React.useMemo(() => {
    const valid = items.filter((r) => r.listed !== false && effectivePrice(r) > 0);
    const prices = valid.map((r) => effectivePrice(r)).sort((a, b) => a - b);
    const shops = new Set(valid.map((r) => r.shop || r.shop_host || r.url));
    const warrantyPrices = valid
      .filter((r) => Boolean(r.warranty) || /质保|包补|包换|翻车包/.test(r.title))
      .map((r) => effectivePrice(r))
      .sort((a, b) => a - b);
    return {
      count: valid.length,
      shopCount: shops.size,
      min: prices[0] ?? 0,
      warrantyMin: warrantyPrices[0] ?? null,
      p25: percentile(prices, 0.25),
      median: percentile(prices, 0.5),
      max: prices[prices.length - 1] ?? 0,
      prices,
      buckets: buildPriceHistogram(prices, 12),
    };
  }, [items]);

  const matchedCategory = React.useMemo(
    () => matchCategoryStrictly(activeQuery, tier, categories),
    [activeQuery, tier, categories]
  );

  // 当未命中精确分类或带有渠道/细分倍率/二次过滤时默认展示当前搜索的价格分布图；纯大类词默认展示 30 天走势
  const hasNarrowFilter =
    tier > 0 ||
    Boolean(channelLabel) ||
    subQuery.trim().length > 0 ||
    /\b\d+x\b/i.test(activeQuery);
  React.useEffect(() => {
    if (!matchedCategory) {
      setChartMode('dist');
    } else if (!hasNarrowFilter) {
      setChartMode('trend');
    } else {
      setChartMode('dist');
    }
  }, [matchedCategory?.code, hasNarrowFilter]);

  React.useEffect(() => {
    if (!matchedCategory?.code) {
      setTrendPoints([]);
      return;
    }
    let active = true;
    setLoadingTrend(true);
    invokeCategoryTrend(matchedCategory.code, 30)
      .then((res) => {
        if (active && res.ok) setTrendPoints(res.points);
      })
      .finally(() => {
        if (active) setLoadingTrend(false);
      });
    return () => {
      active = false;
    };
  }, [matchedCategory?.code]);

  // 建立当前搜索商品 lowb_id -> OfferItem 映射，方便点击降价直达详情面板
  const offerByLowbId = React.useMemo(() => {
    const map = new Map<string, OfferItem>();
    for (const it of items) {
      if (it.lowb_id) map.set(it.lowb_id, it);
    }
    return map;
  }, [items]);

  // 严格筛选与当前搜索商品匹配的近期降价（绝不混入无关品类的全网降价！）
  const matchedDrops = React.useMemo(() => {
    if (!drops.length) return [];
    const seen = new Set<string>();
    const out: Array<{ ev: MarketChangeEvent; localOffer?: OfferItem }> = [];
    // 先放直接命中当前搜索列表 lowb_id 的商品，再放关键词严格命中的降价商品
    const prioritized = [...drops].sort((a, b) => {
      const ha = offerByLowbId.has(a.product_id) ? 1 : 0;
      const hb = offerByLowbId.has(b.product_id) ? 1 : 0;
      return hb - ha;
    });
    for (const ev of prioritized) {
      const localOffer = offerByLowbId.get(ev.product_id);
      if (
        !localOffer &&
        !matchesSearchFilter(ev, activeQuery, subQuery, tier, matchedCategory?.code)
      ) {
        continue;
      }
      const key = `${ev.product_name}|${ev.new_price}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ev, localOffer });
      if (out.length >= 3) break;
    }
    return out;
  }, [drops, offerByLowbId, activeQuery, subQuery, tier, matchedCategory?.code]);

  // 当前搜索结果的优选低价现货 Top 3（不同店铺去重，优先有货/质保/已核实）
  const topPicks = React.useMemo(() => {
    const valid = items.filter((r) => r.listed !== false && r.in_stock && effectivePrice(r) > 0);
    const sorted = [...valid].sort((a, b) => {
      const pa = effectivePrice(a);
      const pb = effectivePrice(b);
      return pa - pb;
    });
    const seenShop = new Set<string>();
    const out: OfferItem[] = [];
    for (const it of sorted) {
      const shopKey = (it.shop || it.shop_host || it.url).toLowerCase();
      if (seenShop.has(shopKey)) continue;
      seenShop.add(shopKey);
      out.push(it);
      if (out.length >= 3) break;
    }
    return out;
  }, [items]);

  // 自动选择右侧默认展示：有当前搜索相关降价则看降价，否则看当前搜索低价现货 Top 3
  React.useEffect(() => {
    setRightTab(matchedDrops.length > 0 ? 'drops' : 'picks');
  }, [matchedDrops.length, activeQuery, tier, subQuery]);

  const searchLabel = React.useMemo(() => {
    const parts = [activeQuery.trim() || '全部'];
    if (channelLabel) parts.push(channelLabel);
    if (tier > 0) parts.push(`${tier}x`);
    if (subQuery.trim()) parts.push(subQuery.trim());
    return parts.join(' · ');
  }, [activeQuery, channelLabel, tier, subQuery]);

  const openDrop = async (entry: { ev: MarketChangeEvent; localOffer?: OfferItem }) => {
    if (entry.localOffer) {
      onInspect(entry.localOffer);
      return;
    }
    setOpeningId(entry.ev.product_id);
    try {
      const res = await invokeProductHistory(entry.ev.product_id, 90);
      if (res.ok && res.product_url) openExternalURL(res.product_url);
    } finally {
      setOpeningId(null);
    }
  };

  if (loading && items.length === 0 && categories.length === 0) return null;

  // 收起态：单行超精简当前搜索行情条
  if (collapsed) {
    return (
      <div className="bento-card shrink-0 rounded-xl px-3.5 py-1.5 flex items-center justify-between gap-3 text-[12px]">
        <div className="flex items-center gap-2.5 min-w-0">
          <TrendingUp className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
          <span className="font-semibold truncate">「{searchLabel}」实时行情</span>
          {liveStats.count > 0 ? (
            <span className="text-[var(--muted)] tabular-nums truncate">
              在售 <strong>{liveStats.count}</strong> 件 · 最低{' '}
              <strong className="text-emerald-600 dark:text-emerald-400">
                ¥{fmtPrice(liveStats.min)}
              </strong>{' '}
              · P25 <strong>¥{fmtPrice(liveStats.p25)}</strong> · 中位{' '}
              <strong>¥{fmtPrice(liveStats.median)}</strong>
            </span>
          ) : (
            <span className="text-[var(--muted)]">暂无匹配现货</span>
          )}
          {typeof matchedCategory?.trend_delta_pct === 'number' && !hasNarrowFilter && (
            <Badge variant={matchedCategory.trend_delta_pct <= 0 ? 'emerald' : 'rose'}>
              7日 {matchedCategory.trend_delta_pct > 0 ? '+' : ''}
              {matchedCategory.trend_delta_pct.toFixed(1)}%
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button size="xs" variant="ghost" onClick={onOpenFullTrends}>
            全盘行情
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setCollapsed(false)}>
            展开图表
            <ChevronDown className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    );
  }

  // 30 天趋势折线图计算
  const W = 460;
  const H = 86;
  const padL = 40;
  const padR = 10;
  const padT = 8;
  const padB = 18;
  const validTrend = trendPoints.filter((p) => p.min_price > 0);
  const allVals = validTrend.flatMap((p) =>
    [p.min_price, p.p25_price ?? p.min_price, p.median_price ?? p.min_price].filter((v) => v > 0)
  );
  const minV = allVals.length ? Math.min(...allVals) * 0.9 : 0;
  const maxV = allVals.length ? Math.max(...allVals) * 1.06 : 100;
  const span = Math.max(0.5, maxV - minV);
  const toX = (i: number) =>
    validTrend.length <= 1 ? padL : padL + (i / (validTrend.length - 1)) * (W - padL - padR);
  const toY = (v: number) => padT + (1 - (v - minV) / span) * (H - padT - padB);
  const line = (fn: (p: CategoryTrendPoint) => number | null | undefined) => {
    const pts = validTrend
      .map((p, i) => {
        const v = fn(p);
        return typeof v === 'number' && v > 0 ? { x: toX(i), y: toY(v) } : null;
      })
      .filter((x): x is { x: number; y: number } => Boolean(x));
    return pts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ');
  };

  // 价格分布直方图计算
  const maxBucketCount = Math.max(1, ...liveStats.buckets.map((b) => b.count));

  return (
    <div className="grid shrink-0 grid-cols-12 gap-3">
      {/* 左侧 7 列：当前搜索商品的实盘价格带 & 对应趋势 */}
      <div className="bento-card col-span-7 rounded-2xl px-3.5 py-2.5 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {chartMode === 'dist' ? (
              <BarChart3 className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
            ) : (
              <TrendingUp className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
            )}
            <span className="text-[12.5px] font-bold truncate" title={`当前搜索：${searchLabel}`}>
              「{searchLabel}」行情
            </span>
            {chartMode === 'trend' && typeof matchedCategory?.trend_delta_pct === 'number' && (
              <Badge variant={matchedCategory.trend_delta_pct <= 0 ? 'emerald' : 'rose'}>
                7日 {matchedCategory.trend_delta_pct > 0 ? '+' : ''}
                {matchedCategory.trend_delta_pct.toFixed(1)}%
              </Badge>
            )}
            {liveStats.count > 0 && (
              <span className="text-[11px] text-[var(--muted)] hidden xl:inline tabular-nums truncate">
                最低 <strong className="text-emerald-600 dark:text-emerald-400">¥{fmtPrice(liveStats.min)}</strong>
                {liveStats.warrantyMin !== null && liveStats.warrantyMin !== liveStats.min && (
                  <> · 质保底 ¥{fmtPrice(liveStats.warrantyMin)}</>
                )}
                {' · '}P25 <strong className="text-sky-600 dark:text-sky-400">¥{fmtPrice(liveStats.p25)}</strong>
                {' · '}中位 <strong className="text-violet-600 dark:text-violet-400">¥{fmtPrice(liveStats.median)}</strong>
                {' · '}{liveStats.shopCount} 家店
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* 在「当前搜索价格分布」与「对应品类30天走势」间切换 */}
            <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setChartMode('dist')}
                className={cn(
                  'rounded-md px-1.5 py-0.5 cursor-pointer transition-colors',
                  chartMode === 'dist'
                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] font-semibold shadow-2xs'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]'
                )}
              >
                价格分布
              </button>
              {matchedCategory && (
                <button
                  type="button"
                  onClick={() => setChartMode('trend')}
                  className={cn(
                    'rounded-md px-1.5 py-0.5 cursor-pointer transition-colors',
                    chartMode === 'trend'
                      ? 'bg-[var(--surface-solid)] text-[var(--ink)] font-semibold shadow-2xs'
                      : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  )}
                  title={`查看对应品类 ${matchedCategory.name} 的 30 天大盘走势`}
                >
                  30天走势
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onOpenFullTrends}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer transition-colors"
              title="查看全部 76 个品类 30 天大盘行情"
            >
              <Maximize2 className="h-3 w-3" />
              全盘
            </button>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="inline-flex items-center rounded-md p-1 text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] cursor-pointer"
              title="收起首页走势栏（腾出更多列表空间）"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* 图表主体：当前搜索价格分布直方图 OR 对应品类 30 天趋势折线图 */}
        {chartMode === 'dist' ? (
          liveStats.count === 0 ? (
            <div className="flex h-[86px] items-center justify-center text-[12px] text-[var(--muted)]">
              当前搜索条件下暂无可统计商品
            </div>
          ) : (
            <div className="mt-1">
              <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[86px] overflow-visible">
                <line
                  x1={padL}
                  x2={W - padR}
                  y1={H - padB}
                  y2={H - padB}
                  stroke="var(--border)"
                />
                {liveStats.buckets.map((b, i) => {
                  const plotW = W - padL - padR;
                  const gap = 4;
                  const barW = Math.max(8, plotW / liveStats.buckets.length - gap);
                  const x = padL + i * (plotW / liveStats.buckets.length) + gap / 2;
                  const maxBarH = H - padT - padB - 4;
                  const barH = b.count > 0 ? Math.max(4, (b.count / maxBucketCount) * maxBarH) : 0;
                  const y = H - padB - barH;
                  const mid = (b.lo + b.hi) / 2;
                  const fill =
                    mid <= liveStats.p25
                      ? '#10b981'
                      : mid <= liveStats.median
                        ? '#0ea5e9'
                        : '#8b5cf6';
                  return (
                    <g key={i}>
                      <rect
                        x={x}
                        y={y}
                        width={barW}
                        height={barH}
                        rx={3}
                        fill={fill}
                        fillOpacity={0.82}
                      >
                        <title>
                          ¥{fmtPrice(b.lo)} – ¥{fmtPrice(b.hi)}：{b.count} 件商品
                        </title>
                      </rect>
                      {b.count > 0 && (
                        <text
                          x={x + barW / 2}
                          y={Math.max(padT + 6, y - 3)}
                          textAnchor="middle"
                          fontSize="8.5"
                          fill="var(--muted)"
                        >
                          {b.count}
                        </text>
                      )}
                    </g>
                  );
                })}
                {/* 底部价格刻度与说明 */}
                <text x={padL} y={H - 3} textAnchor="start" fontSize="9.5" fill="var(--muted)">
                  ¥{fmtPrice(liveStats.buckets[0]?.lo ?? liveStats.min)}
                </text>
                <text
                  x={(padL + W - padR) / 2}
                  y={H - 3}
                  textAnchor="middle"
                  fontSize="9.5"
                  fill="var(--muted)"
                >
                  当前搜索 {liveStats.count} 件实盘分布（绿=低价区 · 蓝=中低区 · 紫=高价区）
                </text>
                <text x={W - padR} y={H - 3} textAnchor="end" fontSize="9.5" fill="var(--muted)">
                  ¥{fmtPrice(liveStats.buckets[liveStats.buckets.length - 1]?.hi ?? liveStats.max)}
                </text>
                <text x={padL - 5} y={padT + 6} textAnchor="end" fontSize="9" fill="var(--muted)">
                  {maxBucketCount}件
                </text>
                <text x={padL - 5} y={H - padB + 2} textAnchor="end" fontSize="9" fill="var(--muted)">
                  0
                </text>
              </svg>
            </div>
          )
        ) : loadingTrend ? (
          <div className="flex h-[86px] items-center justify-center gap-1.5 text-[12px] text-[var(--muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
            同步「{matchedCategory?.name}」30 天行情曲线…
          </div>
        ) : validTrend.length >= 2 ? (
          <div className="mt-1">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[86px] overflow-visible">
              {[minV, maxV].map((val, idx) => (
                <g key={idx}>
                  <line
                    x1={padL}
                    x2={W - padR}
                    y1={toY(val)}
                    y2={toY(val)}
                    stroke="var(--border)"
                    strokeDasharray="3 3"
                  />
                  <text x={padL - 5} y={toY(val) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--muted)">
                    ¥{fmtPrice(val)}
                  </text>
                </g>
              ))}
              {line((p) => p.median_price) && (
                <path
                  d={line((p) => p.median_price)}
                  fill="none"
                  stroke="#8b5cf6"
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
              )}
              {line((p) => p.p25_price) && (
                <path d={line((p) => p.p25_price)} fill="none" stroke="#0ea5e9" strokeWidth="1.8" />
              )}
              <path d={line((p) => p.min_price)} fill="none" stroke="#10b981" strokeWidth="2.1" />
              {validTrend.map((p, i) => (
                <g key={p.stat_date}>
                  <circle cx={toX(i)} cy={toY(p.min_price)} r="2.2" fill="#10b981">
                    <title>
                      {p.stat_date} · 最低 ¥{fmtPrice(p.min_price)} · P25 ¥{fmtPrice(p.p25_price)} · 中位 ¥
                      {fmtPrice(p.median_price)}
                    </title>
                  </circle>
                  {i === 0 && (
                    <text x={toX(i)} y={H - 3} textAnchor="start" fontSize="9.5" fill="var(--muted)">
                      {p.stat_date.slice(5)}
                    </text>
                  )}
                  {i === validTrend.length - 1 && (
                    <text x={toX(i)} y={H - 3} textAnchor="end" fontSize="9.5" fill="var(--muted)">
                      {p.stat_date.slice(5)}
                    </text>
                  )}
                </g>
              ))}
              <text
                x={(padL + W - padR) / 2}
                y={H - 3}
                textAnchor="middle"
                fontSize="9"
                fill="var(--muted)"
              >
                参考大盘：{matchedCategory?.name}（绿最低 · 蓝P25 · 紫中位）
              </text>
            </svg>
          </div>
        ) : (
          <div className="flex h-[86px] items-center justify-center text-[12px] text-[var(--muted)]">
            暂无 30 天大盘走势，可切换查看「价格分布」
          </div>
        )}
      </div>

      {/* 右侧 5 列：严格属于当前搜索商品的「近期降价」与「低价现货 Top 3」 */}
      <div className="bento-card col-span-5 rounded-2xl px-3.5 py-2.5 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2 mb-1">
          <div className="flex items-center gap-1.5 min-w-0">
            {rightTab === 'drops' ? (
              <Flame className="h-3.5 w-3.5 text-amber-500 shrink-0" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            )}
            <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setRightTab('drops')}
                className={cn(
                  'rounded-md px-2 py-0.5 cursor-pointer transition-colors',
                  rightTab === 'drops'
                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] font-semibold shadow-2xs'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]'
                )}
              >
                相关降价{matchedDrops.length > 0 ? ` (${matchedDrops.length})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setRightTab('picks')}
                className={cn(
                  'rounded-md px-2 py-0.5 cursor-pointer transition-colors',
                  rightTab === 'picks'
                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] font-semibold shadow-2xs'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]'
                )}
              >
                低价现货
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenFullTrends}
            className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer shrink-0"
          >
            全网异动 →
          </button>
        </div>

        <div className="space-y-1">
          {rightTab === 'drops' ? (
            matchedDrops.length === 0 ? (
              <div className="py-4 text-center text-[11.5px] text-[var(--muted)] space-y-1">
                <div>「{searchLabel}」暂无近期降价异动</div>
                {topPicks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRightTab('picks')}
                    className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    查看当前搜索低价现货 Top 3 →
                  </button>
                )}
              </div>
            ) : (
              matchedDrops.map((entry) => {
                const { ev, localOffer } = entry;
                return (
                  <button
                    key={`${ev.id}-${ev.product_id}`}
                    type="button"
                    disabled={openingId === ev.product_id}
                    onClick={() => openDrop(entry)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-left transition-colors hover:border-[var(--accent)]/45 flex items-center justify-between gap-2 cursor-pointer"
                    title={
                      localOffer
                        ? `${ev.product_name}（${ev.shop_name}）— 点击查看详情与 90 天历史曲线`
                        : `${ev.product_name}（${ev.shop_name}）— 点击打开原商品页`
                    }
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <TrendingDown className="h-3 w-3 text-emerald-500 shrink-0" />
                      <span className="text-[11.5px] font-medium truncate">{ev.product_name}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 shrink-0 tabular-nums">
                      <span className="text-[12px] font-bold">¥{fmtPrice(ev.new_price)}</span>
                      {typeof ev.old_price === 'number' && (
                        <span className="text-[10.5px] line-through text-[var(--muted)]">
                          ¥{fmtPrice(ev.old_price)}
                        </span>
                      )}
                      {typeof ev.price_delta_pct === 'number' && (
                        <span className="inline-flex items-center rounded bg-emerald-500/15 px-1 py-0.2 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <ArrowDownRight className="h-2.5 w-2.5" />
                          {ev.price_delta_pct.toFixed(0)}%
                        </span>
                      )}
                    </span>
                  </button>
                );
              })
            )
          ) : topPicks.length === 0 ? (
            <div className="py-5 text-center text-[11.5px] text-[var(--muted)]">
              当前搜索条件下暂无有货商品
            </div>
          ) : (
            topPicks.map((it) => {
              const p = effectivePrice(it);
              const stk = effectiveStock(it);
              return (
                <button
                  key={it.url}
                  type="button"
                  onClick={() => onInspect(it)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-left transition-colors hover:border-[var(--accent)]/45 flex items-center justify-between gap-2 cursor-pointer"
                  title={`${it.title}（${it.shop || it.shop_host || '直连'}）— 点击查看详情与历史曲线`}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
                    <span className="text-[11.5px] font-medium truncate">{it.title}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 shrink-0 tabular-nums">
                    {it.shop && (
                      <span className="text-[10.5px] text-[var(--muted)] max-w-[68px] truncate hidden sm:inline">
                        {it.shop}
                      </span>
                    )}
                    <span className="text-[12px] font-bold text-emerald-600 dark:text-emerald-400">
                      ¥{fmtPrice(p)}
                    </span>
                    {typeof stk === 'number' && stk > 0 && (
                      <span className="rounded bg-slate-500/12 px-1 text-[10px] text-[var(--muted)]">
                        余{stk}
                      </span>
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
});
