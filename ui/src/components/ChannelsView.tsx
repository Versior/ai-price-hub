import * as React from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Badge, Button, Switch } from '@/components/ui/primitives';
import { LiquidSegmented } from '@/components/ui/LiquidSegmented';
import { openExternalURL } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import type { RelayChannel, SupplierChannel, TgPreviewResult } from '@/types';

interface ChannelsViewProps {
  mode: 'tg' | 'relays';
  loading: boolean;
  suppliers: SupplierChannel[];
  relays: RelayChannel[];
  tgPreviews: Record<string, TgPreviewResult>;
  checkingTgUrl: string | null;
  onRefresh: () => void;
  onVerifyTg: (url: string) => void;
}

const TG_FILTERS = ['全部渠道', 'TG 频道', 'TG 机器人', '供货站'];

export function ChannelsView({
  mode,
  loading,
  suppliers,
  relays,
  tgPreviews,
  checkingTgUrl,
  onRefresh,
  onVerifyTg,
}: ChannelsViewProps) {
  const [kw, setKw] = React.useState('');
  const [tgTypeIdx, setTgTypeIdx] = React.useState(0);
  const [openRegOnly, setOpenRegOnly] = React.useState(false);

  const filteredSuppliers = React.useMemo(() => {
    const q = kw.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (tgTypeIdx === 1 && s.platform !== 'tg_channel') return false;
      if (tgTypeIdx === 2 && s.platform !== 'tg_bot') return false;
      if (tgTypeIdx === 3 && (s.platform === 'tg_channel' || s.platform === 'tg_bot')) return false;
      if (q) {
        const hay = `${s.name} ${s.url} ${(s.tags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [suppliers, kw, tgTypeIdx]);

  const filteredRelays = React.useMemo(() => {
    const q = kw.trim().toLowerCase();
    return relays.filter((r) => {
      if (openRegOnly && !r.register_enabled) return false;
      if (q) {
        const hay = `${r.name} ${r.url} ${r.system} ${(r.tags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [relays, kw, openRegOnly]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* 顶部工具栏 */}
      <div className="bento-card shrink-0 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center gap-3">
        {mode === 'tg' ? (
          <LiquidSegmented
            options={TG_FILTERS}
            value={tgTypeIdx}
            onChange={setTgTypeIdx}
            aria-label="渠道类型筛选"
          />
        ) : (
          <label className="inline-flex items-center gap-2 text-[12.5px] cursor-pointer select-none">
            <Switch checked={openRegOnly} onCheckedChange={setOpenRegOnly} />
            <span>仅看开放注册</span>
          </label>
        )}

        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
          <input
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            placeholder={mode === 'tg' ? '筛选频道名、标签或链接…' : '筛选中转站名、域名或系统…'}
            className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] pl-8 pr-2.5 text-[12.5px] outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="ml-auto flex items-center gap-2 text-[12px] text-[var(--muted)]">
          <span>
            共 <strong className="text-[var(--ink)]">{mode === 'tg' ? filteredSuppliers.length : filteredRelays.length}</strong> 个已验证存活渠道
          </span>
          <Button size="xs" variant="outline" onClick={onRefresh} disabled={loading}>
            <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} />
            刷新
          </Button>
        </div>
      </div>

      {/* 列表容器 */}
      <div className="table-shell min-h-0 flex-1 overflow-y-auto rounded-2xl p-3">
        {loading ? (
          <div className="flex h-48 items-center justify-center gap-2 text-[var(--muted)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
            正在拉取公开渠道目录…
          </div>
        ) : mode === 'tg' ? (
          filteredSuppliers.length === 0 ? (
            <div className="py-16 text-center text-[var(--muted)]">没有匹配的 TG 或供货渠道</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {filteredSuppliers.map((s) => {
                const isTg = s.platform === 'tg_channel';
                const isBot = s.platform === 'tg_bot';
                const prev = tgPreviews[s.url];
                const checking = checkingTgUrl === s.url;
                return (
                  <div
                    key={s.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3 transition-colors hover:border-[var(--accent)]/40 flex flex-col gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {isTg ? (
                            <Send className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                          ) : isBot ? (
                            <Bot className="h-3.5 w-3.5 text-violet-500 shrink-0" />
                          ) : (
                            <Globe className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
                          )}
                          <span className="font-semibold text-[13.5px] truncate">{s.name || s.hostname}</span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] truncate">
                          {s.url}
                        </div>
                      </div>
                      <Badge variant={isTg ? 'sky' : isBot ? 'violet' : 'teal'}>
                        30日提及 {s.mentions_30d}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {(s.tags || []).slice(0, 5).map((t) => (
                        <Badge key={t} variant="outline" className="text-[10.5px]">
                          {t}
                        </Badge>
                      ))}
                      {s.last_seen && (
                        <span className="ml-auto text-[11px] text-[var(--muted)] tabular-nums">
                          活跃 {s.last_seen.slice(5, 16)}
                        </span>
                      )}
                    </div>

                    {/* 公开 TG 频道真实性预览结果 */}
                    {prev && (
                      <div
                        className={cn(
                          'rounded-lg border px-2.5 py-2 text-[11.5px] space-y-1',
                          prev.ok
                            ? 'border-emerald-500/25 bg-emerald-500/8'
                            : 'border-rose-500/25 bg-rose-500/8 text-rose-700 dark:text-rose-300'
                        )}
                      >
                        {prev.ok ? (
                          <>
                            <div className="flex items-center justify-between font-medium text-emerald-700 dark:text-emerald-300">
                              <span className="inline-flex items-center gap-1">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                公开频道真实存活{prev.title ? `：${prev.title}` : ''}
                              </span>
                              {prev.subscribers && <span>{prev.subscribers} 订阅</span>}
                            </div>
                            {(prev.recent_messages || []).map((msg, i) => (
                              <p key={i} className="text-[var(--ink-secondary)] line-clamp-2 leading-snug">
                                • {msg}
                              </p>
                            ))}
                          </>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <XCircle className="h-3.5 w-3.5 shrink-0" />
                            {prev.error || '未能验证该频道公开状态'}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="mt-auto flex items-center justify-end gap-1.5 pt-1">
                      {isTg && (
                        <Button
                          size="xs"
                          variant={prev?.ok ? 'subtle' : 'outline'}
                          disabled={checking}
                          onClick={() => onVerifyTg(s.url)}
                        >
                          {checking ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" />
                              验真伪…
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="h-3 w-3" />
                              {prev?.ok ? '再次预览动态' : '验真伪 / 看动态'}
                            </>
                          )}
                        </Button>
                      )}
                      <Button size="xs" variant="outline" onClick={() => openExternalURL(s.url)}>
                        <ExternalLink className="h-3 w-3" />
                        打开渠道
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : filteredRelays.length === 0 ? (
          <div className="py-16 text-center text-[var(--muted)]">没有匹配的在线中转站</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {filteredRelays.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3 transition-colors hover:border-[var(--accent)]/40 flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                      <span className="font-semibold text-[13.5px] truncate">{r.name || r.hostname}</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[var(--muted)] truncate">
                      {r.url}
                    </div>
                  </div>
                  <Badge variant="emerald" className="tabular-nums">
                    {r.uptime_30d.toFixed(1)}%
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                  {r.system && <Badge variant="teal">{r.system}</Badge>}
                  <Badge variant="outline" className="tabular-nums">
                    <Activity className="h-3 w-3" />
                    {r.latency_ms}ms
                  </Badge>
                  {r.register_enabled && <Badge variant="sky">开放注册</Badge>}
                </div>

                <div className="mt-auto flex justify-end pt-1">
                  <Button size="xs" variant="outline" onClick={() => openExternalURL(r.url)}>
                    <ExternalLink className="h-3 w-3" />
                    访问中转站
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
