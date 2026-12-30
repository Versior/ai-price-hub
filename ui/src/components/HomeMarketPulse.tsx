import * as React from 'react';
import {
  ArrowDownRight,
  ChevronDown,
  ChevronUp,
  Flame,
  Loader2,
  Maximize2,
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
import { cn, fmtPrice } from '@/lib/utils';
import type { CategoryTrendPoint, MarketCategory, MarketChangeEvent } from '@/types';

interface HomeMarketPulseProps {
  query: string;
  onOpenFullTrends: () => void;
}

function matchCategoryForQuery(
  query: string,
  categories: MarketCategory[]
): MarketCategory | null {
  if (categories.length === 0) return null;
  const q = query.trim().toLowerCase();
  const findBy = (pred: (c: MarketCategory) => boolean) => categories.find(pred) || null;

  if (q.includes('claude')) {
    return (
      findBy((c) => c.code.includes('claude_max') && q.includes('max')) ||
      findBy((c) => c.code.includes('claude_pro')) ||
      findBy((c) => c.platform_key === 'claude')
    );
  }
  if (q.includes('gemini')) {
    return (
      findBy((c) => c.code.includes('gemini_ultra') && q.includes('ultra')) ||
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
  if (q.includes('plus')) {
    return (
      findBy((c) => c.code === 'openai_chatgpt_plus') ||
      findBy((c) => c.code.includes('plus') && !c.code.includes('trial'))
    );
  }
  if (q.includes('team') || q.includes('business') || q.includes('codex')) {
    return (
      findBy((c) => c.code.includes('business') || c.code.includes('team')) || categories[0]
    );
  }
  // 通用模糊匹配
  const tokens = q.split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    const hit = findBy(
      (c) => c.name.toLowerCase().includes(tok) || c.code.toLowerCase().includes(tok)
    );
    if (hit) return hit;
  }
  return findBy((c) => c.code.includes('business') || c.code.includes('team')) || categories[0];
}

export const HomeMarketPulse = React.memo(function HomeMarketPulse({
  query,
  onOpenFullTrends,
}: HomeMarketPulseProps) {
  const [collapsed, setCollapsed] = React.useState(false);
  const [categories, setCategories] = React.useState<MarketCategory[]>([]);
  const [trendPoints, setTrendPoints] = React.useState<CategoryTrendPoint[]>([]);
  const [drops, setDrops] = React.useState<MarketChangeEvent[]>([]);
  const [loadingTrend, setLoadingTrend] = React.useState(false);
  const [openingId, setOpeningId] = React.useState<string | null>(null);

  // 首次挂载拉取大盘目录与最新降价流（Rust 端 5 分钟缓存，极快）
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

  const matchedCategory = React.useMemo(
    () => matchCategoryForQuery(query, categories),
    [query, categories]
  );

  React.useEffect(() => {
    if (!matchedCategory?.code) return;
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

  // 优先展示与当前匹配品类相关的最新降价，不足 3 条时用全网最新降价补齐
  const topDrops = React.useMemo(() => {
    if (!drops.length) return [];
    const seen = new Set<string>();
    const pick = (list: MarketChangeEvent[]) =>
      list.filter((e) => {
        const key = `${e.product_name}|${e.new_price}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    const related = matchedCategory
      ? pick(drops.filter((d) => d.category_code === matchedCategory.code))
      : [];
    const rest = pick(drops);
    return [...related, ...rest].slice(0, 3);
  }, [drops, matchedCategory]);

  if (!matchedCategory && drops.length === 0) return null;

  const openDrop = async (ev: MarketChangeEvent) => {
    setOpeningId(ev.product_id);
    try {
      const res = await invokeProductHistory(ev.product_id, 90);
      if (res.ok && res.product_url) openExternalURL(res.product_url);
    } finally {
      setOpeningId(null);
    }
  };

  // 收起态：单行超精简行情条
  if (collapsed && matchedCategory) {
    return (
      <div className="bento-card shrink-0 rounded-xl px-3.5 py-1.5 flex items-center justify-between gap-3 text-[12px]">
        <div className="flex items-center gap-2.5 min-w-0">
          <TrendingUp className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
          <span className="font-semibold truncate">{matchedCategory.name}</span>
          <span className="text-[var(--muted)] tabular-nums">
            底价 <strong className="text-emerald-600 dark:text-emerald-400">¥{fmtPrice(matchedCategory.min_price)}</strong>
            {typeof matchedCategory.p25_price === 'number' && (
              <> · P25 <strong>¥{fmtPrice(matchedCategory.p25_price)}</strong></>
            )}
            {typeof matchedCategory.median_price === 'number' && (
              <> · 中位 <strong>¥{fmtPrice(matchedCategory.median_price)}</strong></>
            )}
          </span>
          {typeof matchedCategory.trend_delta_pct === 'number' && (
            <Badge variant={matchedCategory.trend_delta_pct <= 0 ? 'emerald' : 'rose'}>
              7日 {matchedCategory.trend_delta_pct > 0 ? '+' : ''}
              {matchedCategory.trend_delta_pct.toFixed(1)}%
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button size="xs" variant="ghost" onClick={onOpenFullTrends}>
            完整行情
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setCollapsed(false)}>
            展开走势
            <ChevronDown className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    );
  }

  // 紧凑 SVG 走势图计算
  const W = 460;
  const H = 86;
  const padL = 38;
  const padR = 10;
  const padT = 8;
  const padB = 18;
  const valid = trendPoints.filter((p) => p.min_price > 0);
  const allVals = valid.flatMap((p) =>
    [p.min_price, p.p25_price ?? p.min_price, p.median_price ?? p.min_price].filter((v) => v > 0)
  );
  const minV = allVals.length ? Math.min(...allVals) * 0.9 : 0;
  const maxV = allVals.length ? Math.max(...allVals) * 1.06 : 100;
  const span = Math.max(0.5, maxV - minV);
  const toX = (i: number) =>
    valid.length <= 1 ? padL : padL + (i / (valid.length - 1)) * (W - padL - padR);
  const toY = (v: number) => padT + (1 - (v - minV) / span) * (H - padT - padB);
  const line = (fn: (p: CategoryTrendPoint) => number | null | undefined) => {
    const pts = valid
      .map((p, i) => {
        const v = fn(p);
        return typeof v === 'number' && v > 0 ? { x: toX(i), y: toY(v) } : null;
      })
      .filter((x): x is { x: number; y: number } => Boolean(x));
    return pts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ');
  };

  return (
    <div className="grid shrink-0 grid-cols-12 gap-3">
      {/* 左侧 7 列：关联品类 30 天价格走势卡片 */}
      <div className="bento-card col-span-7 rounded-2xl px-3.5 py-2.5 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <TrendingUp className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
            <span className="text-[12.5px] font-bold truncate">
              {matchedCategory?.name || '大盘行情'}
            </span>
            {typeof matchedCategory?.trend_delta_pct === 'number' && (
              <Badge variant={matchedCategory.trend_delta_pct <= 0 ? 'emerald' : 'rose'}>
                7日 {matchedCategory.trend_delta_pct > 0 ? '+' : ''}
                {matchedCategory.trend_delta_pct.toFixed(1)}%
              </Badge>
            )}
            <span className="text-[11px] text-[var(--muted)] hidden xl:inline tabular-nums">
              质保底价 ¥{fmtPrice(matchedCategory?.warranty_min_price ?? matchedCategory?.min_price)} ·
              P25 ¥{fmtPrice(matchedCategory?.p25_price)} · 中位 ¥{fmtPrice(matchedCategory?.median_price)}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onOpenFullTrends}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer transition-colors"
              title="查看全部 76 个品类 30 天走势"
            >
              <Maximize2 className="h-3 w-3" />
              全盘行情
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

        {loadingTrend ? (
          <div className="flex h-[86px] items-center justify-center gap-1.5 text-[12px] text-[var(--muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
            同步 30 天行情曲线…
          </div>
        ) : valid.length >= 2 ? (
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
              {valid.map((p, i) => (
                <g key={p.stat_date}>
                  <circle cx={toX(i)} cy={toY(p.min_price)} r="2.2" fill="#10b981">
                    <title>
                      {p.stat_date} · 最低 ¥{fmtPrice(p.min_price)} · P25 ¥{fmtPrice(p.p25_price)} · 中位 ¥
                      {fmtPrice(p.median_price)}
                    </title>
                  </circle>
                  {(i === 0 || i === valid.length - 1) && (
                    <text
                      x={toX(i)}
                      y={H - 3}
                      textAnchor={i === 0 ? 'start' : 'end'}
                      fontSize="9.5"
                      fill="var(--muted)"
                    >
                      {p.stat_date.slice(5)}
                    </text>
                  )}
                </g>
              ))}
            </svg>
          </div>
        ) : (
          <div className="flex h-[86px] items-center justify-center text-[12px] text-[var(--muted)]">
            暂无走势点
          </div>
        )}
      </div>

      {/* 右侧 5 列：实时降价神车速览 */}
      <div className="bento-card col-span-5 rounded-2xl px-3.5 py-2.5 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-bold">
            <Flame className="h-3.5 w-3.5 text-amber-500" />
            刚刚降价速览
          </span>
          <button
            type="button"
            onClick={onOpenFullTrends}
            className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
          >
            全部异动 →
          </button>
        </div>

        <div className="space-y-1">
          {topDrops.length === 0 ? (
            <div className="py-5 text-center text-[11.5px] text-[var(--muted)]">
              正在拉取实时降价流…
            </div>
          ) : (
            topDrops.map((ev) => (
              <button
                key={`${ev.id}-${ev.product_id}`}
                type="button"
                disabled={openingId === ev.product_id}
                onClick={() => openDrop(ev)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-left transition-colors hover:border-[var(--accent)]/45 flex items-center justify-between gap-2 cursor-pointer"
                title={`${ev.product_name}（${ev.shop_name}）— 点击打开原商品页`}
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
            ))
          )}
        </div>
      </div>
    </div>
  );
});
