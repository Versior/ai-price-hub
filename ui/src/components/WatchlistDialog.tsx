import * as React from 'react';
import {
  Bell,
  BellRing,
  Ban,
  ExternalLink,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Switch,
} from '@/components/ui/primitives';
import { cn, fmtPrice } from '@/lib/utils';
import type { ShopTrustRecord, WatchRule } from '@/types';

interface WatchlistDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultQuery: string;
  watchRules: WatchRule[];
  shopTrust: Record<string, ShopTrustRecord>;
  onSaveWatchRules: (next: WatchRule[]) => void;
  onSaveShopTrust: (next: Record<string, ShopTrustRecord>) => void;
  onRunWatchNow: () => void;
  onOpenExternal: (url: string) => void;
}

export function WatchlistDialog({
  open,
  onOpenChange,
  defaultQuery,
  watchRules,
  shopTrust,
  onSaveWatchRules,
  onSaveShopTrust,
  onRunWatchNow,
  onOpenExternal,
}: WatchlistDialogProps) {
  const [tab, setTab] = React.useState<'watch' | 'shops'>('watch');
  const [kw, setKw] = React.useState(defaultQuery || 'team');
  const [maxPrice, setMaxPrice] = React.useState('35');
  const [tier, setTier] = React.useState('0');
  const [dropProxy, setDropProxy] = React.useState(true);
  const [onlyWarranty, setOnlyWarranty] = React.useState(false);

  React.useEffect(() => {
    if (open && defaultQuery) setKw(defaultQuery);
  }, [open, defaultQuery]);

  const addRule = () => {
    const q = kw.trim();
    const mp = parseFloat(maxPrice);
    if (!q || isNaN(mp) || mp <= 0) return;
    const rule: WatchRule = {
      id: `watch-${Date.now()}`,
      query: q,
      maxPrice: mp,
      tier: Number(tier) || 0,
      dropProxy,
      onlyWarranty,
      enabled: true,
    };
    onSaveWatchRules([rule, ...watchRules]);
  };

  const shopList = React.useMemo(
    () => Object.values(shopTrust).sort((a, b) => b.updatedAt - a.updatedAt),
    [shopTrust]
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(660px,94vw)] max-h-[84vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-[var(--accent)]" />
            低频盯盘雷达 & 个人店铺黑白名单
          </DialogTitle>
          <DialogDescription>
            后台每 20 分钟仅查 1 次公开聚合源（0 店铺请求、0 封 IP 风险），命中目标心理价自动弹出系统原生通知
          </DialogDescription>
        </DialogHeader>

        {/* 切换标签 */}
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-0.5 text-[12px]">
            <button
              type="button"
              onClick={() => setTab('watch')}
              className={cn(
                'rounded-md px-3 py-1 cursor-pointer transition-colors',
                tab === 'watch'
                  ? 'bg-[var(--surface-solid)] text-[var(--ink)] font-semibold shadow-2xs'
                  : 'text-[var(--muted)] hover:text-[var(--ink)]'
              )}
            >
              价格盯盘 ({watchRules.filter((r) => r.enabled).length})
            </button>
            <button
              type="button"
              onClick={() => setTab('shops')}
              className={cn(
                'rounded-md px-3 py-1 cursor-pointer transition-colors',
                tab === 'shops'
                  ? 'bg-[var(--surface-solid)] text-[var(--ink)] font-semibold shadow-2xs'
                  : 'text-[var(--muted)] hover:text-[var(--ink)]'
              )}
            >
              信任 / 拉黑店铺 ({shopList.length})
            </button>
          </div>
          {tab === 'watch' && watchRules.length > 0 && (
            <Button size="xs" variant="outline" onClick={onRunWatchNow}>
              <Bell className="h-3 w-3" />
              立即检测一次
            </Button>
          )}
        </div>

        {tab === 'watch' ? (
          <div className="space-y-3">
            {/* 新增盯盘表单 */}
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3 space-y-2.5">
              <div className="grid grid-cols-12 gap-2">
                <input
                  value={kw}
                  onChange={(e) => setKw(e.target.value)}
                  placeholder="关键词：team / claude / gemini…"
                  className="col-span-5 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2.5 text-[12.5px] outline-none focus:border-[var(--accent)]"
                />
                <div className="col-span-3 flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2 h-8 text-[12.5px]">
                  <span className="text-[var(--muted)]">≤¥</span>
                  <input
                    type="number"
                    min={1}
                    value={maxPrice}
                    onChange={(e) => setMaxPrice(e.target.value)}
                    className="w-full bg-transparent outline-none tabular-nums"
                  />
                </div>
                <select
                  value={tier}
                  onChange={(e) => setTier(e.target.value)}
                  className="col-span-2 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2 text-[12px] outline-none"
                >
                  <option value="0">任意倍率</option>
                  <option value="2">2x</option>
                  <option value="5">5x</option>
                  <option value="10">10x</option>
                  <option value="20">20x</option>
                </select>
                <Button size="sm" className="col-span-2 h-8" onClick={addRule}>
                  <Plus className="h-3.5 w-3.5" />
                  添加
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-[12px] text-[var(--muted)]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <Switch checked={dropProxy} onCheckedChange={setDropProxy} />
                  <span>排除仅反代</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <Switch checked={onlyWarranty} onCheckedChange={setOnlyWarranty} />
                  <span>仅看带质保</span>
                </label>
              </div>
            </div>

            {/* 规则列表 */}
            {watchRules.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border)] py-8 text-center text-[12.5px] text-[var(--muted)]">
                尚未添加盯盘规则；加一条心理价（如 <strong className="text-[var(--ink)]">team 10x ≤ ¥35</strong>），降价自动通知您
              </div>
            ) : (
              <div className="space-y-2">
                {watchRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-[13px]">「{rule.query}」</span>
                        <Badge variant="emerald">≤ ¥{fmtPrice(rule.maxPrice)}</Badge>
                        {rule.tier ? <Badge variant="teal">{rule.tier}x</Badge> : null}
                        {rule.dropProxy && <Badge variant="outline">排仅反代</Badge>}
                        {rule.onlyWarranty && <Badge variant="outline">需质保</Badge>}
                      </div>
                      {rule.lastTriggeredPrice !== undefined && rule.lastTriggeredUrl ? (
                        <button
                          type="button"
                          onClick={() => onOpenExternal(rule.lastTriggeredUrl!)}
                          className="inline-flex items-center gap-1 text-[11.5px] text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer max-w-full"
                        >
                          <span className="truncate">
                            已命中 ¥{fmtPrice(rule.lastTriggeredPrice)} · {rule.lastTriggeredTitle}
                          </span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </button>
                      ) : (
                        <div className="text-[11px] text-[var(--muted)]">静默盯盘中，等待低于目标价的在售现货</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Switch
                        checked={rule.enabled}
                        onCheckedChange={(v) =>
                          onSaveWatchRules(
                            watchRules.map((r) => (r.id === rule.id ? { ...r, enabled: v } : r))
                          )
                        }
                      />
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-[var(--muted)] hover:text-rose-500"
                        onClick={() => onSaveWatchRules(watchRules.filter((r) => r.id !== rule.id))}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : shopList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] py-8 text-center text-[12.5px] text-[var(--muted)]">
            还没有标记过任何店铺；把鼠标移到商品列表的「店铺」列，一键标「信任」或「拉黑」并写备注
          </div>
        ) : (
          <div className="space-y-2">
            {shopList.map((rec) => (
              <div
                key={rec.key}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    {rec.status === 'trusted' ? (
                      <Badge variant="emerald">
                        <ShieldCheck className="h-3 w-3" />
                        信任置顶
                      </Badge>
                    ) : (
                      <Badge variant="rose">
                        <Ban className="h-3 w-3" />
                        已拉黑屏蔽
                      </Badge>
                    )}
                    <span className="font-semibold text-[13px] truncate">{rec.shopName}</span>
                  </div>
                  <input
                    value={rec.note || ''}
                    onChange={(e) => {
                      const next = {
                        ...shopTrust,
                        [rec.key]: { ...rec, note: e.target.value, updatedAt: Date.now() },
                      };
                      onSaveShopTrust(next);
                    }}
                    placeholder="添加踩坑或回购备注（自动保存）…"
                    className="h-7 w-full rounded-md border border-[var(--border)] bg-[var(--surface-solid)] px-2 text-[11.5px] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      const nextStatus = rec.status === 'trusted' ? 'blocked' : 'trusted';
                      onSaveShopTrust({
                        ...shopTrust,
                        [rec.key]: { ...rec, status: nextStatus, updatedAt: Date.now() },
                      });
                    }}
                  >
                    改为{rec.status === 'trusted' ? '拉黑' : '信任'}
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-[var(--muted)] hover:text-rose-500"
                    onClick={() => {
                      const next = { ...shopTrust };
                      delete next[rec.key];
                      onSaveShopTrust(next);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
