import * as React from 'react';
import {
  Ban,
  CheckCircle2,
  Clock,
  Copy,
  LineChart,
  Loader2,
  Scale,
  Send,
  ShieldCheck,
  Star,
  Store,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Badge, Button } from '@/components/ui/primitives';
import {
  cn,
  deliveryModeBadge,
  effectivePrice,
  effectiveStock,
  effectiveUnitPrice,
  fmtPrice,
  getFreshness,
  hasSourceSpread,
  hostFromURL,
  safeHttpURL,
  sourceDisplayName,
  warrantyDaysLabel,
} from '@/lib/utils';
import type { DensityMode, FavoriteRecord, OfferItem, ShopTrustRecord } from '@/types';

export const OFFER_GRID_COLS =
  'grid-cols-[minmax(300px,1fr)_122px_118px_68px_164px_180px]';

interface OfferRowProps {
  item: OfferItem;
  density: DensityMode;
  nowSec: number;
  isSelected: boolean;
  isVerifying: boolean;
  anyVerifying: boolean;
  blockTip: string | null;
  favorite?: FavoriteRecord;
  shopTrust?: ShopTrustRecord;
  hasHistory: boolean;
  isCompared: boolean;
  onSelect: () => void;
  onFilterByHost: (host: string) => void;
  onFilterByShop: (shop: string) => void;
  onMarkShop: (item: OfferItem, status: 'trusted' | 'blocked') => void;
  onToggleCompare: (item: OfferItem) => void;
  onOpenHistory: (item: OfferItem) => void;
  onToggleFavorite: (item: OfferItem) => void;
  onVerify: (item: OfferItem) => void;
  onCopy: (url: string) => void;
  onOpenExternal: (url: string) => void;
}

export const OfferRow = React.memo(function OfferRow({
  item: r,
  density,
  nowSec,
  isSelected,
  isVerifying,
  anyVerifying,
  blockTip,
  favorite,
  shopTrust,
  hasHistory,
  isCompared,
  onSelect,
  onFilterByHost,
  onFilterByShop,
  onMarkShop,
  onToggleCompare,
  onOpenHistory,
  onToggleFavorite,
  onVerify,
  onCopy,
  onOpenExternal,
}: OfferRowProps) {
  const effPrice = effectivePrice(r);
  const effStock = effectiveStock(r);
  const unitPrice = effectiveUnitPrice(r);
  const delivBadge = deliveryModeBadge(r.delivery_mode);
  const warrantyBadge = warrantyDaysLabel(r.warranty_days, r.warranty, r.warranty_hours);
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
  const isTrusted = shopTrust?.status === 'trusted';
  const isBlocked = shopTrust?.status === 'blocked';

  return (
    <div
      onClick={onSelect}
      className={cn(
        'group grid items-center border-b border-[var(--border)] px-3 transition-colors duration-100 hover:bg-[var(--surface-hover)]',
        OFFER_GRID_COLS,
        compact ? 'py-1.5' : 'py-2',
        isVerifying && 'beam-active',
        isTrusted && 'border-l-2 border-l-emerald-500 bg-emerald-500/[0.03]',
        isSelected && 'bg-[var(--accent-soft)]/65 ring-1 ring-inset ring-[var(--accent)]/35',
        (isGone || isBlocked) && 'opacity-55'
      )}
    >
      {/* 1. 商品信息（点击标题直接打开原商品购买页；点击域名一键反筛该发卡平台） */}
      <div className="pr-3 min-w-0">
        <a
          href={safeHttpURL(r.url)}
          onClick={(e) => {
            e.preventDefault();
            onOpenExternal(r.url);
          }}
          title="点击直达原商品页（Enter 键也可打开当前选中行）"
          className={cn(
            'text-left font-medium text-[var(--ink)] hover:text-[var(--accent)] transition-colors leading-snug cursor-pointer block',
            compact ? 'truncate' : 'line-clamp-2'
          )}
        >
          {r.title}
        </a>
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
          {host && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onFilterByHost(host);
              }}
              title={`点击仅查看 ${host} 平台上的在售商品`}
              className="font-mono text-[10.5px] hover:text-[var(--accent)] hover:underline cursor-pointer"
            >
              {host}
            </button>
          )}
          {r.min_qty && r.min_qty > 1 && (
            <span className="text-amber-600 dark:text-amber-400">{r.min_qty}件起</span>
          )}
          {r.telegram && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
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

      {/* 2. 价格、单倍性价比与新鲜度 */}
      <div className="px-2 min-w-0">
        <div className="flex items-baseline gap-1 flex-wrap">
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
                <span className="text-[11px] font-semibold text-[var(--muted)]">
                  –{fmtPrice(r.real_max_price)}
                </span>
              )}
          </span>
          {isGone ? (
            <Badge variant="rose">已下架</Badge>
          ) : r.verified ? (
            <Badge variant="emerald">实核</Badge>
          ) : null}
        </div>

        {unitPrice !== null && (
          <div className="mt-0.5 text-[10.5px] font-medium text-[var(--accent)] tabular-nums">
            约 ¥{fmtPrice(unitPrice)} / x
          </div>
        )}

        {priceChanged && (
          <div className="mt-0.5 flex items-center gap-1 text-[10.5px] tabular-nums">
            <span className="line-through text-[var(--muted)]">¥{fmtPrice(r.price)}</span>
            <span
              className={cn(
                'font-semibold',
                diff > 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              )}
            >
              {diff > 0 ? `+${fmtPrice(diff)}` : `-${fmtPrice(Math.abs(diff))}`}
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
            {favDiff < 0 ? `降¥${fmtPrice(-favDiff)}` : `涨¥${fmtPrice(favDiff)}`}
          </div>
        )}

        {spread && (
          <div className="mt-0.5 text-[10.5px] text-amber-600 dark:text-amber-400 tabular-nums truncate">
            多源 ¥{fmtPrice(r.alt_min_price)}–{fmtPrice(r.alt_max_price)}
          </div>
        )}

        <div className="mt-0.5 flex items-center gap-1 text-[10.5px] text-[var(--muted)]">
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

      {/* 3. 规格 / 履约 / 质保结构化徽章 */}
      <div className="px-2 flex flex-wrap gap-1 items-center">
        {r.tier > 0 && (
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
        )}
        {delivBadge && <Badge variant={delivBadge.variant}>{delivBadge.label}</Badge>}
        {warrantyBadge && (
          <Badge variant={warrantyBadge.bad ? 'rose' : 'emerald'}>{warrantyBadge.text}</Badge>
        )}
        {Boolean(r.business) && !delivBadge && <Badge variant="amber">Biz</Badge>}
        {Boolean(r.suspect) && <Badge variant="rose">引流</Badge>}
        {(r.sources?.length || 0) > 1 && <Badge variant="outline">{r.sources!.length}源</Badge>}
        {r.tier <= 0 &&
          !delivBadge &&
          !warrantyBadge &&
          !r.business &&
          !r.suspect &&
          (r.sources?.length || 0) <= 1 && <Badge variant="outline">常规</Badge>}
      </div>

      {/* 4. 库存 */}
      <div className="px-2 flex justify-center">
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

      {/* 5. 店铺（点击一键只看该店；悬浮可快捷标信任/拉黑屏蔽） */}
      <div className="px-2 min-w-0">
        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (r.shop) onFilterByShop(r.shop);
            }}
            className="flex items-center gap-1 text-[12px] text-[var(--ink-secondary)] hover:text-[var(--accent)] min-w-0 cursor-pointer"
            title={
              shopTrust?.note
                ? `${r.shop}（备注：${shopTrust.note}）— 点击只看该店商品`
                : `${r.shop || '未知店铺'} — 点击只看该店在售商品`
            }
          >
            {isTrusted ? (
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            ) : isBlocked ? (
              <Ban className="h-3.5 w-3.5 shrink-0 text-rose-500" />
            ) : (
              <Store className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
            )}
            <span className={cn('truncate', isTrusted && 'font-semibold text-emerald-700 dark:text-emerald-300')}>
              {r.shop || '—'}
            </span>
          </button>

          {/* 悬浮快捷标信任 / 拉黑按钮 */}
          <div className="hidden group-hover:inline-flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onMarkShop(r, 'trusted');
              }}
              title={isTrusted ? '取消信任标记' : '标记为信任店铺（全站高亮置顶）'}
              className={cn(
                'rounded p-0.5 cursor-pointer transition-colors',
                isTrusted
                  ? 'text-emerald-600 bg-emerald-500/15'
                  : 'text-[var(--muted)] hover:text-emerald-600 hover:bg-emerald-500/10'
              )}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onMarkShop(r, 'blocked');
              }}
              title={isBlocked ? '取消拉黑' : '拉黑该店铺（全渠道永久隐藏）'}
              className={cn(
                'rounded p-0.5 cursor-pointer transition-colors',
                isBlocked
                  ? 'text-rose-600 bg-rose-500/15'
                  : 'text-[var(--muted)] hover:text-rose-600 hover:bg-rose-500/10'
              )}
            >
              <Ban className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        {shopTrust?.note && (
          <div className="mt-0.5 truncate text-[10px] text-emerald-600 dark:text-emerald-400">
            {shopTrust.note}
          </div>
        )}
      </div>

      {/* 6. 核实、90天走势、横向对比、收藏与复制 */}
      <div className="pl-2 flex items-center justify-end gap-0.5">
        <Button
          size="xs"
          variant={r.verified ? 'subtle' : 'outline'}
          disabled={isVerifying || (anyVerifying && !isVerifying) || Boolean(blockTip)}
          onClick={(e) => {
            e.stopPropagation();
            onVerify(r);
          }}
          title={
            blockTip ||
            (r.verified
              ? `已于 ${r.verified_at || '刚刚'} 核实实价（30 分钟缓存）`
              : '单条核对原页实价（快捷键 V）')
          }
        >
          {isVerifying ? (
            <>
              <Loader2 className="h-3 w-3 animate-spin" />
              核实
            </>
          ) : blockTip ? (
            <>
              <Clock className="h-3 w-3" />
              冷却
            </>
          ) : r.verified ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              已核
            </>
          ) : (
            '核实'
          )}
        </Button>

        <Button
          size="icon"
          variant="ghost"
          className={cn(
            'h-7 w-7',
            hasHistory ? 'text-[var(--accent)]' : 'text-[var(--muted)]/55'
          )}
          onClick={(e) => {
            e.stopPropagation();
            onOpenHistory(r);
          }}
          title={hasHistory ? '查看该商品近 90 天历史调价曲线' : '查看本地价格快照走势'}
          aria-label="历史走势"
        >
          <LineChart className="h-3.5 w-3.5" />
        </Button>

        <Button
          size="icon"
          variant="ghost"
          className={cn(
            'h-7 w-7',
            isCompared && 'bg-[var(--accent-soft)] text-[var(--accent)]'
          )}
          onClick={(e) => {
            e.stopPropagation();
            onToggleCompare(r);
          }}
          title={isCompared ? '移出横向对比（快捷键 Space）' : '加入底部横向对比（最多 4 件）'}
          aria-label="横向对比"
        >
          <Scale className="h-3.5 w-3.5" />
        </Button>

        <Button
          size="icon"
          variant="ghost"
          className={cn(
            'h-7 w-7',
            favorite && 'text-amber-500 hover:text-amber-600'
          )}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(r);
          }}
          title={favorite ? '取消收藏（快捷键 S）' : '收藏并追踪降价（快捷键 S）'}
          aria-label="收藏商品"
        >
          <Star className={cn('h-3.5 w-3.5', favorite && 'fill-current')} />
        </Button>

        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7"
          onClick={(e) => {
            e.stopPropagation();
            onCopy(r.url);
          }}
          title="复制商品链接（快捷键 C）"
          aria-label="复制商品链接"
        >
          <Copy className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
});
