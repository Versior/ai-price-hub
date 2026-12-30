import { ShieldCheck, ShieldAlert, Trash2, Clock, Lock } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  Button,
  Badge,
} from '@/components/ui/primitives';
import type { ShieldStatus } from '@/types';

interface ShieldDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shield: ShieldStatus | null;
  onClearCache: () => void;
}

export function ShieldDialog({
  open,
  onOpenChange,
  shield,
  onClearCache,
}: ShieldDialogProps) {
  const aggList = Object.entries(shield?.agg_cooldown || {});
  const wafList = Object.entries(shield?.shop_waf || {});
  const hostList = Object.entries(shield?.shop_hosts || {});
  const rules = shield?.rules;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {wafList.length > 0 ? (
              <ShieldAlert className="h-5 w-5 text-amber-500" />
            ) : (
              <ShieldCheck className="h-5 w-5 text-[var(--accent)]" />
            )}
            防封 IP 安全护盾
          </DialogTitle>
          <DialogDescription>
            所有列表检索只访问聚合站；单条「核实实价」通过真实 Safari 内核精简加载，并强制经过五重频率与熔断保护，避免触发店铺 WAF 拉黑 IP。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* 五重规则概览 */}
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[12px]">
            <div className="flex items-center justify-between">
              <span className="text-[var(--muted)]">单条串行间隔</span>
              <span className="font-medium">同域 ≥ {rules?.same_host_gap_sec ?? 8}s / 全局 ≥ {rules?.global_gap_sec ?? 3}s</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--muted)]">单域安全配额</span>
              <span className="font-medium">{rules?.max_per_10m ?? 5} 次/10分 · {rules?.max_per_1h ?? 15} 次/时</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--muted)]">本地实价缓存</span>
              <span className="font-medium">{rules?.cache_ttl_min ?? 30} 分钟（重启保留）</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--muted)]">WAF 零容忍熔断</span>
              <span className="font-medium">403/428/429/520 → 停 {rules?.waf_cooldown_min ?? 60} 分</span>
            </div>
          </div>

          {/* 店铺风控熔断状态 */}
          {wafList.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-rose-600 dark:text-rose-400">
                <Lock className="h-3.5 w-3.5" />
                正在熔断保护中的店铺域名（绝不重试）
              </div>
              <div className="space-y-1.5">
                {wafList.map(([host, secs]) => (
                  <div
                    key={host}
                    className="flex items-center justify-between rounded-lg border border-rose-500/25 bg-rose-500/8 px-3 py-2 text-[12.5px]"
                  >
                    <span className="font-mono">{host}</span>
                    <Badge variant="rose">剩余约 {Math.max(1, Math.ceil(secs / 60))} 分钟</Badge>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 聚合站冷却状态 */}
          {aggList.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-600 dark:text-amber-400">
                <Clock className="h-3.5 w-3.5" />
                聚合站冷却中
              </div>
              <div className="flex flex-wrap gap-1.5">
                {aggList.map(([host, secs]) => (
                  <Badge key={host} variant="amber">
                    {host} · 约 {Math.max(1, Math.ceil(secs / 60))} 分钟
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* 已核店铺配额记录 */}
          <div className="space-y-1.5">
            <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">
              近 1 小时单条实价核验配额使用
            </div>
            {hostList.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--border)] px-3 py-3 text-center text-[12px] text-[var(--muted)]">
                暂无店铺核验请求，IP 处于完全静默安全状态
              </div>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {hostList.map(([host, q]) => {
                  const pct = Math.min(100, Math.round((q.used_10m / Math.max(1, q.limit_10m)) * 100));
                  return (
                    <div
                      key={host}
                      className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-[12px]"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-mono text-[var(--ink)]">{host}</span>
                        <span className="text-[var(--muted)] tabular-nums">
                          10分 {q.used_10m}/{q.limit_10m} · 1时 {q.used_1h}/{q.limit_1h}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-400/20">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct >= 100 ? 'bg-rose-500' : pct >= 60 ? 'bg-amber-500' : 'bg-[var(--accent)]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 实价缓存清理 */}
          <div className="flex items-center justify-between border-t border-[var(--border)] pt-3">
            <div className="text-[12px] text-[var(--muted)]">
              已缓存实价 <strong className="text-[var(--ink)]">{shield?.verify_cache_count ?? 0}</strong> 条
              <span className="ml-1.5 opacity-80">（清缓存不会重置防封冷却）</span>
            </div>
            <Button
              variant="outline"
              size="xs"
              onClick={onClearCache}
              disabled={(shield?.verify_cache_count ?? 0) === 0}
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空实价缓存
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
