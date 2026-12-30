import * as React from 'react';
import {
  Download,
  FileText,
  Moon,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Star,
  Sun,
} from 'lucide-react';
import { Dialog, DialogContent } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';

export interface CommandAction {
  id: string;
  label: string;
  hint?: string;
  group: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  quickQueries: string[];
  onSelectQuery: (q: string) => void;
  onForceRefresh: () => void;
  onOpenSettings: () => void;
  onOpenShield: () => void;
  onToggleFavoritesOnly: () => void;
  onExportCSV: () => void;
  onCopyMarkdown: () => void;
  onSetTheme: (t: 'light' | 'dark' | 'system') => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  quickQueries,
  onSelectQuery,
  onForceRefresh,
  onOpenSettings,
  onOpenShield,
  onToggleFavoritesOnly,
  onExportCSV,
  onCopyMarkdown,
  onSetTheme,
}: CommandPaletteProps) {
  const [filter, setFilter] = React.useState('');
  const [activeIdx, setActiveIdx] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open) {
      setFilter('');
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const actions = React.useMemo<CommandAction[]>(() => {
    const base: CommandAction[] = [
      {
        id: 'refresh',
        label: '跳过缓存强制刷新当前搜索',
        hint: '⌘R',
        group: '常用操作',
        icon: <RefreshCw className="h-4 w-4" />,
        run: onForceRefresh,
      },
      {
        id: 'favs',
        label: '切换「仅看收藏夹」视图',
        group: '常用操作',
        icon: <Star className="h-4 w-4" />,
        run: onToggleFavoritesOnly,
      },
      {
        id: 'shield',
        label: '打开防封 IP 安全护盾面板',
        group: '常用操作',
        icon: <ShieldCheck className="h-4 w-4" />,
        run: onOpenShield,
      },
      {
        id: 'settings',
        label: '打开偏好设置（数据源 / 代理 / 防封配额）',
        hint: '⌘,',
        group: '常用操作',
        icon: <Settings2 className="h-4 w-4" />,
        run: onOpenSettings,
      },
      {
        id: 'csv',
        label: '导出当前筛选结果为 CSV 表格',
        group: '导出',
        icon: <Download className="h-4 w-4" />,
        run: onExportCSV,
      },
      {
        id: 'md',
        label: '复制前 30 条结果为 Markdown 比价表',
        group: '导出',
        icon: <FileText className="h-4 w-4" />,
        run: onCopyMarkdown,
      },
      {
        id: 'light',
        label: '切换为浅色主题',
        group: '外观',
        icon: <Sun className="h-4 w-4" />,
        run: () => onSetTheme('light'),
      },
      {
        id: 'dark',
        label: '切换为深色主题',
        group: '外观',
        icon: <Moon className="h-4 w-4" />,
        run: () => onSetTheme('dark'),
      },
      ...quickQueries.map((kw) => ({
        id: `q-${kw}`,
        label: `快速搜索「${kw}」`,
        group: '快捷搜索',
        icon: <Search className="h-4 w-4" />,
        run: () => onSelectQuery(kw),
      })),
    ];

    const f = filter.trim().toLowerCase();
    if (!f) return base;
    return base.filter(
      (a) => a.label.toLowerCase().includes(f) || a.group.toLowerCase().includes(f)
    );
  }, [
    filter,
    quickQueries,
    onSelectQuery,
    onForceRefresh,
    onOpenSettings,
    onOpenShield,
    onToggleFavoritesOnly,
    onExportCSV,
    onCopyMarkdown,
    onSetTheme,
  ]);

  const execute = (act?: CommandAction) => {
    if (!act) return;
    onOpenChange(false);
    act.run();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 overflow-hidden w-[min(520px,92vw)]">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
          <Search className="h-4 w-4 text-[var(--muted)]" />
          <input
            ref={inputRef}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(actions.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(actions[activeIdx]);
              }
            }}
            placeholder="输入命令或快捷搜索词…"
            className="flex-1 bg-transparent text-[13.5px] outline-none pr-6"
          />
        </div>
        <div className="max-h-72 overflow-y-auto p-1.5">
          {actions.length === 0 ? (
            <div className="py-8 text-center text-[12.5px] text-[var(--muted)]">
              未匹配到命令
            </div>
          ) : (
            actions.map((act, idx) => (
              <button
                key={act.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => execute(act)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors cursor-pointer',
                  idx === activeIdx
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                    : 'text-[var(--ink)] hover:bg-[var(--surface-hover)]'
                )}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <span className="opacity-80">{act.icon}</span>
                  <span className="truncate">{act.label}</span>
                </span>
                <span className="text-[11px] text-[var(--muted)] shrink-0">
                  {act.hint || act.group}
                </span>
              </button>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
