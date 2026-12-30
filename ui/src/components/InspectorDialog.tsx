import * as React from 'react';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Send,
  Star,
  Store,
  TrendingUp,
} from 'lucide-react';
import { invokeProductHistory } from '@/lib/bridge';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/primitives';
import {
  cn,
  effectivePrice,
  effectiveStock,
  fmtPrice,
  hasSourceSpread,
  hostFromURL,
} from '@/lib/utils';
import type { FavoriteRecord, OfferItem, PricePoint } from '@/types';

interface InspectorDialogProps {
  item: OfferItem | null;
  onClose: () => void;
  history: PricePoint[];
  favorite?: FavoriteRecord;
  isVerifying: boolean;
  onVerify: (item: OfferItem) => void;
  onToggleFavorite: (item: OfferItem) => void;
  onCopy: (text: string, msg?: string) => void;
  onOpenExternal: (url: string) => void;
}

function PriceSparkline({ points }: { points: PricePoint[] }) {
  const valid = points.filter((p) => Number.isFinite(p.price) && p.price > 0);
  if (valid.length < 2) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border)] px-3 py-4 text-center text-[12px] text-[var(--muted)]">
        当前已记录 {valid.length} 个价格快照，多次检索或核实后将自动绘制历史走势曲线
      </div>
    );
  }
  const prices = valid.map((p) => p.price);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const span = Math.max(0.01, maxP - minP);
  const W = 460;
  const H = 96;
  const padX = 12;
  const padY = 14;

  const coords = valid.map((pt, i) => {
    const x = padX + (i / (valid.length - 1)) * (W - padX * 2);
    const y = padY + (1 - (pt.price - minP) / span) * (H - padY * 2);
    return { x, y, pt };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${H} L ${coords[0].x.toFixed(1)} ${H} Z`;

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
      <div className="mb-2 flex items-center justify-between text-[11.5px] text-[var(--muted)]">
        <span className="inline-flex items-center gap-1 font-medium text-[var(--ink-secondary)]">
          <TrendingUp className="h-3.5 w-3.5 text-[var(--accent)]" />
          价格历史走势（共 {valid.length} 个记录点）
        </span>
        <span className="tabular-nums">
          最低 <strong className="text-emerald-600 dark:text-emerald-400">¥{fmtPrice(minP)}</strong> ·
          最高 <strong className="text-[var(--ink)]">¥{fmtPrice(maxP)}</strong>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full overflow-visible">
        <defs>
          <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill="url(#sparkFill)" />
        <path
          d={linePath}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {coords.map((c, i) => (
          <circle
            key={i}
            cx={c.x}
            cy={c.y}
            r={c.pt.verified ? 3.5 : 2.5}
            fill={c.pt.verified ? '#10b981' : 'var(--accent)'}
          >
            <title>
              ¥{fmtPrice(c.pt.price)} · {new Date(c.pt.ts * 1000).toLocaleString('zh-CN')}
              {c.pt.verified ? '（实价核验）' : ''}
            </title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

export function InspectorDialog({
  item,
  onClose,
  history,
  favorite,
  isVerifying,
  onVerify,
  onToggleFavorite,
  onCopy,
  onOpenExternal,
}: InspectorDialogProps) {
  const [remoteHistory, setRemoteHistory] = React.useState<PricePoint[]>([]);
  const [loadingRemote, setLoadingRemote] = React.useState(false);

  React.useEffect(() => {
    if (!item?.lowb_id) {
      setRemoteHistory([]);
      return;
    }
    let active = true;
    setLoadingRemote(true);
    invokeProductHistory(item.lowb_id, 90)
      .then((res) => {
        if (active && res.ok) {
          setRemoteHistory(res.points.map((p) => ({ ts: p.ts, price: p.price })));
        }
      })
      .finally(() => {
        if (active) setLoadingRemote(false);
      });
    return () => {
      active = false;
    };
  }, [item?.lowb_id]);

  const combinedHistory = React.useMemo(() => {
    const merged = [...remoteHistory, ...history];
    merged.sort((a, b) => a.ts - b.ts);
    return merged;
  }, [remoteHistory, history]);

  if (!item) return null;
  const effPrice = effectivePrice(item);
  const effStock = effectiveStock(item);
  const host = item.shop_host || hostFromURL(item.url);

  const mdCard = [
    `**${item.title}**`,
    `- 价格：¥${fmtPrice(effPrice)}${item.verified ? '（实价已核 ✓）' : '（聚合采集）'}`,
    `- 店铺：${item.shop || '—'}（${host}）`,
    `- 库存：${effStock ?? '未报'} · 来源：${item.source}`,
    `- 链接：${item.url}`,
  ].join('\n');

  return (
    <Dialog open={Boolean(item)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[min(580px,94vw)]">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
            {item.tier > 0 && <Badge variant="teal">{item.tier}x</Badge>}
            {Boolean(item.business) && <Badge variant="amber">Business</Badge>}
            {item.verified ? (
              <Badge variant="emerald">实价已同步 ✓</Badge>
            ) : (
              <Badge variant="outline">聚合采集</Badge>
            )}
            {item.listed === false && <Badge variant="rose">已下架</Badge>}
          </div>
          <DialogTitle className="leading-snug text-[15.5px]">{item.title}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="inline-flex items-center gap-1">
              <Store className="h-3.5 w-3.5" />
              {item.shop || '未知店铺'}
            </span>
            <span>·</span>
            <span className="font-mono">{host}</span>
            {item.telegram && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => {
                    const tg = item.telegram!.trim();
                    onOpenExternal(/^https?:\/\//i.test(tg) ? tg : `https://t.me/${tg.replace(/^@/, '')}`);
                  }}
                  className="inline-flex items-center gap-0.5 text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  <Send className="h-3 w-3" />
                  {item.telegram}
                </button>
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* 价格与库存对照 */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <div className="text-[11px] text-[var(--muted)]">当前有效价</div>
              <div className="mt-1 text-[20px] font-bold tabular-nums">
                ¥{fmtPrice(effPrice)}
                {item.verified &&
                  typeof item.real_max_price === 'number' &&
                  item.real_max_price > effPrice && (
                    <span className="text-[13px] text-[var(--muted)]">
                      –{fmtPrice(item.real_max_price)}
                    </span>
                  )}
              </div>
              {item.verified && Math.abs(effPrice - item.price) >= 0.01 && (
                <div className="text-[11px] text-[var(--muted)] line-through">
                  采集原价 ¥{fmtPrice(item.price)}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <div className="text-[11px] text-[var(--muted)]">库存状态</div>
              <div className="mt-1 text-[20px] font-bold tabular-nums">
                {effStock === null ? '未报' : effStock <= 0 ? '售罄' : effStock}
              </div>
              <div className="text-[11px] text-[var(--muted)]">
                {item.in_stock ? '当前可售' : '暂无库存'}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <div className="text-[11px] text-[var(--muted)]">数据来源</div>
              <div className="mt-1 text-[14px] font-semibold truncate">
                {(item.sources?.length ? item.sources : [item.source]).join(' / ')}
              </div>
              <div className="text-[11px] text-[var(--muted)] tabular-nums">
                {item.verified_at
                  ? `核于 ${item.verified_at.slice(11, 16)}`
                  : item.updated
                    ? item.updated.slice(5, 16)
                    : '—'}
              </div>
            </div>
          </div>

          {hasSourceSpread(item) && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-300">
              不同聚合站报价存在分歧（¥{fmtPrice(item.alt_min_price)} – ¥{fmtPrice(item.alt_max_price)}），建议点击下方「核实当前实价」或打开原页确认。
            </div>
          )}

          {/* 价格历史走势（优先融合 90 天云端历史调价 + 本地快照） */}
          {loadingRemote ? (
            <div className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] py-5 text-[12px] text-[var(--muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
              正在拉取近 90 天历史调价曲线…
            </div>
          ) : (
            <PriceSparkline points={combinedHistory} />
          )}

          {/* 操作栏 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant={item.verified ? 'subtle' : 'default'}
                disabled={isVerifying}
                onClick={() => onVerify(item)}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isVerifying ? '核实中…' : item.verified ? '已核实实价' : '核实当前实价'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onToggleFavorite(item)}
                className={cn(favorite && 'border-amber-500/40 text-amber-600 dark:text-amber-400')}
              >
                <Star className={cn('h-3.5 w-3.5', favorite && 'fill-current')} />
                {favorite ? '已收藏' : '收藏追踪'}
              </Button>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onCopy(mdCard, '已复制 Markdown 比价卡片')}
              >
                <Copy className="h-3.5 w-3.5" />
                复制卡片
              </Button>
              <Button size="sm" variant="outline" onClick={() => onOpenExternal(item.url)}>
                <ExternalLink className="h-3.5 w-3.5" />
                打开原页
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
