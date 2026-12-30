import * as React from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Flame,
  Loader2,
  PackageCheck,
  RefreshCw,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Badge, Button } from '@/components/ui/primitives';
import { LiquidSegmented } from '@/components/ui/LiquidSegmented';
import {
  invokeCategoryTrend,
  invokeMarketCatalog,
  invokeMarketChanges,
  invokeProductHistory,
  openExternalURL,
} from '@/lib/bridge';
import { cn, fmtPrice } from '@/lib/utils';
import type {
  CategoryTrendPoint,
  MarketCategory,
  MarketChangeEvent,
} from '@/types';

interface MarketTrendsViewProps {
  onJumpSearch: (keyword: string) => void;
}

const PLATFORM_TABS = [
  { label: '全部平台', key: 'all' },
  { label: 'ChatGPT', key: 'chatgpt' },
  { label: 'Claude', key: 'claude' },
  { label: 'Gemini', key: 'gemini' },
  { label: 'Cursor / 编程', key: 'cursor' },
];

const CHANGE_TABS = [
  { label: '实时降价', key: 'price_drop' },
  { label: '刚刚补货', key: 'restock' },
  { label: '新上架', key: 'first_seen' },
  { label: '涨价提醒', key: 'price_up' },
];

function Trend30dChart({
  category,
  points,
  loading,
  onJumpSearch,
}: {
  category: MarketCategory | null;
  points: CategoryTrendPoint[];
  loading: boolean;
  onJumpSearch: (kw: string) => void;
}) {
  if (!category) return null;

  const W = 680;
  const H = 190;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 26;

  const valid = points.filter((p) => p.min_price > 0);
  const allVals = valid.flatMap((p) =>
    [p.min_price, p.p25_price ?? p.min_price, p.median_price ?? p.min_price].filter((v) => v > 0)
  );
  const minV = allVals.length ? Math.min(...allVals) * 0.92 : 0;
  const maxV = allVals.length ? Math.max(...allVals) * 1.06 : 100;
  const span = Math.max(0.5, maxV - minV);

  const toX = (i: number) =>
    valid.length <= 1 ? padL : padL + (i / (valid.length - 1)) * (W - padL - padR);
  const toY = (v: number) => padT + (1 - (v - minV) / span) * (H - padT - padB);

  const buildPath = (getter: (p: CategoryTrendPoint) => number | null | undefined) => {
    const pts = valid
      .map((p, i) => {
        const v = getter(p);
        return typeof v === 'number' && v > 0 ? { x: toX(i), y: toY(v) } : null;
      })
      .filter((x): x is { x: number; y: number } => Boolean(x));
    return pts
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');
  };

  const minPath = buildPath((p) => p.min_price);
  const p25Path = buildPath((p) => p.p25_price);
  const medPath = buildPath((p) => p.median_price);
  const yTicks = [minV, (minV + maxV) / 2, maxV];

  return (
    <div className="bento-card rounded-2xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-[15px] font-bold tracking-tight">{category.name}</h3>
            <Badge variant="teal">30天行情曲线</Badge>
            {typeof category.trend_delta_pct === 'number' && (
              <Badge variant={category.trend_delta_pct <= 0 ? 'emerald' : 'rose'}>
                7日 {category.trend_delta_pct > 0 ? '+' : ''}
                {category.trend_delta_pct.toFixed(1)}%
              </Badge>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-[12px] text-[var(--muted)] tabular-nums">
            <span>
              当前最低 <strong className="text-emerald-600 dark:text-emerald-400">¥{fmtPrice(category.min_price)}</strong>
            </span>
            {typeof category.warranty_min_price === 'number' && (
              <span>
                质保底价 <strong className="text-[var(--ink)]">¥{fmtPrice(category.warranty_min_price)}</strong>
              </span>
            )}
            {typeof category.p25_price === 'number' && (
              <span>
                P25 <strong className="text-sky-600 dark:text-sky-400">¥{fmtPrice(category.p25_price)}</strong>
              </span>
            )}
            {typeof category.median_price === 'number' && (
              <span>
                中位价 <strong className="text-violet-600 dark:text-violet-400">¥{fmtPrice(category.median_price)}</strong>
              </span>
            )}
            <span>
              在售 {category.in_stock_count} / {category.count} · {category.shop_count} 家店
            </span>
          </div>
        </div>

        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            const kw = category.name.split('/').pop()?.replace(/（.*?）/g, '').trim() || category.name;
            onJumpSearch(kw);
          }}
        >
          <Search className="h-3 w-3" />
          搜该品类现货
        </Button>
      </div>

      {loading ? (
        <div className="flex h-[190px] items-center justify-center gap-2 text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
          加载 30 天价格走势…
        </div>
      ) : valid.length < 2 ? (
        <div className="flex h-[150px] items-center justify-center text-[12.5px] text-[var(--muted)]">
          暂无足够历史采样点
        </div>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[190px] overflow-visible">
            {yTicks.map((val, i) => {
              const y = toY(val);
              return (
                <g key={i}>
                  <line
                    x1={padL}
                    x2={W - padR}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={padL - 6}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="10.5"
                    fill="var(--muted)"
                  >
                    ¥{fmtPrice(val)}
                  </text>
                </g>
              );
            })}

            {medPath && (
              <path
                d={medPath}
                fill="none"
                stroke="#8b5cf6"
                strokeWidth="1.8"
                strokeDasharray="4 3"
                strokeLinecap="round"
              />
            )}
            {p25Path && (
              <path
                d={p25Path}
                fill="none"
                stroke="#0ea5e9"
                strokeWidth="2"
                strokeLinecap="round"
              />
            )}
            {minPath && (
              <path
                d={minPath}
                fill="none"
                stroke="#10b981"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            )}

            {valid.map((p, i) => (
              <g key={p.stat_date}>
                <circle cx={toX(i)} cy={toY(p.min_price)} r="2.8" fill="#10b981">
                  <title>
                    {p.stat_date} · 最低 ¥{fmtPrice(p.min_price)} · P25 ¥
                    {fmtPrice(p.p25_price)} · 中位 ¥{fmtPrice(p.median_price)}（在售{' '}
                    {p.in_stock_count}）
                  </title>
                </circle>
                {(i === 0 || i === valid.length - 1 || i === Math.floor(valid.length / 2)) && (
                  <text
                    x={toX(i)}
                    y={H - 6}
                    textAnchor={i === 0 ? 'start' : i === valid.length - 1 ? 'end' : 'middle'}
                    fontSize="10.5"
                    fill="var(--muted)"
                  >
                    {p.stat_date.slice(5)}
                  </text>
                )}
              </g>
            ))}
          </svg>

          <div className="mt-1 flex items-center justify-end gap-4 text-[11px] text-[var(--muted)]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              全网最低价
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-sky-500" />
              P25 优质低价线
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-violet-500" />
              市场中位价
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export function MarketTrendsView({ onJumpSearch }: MarketTrendsViewProps) {
  const [platformIdx, setPlatformIdx] = React.useState(0);
  const [changeIdx, setChangeIdx] = React.useState(0);
  const [loadingCatalog, setLoadingCatalog] = React.useState(false);
  const [loadingTrend, setLoadingTrend] = React.useState(false);
  const [loadingChanges, setLoadingChanges] = React.useState(false);
  const [categories, setCategories] = React.useState<MarketCategory[]>([]);
  const [selectedCode, setSelectedCode] = React.useState('');
  const [trendPoints, setTrendPoints] = React.useState<CategoryTrendPoint[]>([]);
  const [changes, setChanges] = React.useState<MarketChangeEvent[]>([]);
  const [openingId, setOpeningId] = React.useState<string | null>(null);

  const loadCatalog = React.useCallback(async (force = false) => {
    setLoadingCatalog(true);
    try {
      const res = await invokeMarketCatalog(force);
      if (res.ok) {
        setCategories(res.categories);
        if (res.categories.length > 0) {
          const preferred =
            res.categories.find((c) => c.code.includes('business') || c.code.includes('team')) ||
            res.categories[0];
          setSelectedCode((prev) => prev || preferred.code);
        }
      }
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  const loadChanges = React.useCallback(async (kind: string) => {
    setLoadingChanges(true);
    try {
      const res = await invokeMarketChanges(kind);
      if (res.ok) setChanges(res.items);
    } finally {
      setLoadingChanges(false);
    }
  }, []);

  React.useEffect(() => {
    loadCatalog(false);
    loadChanges('price_drop');
  }, [loadCatalog, loadChanges]);

  React.useEffect(() => {
    if (!selectedCode) return;
    let active = true;
    setLoadingTrend(true);
    invokeCategoryTrend(selectedCode, 30)
      .then((res) => {
        if (active && res.ok) setTrendPoints(res.points);
      })
      .finally(() => {
        if (active) setLoadingTrend(false);
      });
    return () => {
      active = false;
    };
  }, [selectedCode]);

  const filteredCats = React.useMemo(() => {
    const key = PLATFORM_TABS[platformIdx]?.key || 'all';
    const list =
      key === 'all'
        ? categories
        : categories.filter(
            (c) =>
              c.platform_key.toLowerCase().includes(key) || c.name.toLowerCase().includes(key)
          );
    return list.slice(0, 18);
  }, [categories, platformIdx]);

  const selectedCategory = React.useMemo(
    () => categories.find((c) => c.code === selectedCode) || filteredCats[0] || null,
    [categories, selectedCode, filteredCats]
  );

  const openChangeItem = async (ev: MarketChangeEvent) => {
    setOpeningId(ev.product_id);
    try {
      const res = await invokeProductHistory(ev.product_id, 90);
      if (res.ok && res.product_url) {
        openExternalURL(res.product_url);
      } else {
        onJumpSearch(ev.product_name.slice(0, 18));
      }
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-0.5">
      {/* 大盘平台切换 */}
      <div className="bento-card shrink-0 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold">
            <TrendingUp className="h-4 w-4 text-[var(--accent)]" />
            大盘 30 天价格趋势
          </span>
          <LiquidSegmented
            options={PLATFORM_TABS.map((p) => p.label)}
            value={platformIdx}
            onChange={setPlatformIdx}
            aria-label="平台筛选"
          />
        </div>
        <Button size="xs" variant="outline" onClick={() => loadCatalog(true)} disabled={loadingCatalog}>
          <RefreshCw className={cn('h-3 w-3', loadingCatalog && 'animate-spin')} />
          刷新行情
        </Button>
      </div>

      {/* 主图 + 分类速选网格 */}
      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-12 lg:col-span-7">
          <Trend30dChart
            category={selectedCategory}
            points={trendPoints}
            loading={loadingTrend}
            onJumpSearch={onJumpSearch}
          />
        </div>

        {/* 右侧分类快选 */}
        <div className="bento-card col-span-12 lg:col-span-5 rounded-2xl p-3 flex flex-col max-h-[296px]">
          <div className="text-[12px] font-semibold text-[var(--muted)] mb-2 px-1">
            选择品类查看 30 天曲线（{filteredCats.length} 个热门分类）
          </div>
          {loadingCatalog ? (
            <div className="flex flex-1 items-center justify-center text-[var(--muted)] text-[12.5px]">
              <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
              拉取大盘分类…
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 overflow-y-auto pr-1">
              {filteredCats.map((cat) => {
                const active = cat.code === selectedCategory?.code;
                const delta = cat.trend_delta_pct;
                return (
                  <button
                    key={cat.code}
                    type="button"
                    onClick={() => setSelectedCode(cat.code)}
                    className={cn(
                      'rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer',
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border)] bg-[var(--surface-subtle)] hover:border-[var(--accent)]/40'
                    )}
                  >
                    <div className="text-[12px] font-semibold truncate">{cat.name}</div>
                    <div className="mt-1 flex items-baseline justify-between gap-1 tabular-nums">
                      <span className="text-[14px] font-bold text-[var(--ink)]">
                        ¥{fmtPrice(cat.min_price)}
                      </span>
                      {typeof delta === 'number' && delta !== 0 ? (
                        <span
                          className={cn(
                            'text-[10.5px] font-medium',
                            delta < 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          )}
                        >
                          {delta > 0 ? `+${delta.toFixed(1)}%` : `${delta.toFixed(1)}%`}
                        </span>
                      ) : (
                        <span className="text-[10.5px] text-[var(--muted)]">
                          {cat.in_stock_count}件
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 实时异动流：降价榜 / 补货榜 / 新上架 / 涨价 */}
      <div className="table-shell rounded-2xl p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
              <Flame className="h-4 w-4 text-amber-500" />
              全网实时价格与库存异动
            </span>
            <LiquidSegmented
              options={CHANGE_TABS.map((t) => t.label)}
              value={changeIdx}
              onChange={(idx) => {
                setChangeIdx(idx);
                loadChanges(CHANGE_TABS[idx].key);
              }}
              aria-label="异动类型"
            />
          </div>
          <span className="text-[11.5px] text-[var(--muted)]">点击条目直达该商品原页</span>
        </div>

        {loadingChanges ? (
          <div className="flex h-36 items-center justify-center gap-2 text-[var(--muted)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
            正在拉取实时异动…
          </div>
        ) : changes.length === 0 ? (
          <div className="py-10 text-center text-[12.5px] text-[var(--muted)]">暂无最新异动记录</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {changes.slice(0, 30).map((ev) => {
              const isDrop = typeof ev.price_delta_pct === 'number' && ev.price_delta_pct < 0;
              const isUp = typeof ev.price_delta_pct === 'number' && ev.price_delta_pct > 0;
              return (
                <button
                  key={`${ev.id}-${ev.product_id}`}
                  type="button"
                  disabled={openingId === ev.product_id}
                  onClick={() => openChangeItem(ev)}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5 text-left transition-colors hover:border-[var(--accent)]/45 flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {isDrop ? (
                        <TrendingDown className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                      ) : isUp ? (
                        <ArrowUpRight className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                      ) : ev.change_type === 'first_seen' ? (
                        <Sparkles className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                      ) : (
                        <PackageCheck className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
                      )}
                      <span className="text-[12.5px] font-medium truncate">{ev.product_name}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--muted)]">
                      <span className="truncate max-w-[140px]">{ev.shop_name}</span>
                      <span>·</span>
                      <span className="truncate">{ev.category_name}</span>
                      <span className="ml-auto tabular-nums shrink-0">{ev.observed_at.slice(5)}</span>
                    </div>
                  </div>

                  <div className="text-right shrink-0 tabular-nums">
                    {typeof ev.new_price === 'number' && (
                      <div className="text-[14px] font-bold">
                        ¥{fmtPrice(ev.new_price)}
                        {typeof ev.old_price === 'number' && ev.old_price !== ev.new_price && (
                          <span className="ml-1 text-[11px] font-normal line-through text-[var(--muted)]">
                            ¥{fmtPrice(ev.old_price)}
                          </span>
                        )}
                      </div>
                    )}
                    {typeof ev.price_delta_pct === 'number' ? (
                      <Badge variant={isDrop ? 'emerald' : 'rose'}>
                        {isDrop ? <ArrowDownRight className="h-3 w-3" /> : null}
                        {ev.price_delta_pct > 0 ? '+' : ''}
                        {ev.price_delta_pct.toFixed(1)}%
                      </Badge>
                    ) : typeof ev.new_stock === 'number' ? (
                      <Badge variant="teal">库存 {ev.new_stock}</Badge>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
