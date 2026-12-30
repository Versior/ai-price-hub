import * as React from 'react';
import { Settings2, Globe, Shield, Database, RotateCcw, Plus, X, Trash2 } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@/components/ui/primitives';
import { DEFAULT_SETTINGS } from '@/lib/storage';
import { openExternalURL } from '@/lib/bridge';
import type { AppSettings, DensityMode, SortMode, ThemeMode } from '@/types';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  historyCount: number;
  favoriteCount: number;
  onClearHistory: () => void;
  onClearFavorites: () => void;
}

const SOURCE_LABELS: Array<{ key: keyof AppSettings['sources']; name: string; desc: string }> = [
  { key: 'ldxp', name: 'ldxp', desc: '链动小铺聚合接口（商品全、带 staleDays/TG）' },
  { key: 'lowb', name: 'lowb', desc: 'Lowb.cc 行情公开接口（11万+ 商品库，自动过滤非在售）' },
  { key: 'priceai', name: 'priceai', desc: 'Price Radar 公开快照（刷新极快，5分钟复用）' },
  { key: 'shuka', name: 'shuka', desc: '数卡星球公开精选现货 JSON（带质保天数，5分钟复用）' },
  { key: 'cardnav', name: 'cardnav', desc: 'CardNav 市场（限流较严，遇验证自动冷却）' },
  { key: 'aiprobe', name: 'aiprobe', desc: 'AIProbe 目录接口' },
  { key: 'business', name: 'business', desc: 'Business 专属通道（3分钟复用缓存）' },
];

export function SettingsDialog({
  open,
  onOpenChange,
  settings,
  onSave,
  historyCount,
  favoriteCount,
  onClearHistory,
  onClearFavorites,
}: SettingsDialogProps) {
  const [draft, setDraft] = React.useState<AppSettings>(settings);
  const [newKw, setNewKw] = React.useState('');

  React.useEffect(() => {
    if (open) setDraft(settings);
  }, [open, settings]);

  const addQuickQuery = () => {
    const kw = newKw.trim();
    if (!kw || draft.quickQueries.includes(kw)) return;
    setDraft((d) => ({ ...d, quickQueries: [...d.quickQueries, kw] }));
    setNewKw('');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(620px,94vw)] max-h-[86vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings2 className="h-5 w-5 text-[var(--accent)]" />
            偏好设置与抓取策略
          </DialogTitle>
          <DialogDescription>
            所有配置本地持久化并实时热同步至原生后端；防封间隔设有安全下限以保护 IP。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 text-[12.5px]">
          {/* 1. 界面与默认行为 */}
          <section className="space-y-2.5">
            <div className="text-[12px] font-semibold text-[var(--ink-secondary)]">常规与显示</div>
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
              <label className="space-y-1">
                <span className="text-[11.5px] text-[var(--muted)]">启动默认关键词</span>
                <input
                  value={draft.defaultQuery}
                  onChange={(e) => setDraft({ ...draft, defaultQuery: e.target.value })}
                  className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2.5 outline-none focus:border-[var(--accent)]"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11.5px] text-[var(--muted)]">默认最低价格 (¥)</span>
                <input
                  type="number"
                  min={0}
                  value={draft.defaultMinPrice}
                  onChange={(e) => setDraft({ ...draft, defaultMinPrice: e.target.value })}
                  className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2.5 outline-none focus:border-[var(--accent)]"
                />
              </label>

              <div className="space-y-1">
                <span className="text-[11.5px] text-[var(--muted)]">主题外观</span>
                <Select
                  value={draft.theme}
                  onValueChange={(v) => setDraft({ ...draft, theme: v as ThemeMode })}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="system">跟随系统</SelectItem>
                    <SelectItem value="light">浅色模式</SelectItem>
                    <SelectItem value="dark">深色模式</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <span className="text-[11.5px] text-[var(--muted)]">列表密度</span>
                <Select
                  value={draft.density}
                  onValueChange={(v) => setDraft({ ...draft, density: v as DensityMode })}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="comfortable">舒适（默认）</SelectItem>
                    <SelectItem value="compact">紧凑（同屏更多行）</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1 col-span-2">
                <span className="text-[11.5px] text-[var(--muted)]">默认排序方式</span>
                <Select
                  value={draft.defaultSort}
                  onValueChange={(v) => setDraft({ ...draft, defaultSort: v as SortMode })}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="price">有效价从低到高</SelectItem>
                    <SelectItem value="new">最新采集优先</SelectItem>
                    <SelectItem value="stock">库存多的优先</SelectItem>
                    <SelectItem value="verified">已核实实价优先</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* 常用词管理 */}
              <div className="col-span-2 space-y-1.5 pt-1">
                <span className="text-[11.5px] text-[var(--muted)]">自定义快捷常用词</span>
                <div className="flex flex-wrap gap-1.5">
                  {draft.quickQueries.map((kw) => (
                    <span
                      key={kw}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-solid)] px-2.5 py-0.5 text-[11.5px]"
                    >
                      {kw}
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            quickQueries: d.quickQueries.filter((x) => x !== kw),
                          }))
                        }
                        className="text-[var(--muted)] hover:text-rose-500 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-1.5 pt-1">
                  <input
                    value={newKw}
                    onChange={(e) => setNewKw(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && addQuickQuery()}
                    placeholder="添加快捷关键词，如 cursor / api…"
                    className="h-7 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2.5 text-[12px] outline-none focus:border-[var(--accent)]"
                  />
                  <Button size="xs" variant="outline" onClick={addQuickQuery}>
                    <Plus className="h-3 w-3" />
                    添加
                  </Button>
                </div>
              </div>
            </div>
          </section>

          {/* 2. 数据源与翻页深度 */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-secondary)]">
              <Database className="h-3.5 w-3.5 text-[var(--accent)]" />
              数据源开关与翻页深度
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 space-y-2.5">
              {SOURCE_LABELS.map((src) => (
                <div key={src.key} className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium font-mono text-[12px]">{src.name}</div>
                    <div className="text-[11px] text-[var(--muted)]">{src.desc}</div>
                  </div>
                  <Switch
                    checked={draft.sources[src.key]}
                    onCheckedChange={(v) =>
                      setDraft((d) => ({ ...d, sources: { ...d.sources, [src.key]: v } }))
                    }
                  />
                </div>
              ))}
              <div className="flex items-center justify-between border-t border-[var(--border)] pt-2.5">
                <div>
                  <div className="font-medium">每源最大翻页数</div>
                  <div className="text-[11px] text-[var(--muted)]">
                    建议 2–3 页；页数越高耗时越长、触发限流概率越高
                  </div>
                </div>
                <Select
                  value={String(draft.maxPages)}
                  onValueChange={(v) => setDraft({ ...draft, maxPages: Number(v) })}
                >
                  <SelectTrigger className="w-24">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n} 页
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </section>

          {/* 3. 网络代理与防封策略 */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-secondary)]">
              <Globe className="h-3.5 w-3.5 text-[var(--accent)]" />
              代理与防封 IP 策略
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 space-y-3">
              <div className="grid grid-cols-3 gap-2 items-center">
                <span className="text-[12px]">网络代理</span>
                <div className="col-span-2 flex gap-2">
                  <Select
                    value={draft.proxyMode}
                    onValueChange={(v) =>
                      setDraft({ ...draft, proxyMode: v as 'system' | 'custom' })
                    }
                  >
                    <SelectTrigger className="w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="system">跟随系统代理</SelectItem>
                      <SelectItem value="custom">自定义 HTTP 代理</SelectItem>
                    </SelectContent>
                  </Select>
                  {draft.proxyMode === 'custom' && (
                    <input
                      value={draft.proxyUrl}
                      onChange={(e) => setDraft({ ...draft, proxyUrl: e.target.value })}
                      placeholder="http://127.0.0.1:7897"
                      className="h-8 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2.5 font-mono text-[12px] outline-none focus:border-[var(--accent)]"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 border-t border-[var(--border)] pt-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--muted)] flex items-center gap-1">
                    <Shield className="h-3 w-3" /> 同域间隔 (≥6s)
                  </span>
                  <input
                    type="number"
                    min={6}
                    max={30}
                    value={draft.verifyGapSec}
                    onChange={(e) =>
                      setDraft({ ...draft, verifyGapSec: Math.max(6, Number(e.target.value) || 8) })
                    }
                    className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2.5 tabular-nums outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--muted)]">10分钟配额 (1–6)</span>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    value={draft.verifyMaxPer10m}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        verifyMaxPer10m: Math.min(6, Math.max(1, Number(e.target.value) || 5)),
                      })
                    }
                    className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2.5 tabular-nums outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--muted)]">实价缓存 (分钟)</span>
                  <input
                    type="number"
                    min={10}
                    max={120}
                    value={draft.verifyCacheMin}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        verifyCacheMin: Math.min(120, Math.max(10, Number(e.target.value) || 30)),
                      })
                    }
                    className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2.5 tabular-nums outline-none"
                  />
                </label>
              </div>
            </div>
          </section>

          {/* 4. 本地数据管理 */}
          <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
            <div className="text-[11.5px] text-[var(--muted)]">
              已追踪 <strong className="text-[var(--ink)]">{historyCount}</strong> 条价格走势 ·
              收藏 <strong className="text-[var(--ink)]">{favoriteCount}</strong> 条商品
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="outline"
                onClick={onClearHistory}
                disabled={historyCount === 0}
              >
                <Trash2 className="h-3 w-3" />
                清走势
              </Button>
              <Button
                size="xs"
                variant="outline"
                onClick={onClearFavorites}
                disabled={favoriteCount === 0}
              >
                <Trash2 className="h-3 w-3" />
                清收藏
              </Button>
            </div>
          </section>

          {/* 5. 关于与开源项目 */}
          <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-[11.5px] text-[var(--muted)]">
            <span>AI Price Hub v4.0 · 作者 Versior · MIT License</span>
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="outline"
                onClick={() => openExternalURL('https://axoxe.com/')}
              >
                <Globe className="h-3 w-3" />
                axoxe.com
              </Button>
              <Button
                size="xs"
                variant="outline"
                onClick={() => openExternalURL('https://github.com/Versior/ai-price-hub')}
              >
                GitHub 仓库
              </Button>
            </div>
          </section>

          {/* 底部按钮 */}
          <div className="flex items-center justify-between border-t border-[var(--border)] pt-3">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setDraft(DEFAULT_SETTINGS)}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              恢复默认
            </Button>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  onSave(draft);
                  onOpenChange(false);
                }}
              >
                保存并生效
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
