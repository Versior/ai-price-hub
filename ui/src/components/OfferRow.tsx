import * as React from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Send,
  Star,
  Store,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Badge, Button } from '@/components/ui/primitives';
import {
  cn,
  effectivePrice,
  effectiveStock,
  fmtPrice,
  getFreshness,
  hasSourceSpread,
  hostFromURL,
  safeHttpURL,
  sourceDisplayName,
} from '@/lib/utils';
import type { DensityMode, FavoriteRecord, OfferItem } from '@/types';

interface OfferRowProps {
  item: OfferItem;
  density: DensityMode;
  nowSec: number;
  isVerifying: boolean;
  anyVerifying: boolean;
  blockTip: string | null;
  favorite?: FavoriteRecord;
  historyCount: number;
  onToggleFavorite: (item: OfferItem) => void;
  onVerify: (item: OfferItem) => void;
  onCopy: (url: string) => void;
  onOpenExternal: (url: string) => void;
  onInspect: (item: OfferItem) => void;
}

export const OfferRow = React.memo(function OfferRow({
  item: r,
  density,
  nowSec,
  isVerifying,
  anyVerifying,
  blockTip,
  favorite,
  historyCount,
  onToggleFavorite,
  onVerify,
  onCopy,
  onOpenExternal,
  onInspect,
}: OfferRowProps) {
  const effPrice = effectivePrice(r);
  const effStock = effectiveStock(r);
  const priceChanged =
    Boolean(r.verified) &&
    typeof r.real_price === 'number' &&
    Math.abs(r.real_price - r.price) >= 0.01;
  const diff = priceChanged ? r.real_price! - r.price : 0;
  const favDiff =
    favorite && Math.abs(effPrice - favorite.savedPrice) >= 0.01
      ? effPrice - favorite.savedPrice
      : 0;
  const freshness = getFreshness(r, nowSec);
  const spread = !r.verified && hasSourceSpread(r);
  const isGone = r.listed === false;
  const host = r.shop_host || hostFromURL(r.url);
  const compact = density === 'compact';

  return (
    <div
      className={cn(
        'grid grid-cols-[164px_106px_minmax(280px,1fr)_148px_78px_186px] items-center border-b border-[var(--border)] px-3 transition-colors duration-100 hover:bg-[var(--surface-hover)]',
        compact ? 'py-1.5' : 'py-2.5',
        isVerifying && 'beam-active',
        isGone && 'opacity-55'
      )}
    >
      {/* 1. 价格与实价状态 */}
      <div className="pr-2 min-w-0">
        <div className="flex items-baseline gap-1.5 flex-wrap">
          <span
            className={cn(
              'font-bold tabular-nums tracking-tight',
              compact ? 'text-[14.5px]' : 'text-[15.5px]',
              isGone ? 'line-through text-[var(--muted)]' : 'text-[var(--ink)]'
            )}
          >
            ¥{fmtPrice(effPrice)}
            {r.verified &&
              typeof r.real_max_price === 'number' &&
              r.real_max_price > effPrice && (
                <span className="text-[11.5px] font-semibold text-[var(--muted)]">
                  –{fmtPrice(r.real_max_price)}
                </span>
              )}
          </span>
          {isGone ? (
            <Badge variant="rose">已下架</Badge>
          ) : r.verified ? (
            <Badge variant="emerald">实价 ✓</Badge>
          ) : null}
        </div>

        {priceChanged && (
          <div className="mt-0.5 flex items-center gap-1 text-[11px] tabular-nums">
            <span className="line-through text-[var(--muted)]">原 ¥{fmtPrice(r.price)}</span>
            <span
              className={cn(
                'font-semibold',
                diff > 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              )}
            >
              {diff > 0 ? `+¥${fmtPrice(diff)}` : `-¥${fmtPrice(Math.abs(diff))}`}
            </span>
          </div>
        )}

        {favDiff !== 0 && (
          <div
            className={cn(
              'mt-0.5 inline-flex items-center gap-0.5 text-[10.5px] font-medium tabular-nums',
              favDiff < 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            )}
          >
            {favDiff < 0 ? (
              <TrendingDown className="h-3 w-3" />
            ) : (
              <TrendingUp className="h-3 w-3" />
            )}
            较收藏{favDiff < 0 ? `降 ¥${fmtPrice(-favDiff)}` : `涨 ¥${fmtPrice(favDiff)}`}
          </div>
        )}

        {spread && (
          <div className="mt-0.5 text-[10.5px] text-amber-600 dark:text-amber-400 tabular-nums">
            多源 ¥{fmtPrice(r.alt_min_price)}–¥{fmtPrice(r.alt_max_price)}
          </div>
        )}

        <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--muted)]">
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full shrink-0',
              freshness.level === 'fresh'
                ? 'bg-emerald-500'
                : freshness.level === 'stale'
                  ? 'bg-amber-500'
                  : 'bg-slate-400/70'
            )}
          />
          <span
            className={cn(
              'truncate',
              freshness.level === 'stale' && 'text-amber-600 dark:text-amber-400'
            )}
          >
            {freshness.label}
          </span>
        </div>
      </div>

      {/* 2. 倍率与属性 */}
      <div className="px-2 flex flex-wrap gap-1 items-center">
        {r.tier > 0 ? (
          <Badge
            variant={
              r.tier >= 20
                ? 'sky'
                : r.tier >= 10
                  ? 'violet'
                  : r.tier >= 5
                    ? 'teal'
                    : 'default'
            }
          >
            {r.tier}x
          </Badge>
        ) : (
          <Badge variant="outline">—</Badge>
        )}
        {Boolean(r.business) && <Badge variant="amber">Biz</Badge>}
        {Boolean(r.suspect) && <Badge variant="rose">引流</Badge>}
        {r.warranty && <Badge variant="emerald">保{r.warranty}</Badge>}
        {(r.sources?.length || 0) > 1 && <Badge variant="outline">{r.sources!.length}源</Badge>}
      </div>

      {/* 3. 商品标题与元数据 */}
      <div className="px-2 min-w-0">
        <button
          type="button"
          onClick={() => onInspect(r)}
          title="点击查看商品详情与历史价格走势"
          className={cn(
            'text-left font-medium text-[var(--ink)] hover:text-[var(--accent)] transition-colors leading-snug cursor-pointer w-full',
            compact ? 'truncate block' : 'line-clamp-2'
          )}
        >
          {r.title}
        </button>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--muted)]">
          <span
            className="rounded bg-slate-500/8 px-1.5 py-0.2 text-[10.5px] font-medium"
            title={
              r.sources?.length
                ? `采集渠道：${r.sources.map(sourceDisplayName).join(' / ')}`
                : `采集渠道：${sourceDisplayName(r.source)}`
            }
          >
            {sourceDisplayName(r.source)}
          </span>
          {host && <span className="font-mono text-[10.5px]">{host}</span>}
          {r.min_qty && r.min_qty > 1 && (
            <span className="text-amber-600 dark:text-amber-400">{r.min_qty}件起</span>
          )}
          {historyCount >= 2 && (
            <span className="text-[var(--accent)]">{historyCount}次历史价</span>
          )}
          {r.telegram && (
            <button
              type="button"
              onClick={() => {
                const tg = r.telegram!.trim();
                const link = /^https?:\/\//i.test(tg) ? tg : `https://t.me/${tg.replace(/^@/, '')}`;
                onOpenExternal(link);
              }}
              className="inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              title={r.telegram}
            >
              <Send className="h-2.5 w-2.5" />
              {/^https?:\/\//i.test(r.telegram) ? 'TG 客服' : r.telegram}
            </button>
          )}
        </div>
      </div>

      {/* 4. 店铺 */}
      <div className="px-2 min-w-0">
        <div
          className="flex items-center gap-1 text-[12px] text-[var(--ink-secondary)]"
          title={r.shop}
        >
          <Store className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
          <span className="truncate">{r.shop || '—'}</span>
        </div>
      </div>

      {/* 5. 库存 */}
      <div className="px-2">
        {effStock === null ? (
          <Badge variant="outline">未报</Badge>
        ) : effStock <= 0 ? (
          <Badge variant="rose">售罄</Badge>
        ) : effStock <= 5 ? (
          <Badge variant="amber" className="tabular-nums">
            仅 {effStock}
          </Badge>
        ) : (
          <Badge variant="emerald" className="tabular-nums">
            {effStock}
          </Badge>
        )}
      </div>

      {/* 6. 操作（原生 title 零 Tooltip Context 开销） */}
      <div className="pl-2 flex items-center justify-end gap-1">
        <Button
          size="xs"
          variant={r.verified ? 'subtle' : 'outline'}
          disabled={isVerifying || (anyVerifying && !isVerifying) || Boolean(blockTip)}
          onClick={() => onVerify(r)}
          title={
            blockTip ||
            (r.verified
              ? `已于 ${r.verified_at || '刚刚'} 核实实价（30 分钟缓存）`
              : '通过真实浏览器内核单条核对原页实价（受防封 IP 护盾保护）')
          }
        >
          {isVerifying ? (
            <>
              <Loader2 className="h-3 w-3 animate-spin" />
              核实中
            </>
          ) : blockTip ? (
            <>
              <Clock className="h-3 w-3" />
              冷却中
            </>
          ) : r.verified ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              已核实
            </>
          ) : (
            '核实实价'
          )}
        </Button>

        <Button
          size="icon"
          variant="ghost"
          className={cn(
            'h-7 w-7',
            favorite && 'text-amber-500 hover:text-amber-600'
          )}
          onClick={() => onToggleFavorite(r)}
          title={favorite ? '取消收藏' : '收藏并追踪降价'}
          aria-label="收藏商品"
        >
          <Star className={cn('h-3.5 w-3.5', favorite && 'fill-current')} />
        </Button>

        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7"
          onClick={() => onCopy(r.url)}
          title="复制商品链接"
          aria-label="复制商品链接"
        >
          <Copy className="h-3.5 w-3.5" />
        </Button>

        <a
          href={safeHttpURL(r.url)}
          onClick={(e) => {
            e.preventDefault();
            onOpenExternal(r.url);
          }}
          title="在默认浏览器打开原商品页"
          aria-label="打开原商品页"
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </div>
  );
});
