import * as React from 'react';
import { ExternalLink, Loader2, TrendingUp } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/primitives';
import { invokeProductHistory, openExternalURL } from '@/lib/bridge';
import { effectivePrice, fmtPrice } from '@/lib/utils';
import type { OfferItem, PricePoint } from '@/types';

interface ProductHistoryDialogProps {
  item: OfferItem | null;
  localHistory: PricePoint[];
  onClose: () => void;
}

export function ProductHistoryDialog({
  item,
  localHistory,
  onClose,
}: ProductHistoryDialogProps) {
  const [remotePts, setRemotePts] = React.useState<PricePoint[]>([]);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!item?.lowb_id) {
      setRemotePts([]);
      return;
    }
    let active = true;
    setLoading(true);
    invokeProductHistory(item.lowb_id, 90)
      .then((res) => {
        if (active && res.ok) {
          setRemotePts(
            res.points
              .filter((p) => Number.isFinite(p.price) && p.price > 0)
              .map((p) => ({ ts: p.ts, price: p.price }))
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [item?.lowb_id]);

  const merged = React.useMemo(() => {
    const all = [...remotePts, ...localHistory].filter(
      (p) => Number.isFinite(p.price) && p.price > 0
    );
    all.sort((a, b) => a.ts - b.ts);
    return all;
  }, [remotePts, localHistory]);

  if (!item) return null;

  const prices = merged.map((p) => p.price);
  const minP = prices.length ? Math.min(...prices) : effectivePrice(item);
  const maxP = prices.length ? Math.max(...prices) : effectivePrice(item);
  const span = Math.max(0.01, maxP - minP);
  const W = 480;
  const H = 120;
  const padX = 16;
  const padY = 16;
  const coords = merged.map((pt, i) => ({
    x: merged.length <= 1 ? padX : padX + (i / (merged.length - 1)) * (W - padX * 2),
    y: padY + (1 - (pt.price - minP) / span) * (H - padY * 2),
    pt,
  }));
  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    coords.length >= 2
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${H} L ${coords[0].x.toFixed(1)} ${H} Z`
      : '';

  return (
    <Dialog open={Boolean(item)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[min(540px,92vw)]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[14.5px]">
            <TrendingUp className="h-4 w-4 text-[var(--accent)]" />
            单品 90 天历史调价曲线
          </DialogTitle>
          <DialogDescription className="truncate">
            {item.title} · {item.shop}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex items-center justify-between text-[12px] text-[var(--muted)] tabular-nums">
            <span>
              当前 <strong className="text-[var(--ink)]">¥{fmtPrice(effectivePrice(item))}</strong>
            </span>
            <span>
              区间最低 <strong className="text-emerald-600 dark:text-emerald-400">¥{fmtPrice(minP)}</strong> ·
              最高 <strong className="text-[var(--ink)]">¥{fmtPrice(maxP)}</strong> · {merged.length} 个点
            </span>
          </div>

          {loading ? (
            <div className="flex h-32 items-center justify-center gap-2 text-[12px] text-[var(--muted)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              拉取云端 90 天调价记录…
            </div>
          ) : coords.length < 2 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] py-8 text-center text-[12px] text-[var(--muted)]">
              该商品目前仅有 {coords.length} 个价格记录点，持续检索或核价后将自动绘出完整走势
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full overflow-visible">
                <defs>
                  <linearGradient id="phSpark" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.26" />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.01" />
                  </linearGradient>
                </defs>
                <path d={areaPath} fill="url(#phSpark)" />
                <path
                  d={linePath}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="2.2"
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
                      ¥{fmtPrice(c.pt.price)}
                      {c.pt.ts > 0 ? ` · ${new Date(c.pt.ts * 1000).toLocaleString('zh-CN')}` : ''}
                    </title>
                  </circle>
                ))}
              </svg>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={onClose}>
              关闭
            </Button>
            <Button size="sm" onClick={() => openExternalURL(item.url)}>
              <ExternalLink className="h-3.5 w-3.5" />
              直达原商品页
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
