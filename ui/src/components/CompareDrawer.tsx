import * as React from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Scale,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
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
  deliveryModeBadge,
  effectivePrice,
  effectiveStock,
  effectiveUnitPrice,
  fmtPrice,
  getFreshness,
  shopTrustKey,
  sourceDisplayName,
  warrantyDaysLabel,
} from '@/lib/utils';
import type { OfferItem, ShopTrustRecord } from '@/types';

interface CompareDrawerProps {
  items: OfferItem[];
  shopTrust: Record<string, ShopTrustRecord>;
  nowSec: number;
  verifyingUrl: string | null;
  onRemove: (url: string) => void;
  onClear: () => void;
  onVerify: (item: OfferItem) => void;
  onOpenExternal: (url: string) => void;
}

export function CompareDrawer({
  items,
  shopTrust,
  nowSec,
  verifyingUrl,
  onRemove,
  onClear,
  onVerify,
  onOpenExternal,
}: CompareDrawerProps) {
  const [open, setOpen] = React.useState(false);

  if (items.length === 0) return null;

  const minPrice = Math.min(...items.map((i) => effectivePrice(i)));
  const unitPrices = items
    .map((i) => effectiveUnitPrice(i))
    .filter((v): v is number => v !== null);
  const minUnit = unitPrices.length ? Math.min(...unitPrices) : null;

  return (
    <>
      {/* 底部轻量悬浮对比条 */}
      <div className="fixed bottom-10 left-1/2 z-40 -translate-x-1/2 flex items-center gap-2.5 rounded-2xl border border-[var(--accent)]/35 bg-[var(--surface-solid)]/95 px-3.5 py-2 shadow-xl backdrop-blur-md">
        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold">
          <Scale className="h-4 w-4 text-[var(--accent)]" />
          已选对比 <strong className="text-[var(--accent)] tabular-nums">{items.length}/4</strong>
        </span>
        <div className="hidden sm:flex items-center gap-1 max-w-[420px] overflow-hidden">
          {items.map((it) => (
            <span
              key={it.url}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] max-w-[120px]"
            >
              <span className="truncate font-medium">¥{fmtPrice(effectivePrice(it))}</span>
              <button
                type="button"
                onClick={() => onRemove(it.url)}
                className="text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
                aria-label="移出对比"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
        <Button size="xs" onClick={() => setOpen(true)} disabled={items.length < 2}>
          横向对比
        </Button>
        <Button size="xs" variant="ghost" onClick={onClear} title="清空对比列表">
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* 横向对比弹窗 */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[min(960px,95vw)]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-[var(--accent)]" />
              候选商品横向对比（{items.length} 件）
            </DialogTitle>
            <DialogDescription>
              并排核对实价、单倍性价比、履约形态、质保时长、店铺信誉与新鲜度，绿色高亮为同组最优
            </DialogDescription>
          </DialogHeader>

          <div
            className="grid gap-3 overflow-x-auto"
            style={{ gridTemplateColumns: `repeat(${items.length}, minmax(200px, 1fr))` }}
          >
            {items.map((it) => {
              const p = effectivePrice(it);
              const u = effectiveUnitPrice(it);
              const stk = effectiveStock(it);
              const deliv = deliveryModeBadge(it.delivery_mode);
              const war = warrantyDaysLabel(it.warranty_days, it.warranty, it.warranty_hours);
              const fresh = getFreshness(it, nowSec);
              const trust = shopTrust[shopTrustKey(it)];
              const isBestPrice = Math.abs(p - minPrice) < 0.01;
              const isBestUnit = u !== null && minUnit !== null && Math.abs(u - minUnit) < 0.01;

              return (
                <div
                  key={it.url}
                  className={cn(
                    'rounded-xl border p-3 flex flex-col gap-2.5 bg-[var(--surface-subtle)]',
                    isBestPrice ? 'border-emerald-500/45 ring-1 ring-emerald-500/20' : 'border-[var(--border)]'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[12.5px] font-semibold leading-snug line-clamp-2 min-h-[36px]">
                      {it.title}
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemove(it.url)}
                      className="text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer shrink-0"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* 价格与单倍性价比 */}
                  <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] p-2.5">
                    <div className="flex items-baseline justify-between gap-1">
                      <span
                        className={cn(
                          'text-[20px] font-bold tabular-nums',
                          isBestPrice && 'text-emerald-600 dark:text-emerald-400'
                        )}
                      >
                        ¥{fmtPrice(p)}
                      </span>
                      {it.verified ? (
                        <Badge variant="emerald">实核 ✓</Badge>
                      ) : (
                        <Badge variant="outline">采集价</Badge>
                      )}
                    </div>
                    {u !== null && (
                      <div
                        className={cn(
                          'mt-0.5 text-[11.5px] tabular-nums',
                          isBestUnit
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'text-[var(--muted)]'
                        )}
                      >
                        折合单倍：¥{fmtPrice(u)} / x {isBestUnit ? '· 性价比最高' : ''}
                      </div>
                    )}
                  </div>

                  {/* 结构化属性对照 */}
                  <div className="space-y-1.5 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--muted)]">规格 / 倍率</span>
                      <span className="font-medium">{it.tier > 0 ? `${it.tier}x` : '常规'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--muted)]">履约形态</span>
                      {deliv ? (
                        <Badge variant={deliv.variant}>{deliv.label}</Badge>
                      ) : (
                        <span className="text-[var(--muted)]">未标明</span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--muted)]">质保承诺</span>
                      {war ? (
                        <Badge variant={war.bad ? 'rose' : 'emerald'}>{war.text}</Badge>
                      ) : (
                        <span className="text-[var(--muted)]">未标明</span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--muted)]">库存</span>
                      <span className="tabular-nums font-medium">
                        {stk === null ? '未报' : stk <= 0 ? '售罄' : `${stk} 件`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--muted)]">店铺</span>
                      <span className="inline-flex items-center gap-1 truncate max-w-[125px] font-medium">
                        {trust?.status === 'trusted' && (
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                        )}
                        <span className="truncate">{it.shop || '—'}</span>
                      </span>
                    </div>
                    {trust?.note && (
                      <div className="rounded-md bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-700 dark:text-emerald-300">
                        备注：{trust.note}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--muted)]">来源 / 时效</span>
                      <span className="text-[11px] text-[var(--muted)] truncate">
                        {sourceDisplayName(it.source)} · {fresh.label}
                      </span>
                    </div>
                  </div>

                  <div className="mt-auto flex items-center gap-1.5 pt-2 border-t border-[var(--border)]">
                    <Button
                      size="xs"
                      variant="outline"
                      className="flex-1"
                      disabled={Boolean(verifyingUrl)}
                      onClick={() => onVerify(it)}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {verifyingUrl === it.url ? '核实中…' : '核实实价'}
                    </Button>
                    <Button size="xs" className="flex-1" onClick={() => onOpenExternal(it.url)}>
                      <ExternalLink className="h-3 w-3" />
                      直达购买
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
