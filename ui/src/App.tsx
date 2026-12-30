import * as React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Toaster, toast } from 'sonner';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUpRight,
  CheckCircle2,
  Command,
  Download,
  Layers,
  Loader2,
  Moon,
  Monitor,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Sun,
  Tag,
  X,
} from 'lucide-react';
import appIconUrl from '@/assets/app-icon.png';
import {
  Badge,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/primitives';
import { LiquidSegmented } from '@/components/ui/LiquidSegmented';
import { NumberTicker, ShimmerTable } from '@/components/magic/Accents';
import { OFFER_GRID_COLS, OfferRow } from '@/components/OfferRow';
import { ShieldDialog } from '@/components/ShieldDialog';
import { SettingsDialog } from '@/components/SettingsDialog';
import { CommandPalette } from '@/components/CommandPalette';
import { ChannelsView } from '@/components/ChannelsView';
import { MarketTrendsView } from '@/components/MarketTrendsView';
import { HomeMarketPulse } from '@/components/HomeMarketPulse';
import {
  MOD_KEY,
  invokeApplySettings,
  invokeChannels,
  invokeClearVerifyCache,
  invokeGetShield,
  invokeSearch,
  invokeTgPreview,
  invokeVerify,
  isMacNative,
  openExternalURL,
} from '@/lib/bridge';
import {
  clearPriceHistory,
  exportAsCSV,
  formatMarkdownTable,
  loadFavorites,
  loadPriceHistory,
  loadSearchHistory,
  loadSettings,
  pushSearchHistory,
  recordPricePoints,
  saveFavorites,
  saveSettings,
} from '@/lib/storage';
import {
  cn,
  effectivePrice,
  effectiveStock,
  fmtMs,
  getFreshness,
  hostFromURL,
  isTgOffer,
  sourceDisplayName,
} from '@/lib/utils';
import type {
  AppSettings,
  BridgePayload,
  ChannelsPayload,
  FavoriteRecord,
  OfferItem,
  PricePoint,
  RelayChannel,
  ShieldStatus,
  SortMode,
  SourceStatus,
  SupplierChannel,
  TgPreviewResult,
  ThemeMode,
  VerifyResult,
} from '@/types';

const KNOWN_TIERS = [1, 2, 3, 5, 10, 20] as const;
const SOURCE_ORDER = ['ldxp', 'lowb', 'shuka', 'priceai', 'cardnav', 'aiprobe', 'business'];
const CHANNEL_FILTER_KEYS = ['ldxp', 'tg', 'lowb', 'shuka', 'priceai', 'cardnav', 'aiprobe'] as const;
const VIEW_TABS = ['卡网比价', '行情趋势', 'TG / 货源', 'API 中转'];

export default function App() {
  const [settings, setSettings] = React.useState<AppSettings>(() => loadSettings());
  const [favorites, setFavorites] = React.useState<Record<string, FavoriteRecord>>(() =>
    loadFavorites()
  );
  const [priceHistory, setPriceHistory] = React.useState<Record<string, PricePoint[]>>(() =>
    loadPriceHistory()
  );
  const [searchHistory, setSearchHistory] = React.useState<string[]>(() => loadSearchHistory());

  const [query, setQuery] = React.useState(() => loadSettings().defaultQuery || 'team');
  const [committedQuery, setCommittedQuery] = React.useState(
    () => loadSettings().defaultQuery || 'team'
  );
  const [items, setItems] = React.useState<OfferItem[]>([]);
  const [statusMap, setStatusMap] = React.useState<Record<string, SourceStatus>>({});
  const [fetchedAt, setFetchedAt] = React.useState('');
  const [fromCache, setFromCache] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [forceLoading, setForceLoading] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState('');
  const [shield, setShield] = React.useState<ShieldStatus | null>(null);
  const [verifyingUrl, setVerifyingUrl] = React.useState<string | null>(null);

  // 弹窗状态
  const [shieldOpen, setShieldOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);

  // 视图与多渠道状态
  const [viewIdx, setViewIdx] = React.useState(0);
  const [suppliers, setSuppliers] = React.useState<SupplierChannel[]>([]);
  const [relays, setRelays] = React.useState<RelayChannel[]>([]);
  const [channelsLoading, setChannelsLoading] = React.useState(false);
  const [tgPreviews, setTgPreviews] = React.useState<Record<string, TgPreviewResult>>({});
  const [checkingTgUrl, setCheckingTgUrl] = React.useState<string | null>(null);

  // 筛选状态（即时响应控件，列表通过 useDeferredValue 异步平滑刷新）
  // tierFilter: 0 = 全部, >0 = 具体倍率(1/2/3/5/10/20), -1 = 仅无倍率常规商品
  const [tierFilter, setTierFilter] = React.useState(0);
  const [sourceFilter, setSourceFilter] = React.useState('');
  const [onlyStock, setOnlyStock] = React.useState(true);
  const [businessOnly, setBusinessOnly] = React.useState(false);
  const [dropWeb, setDropWeb] = React.useState(true);
  const [dropSuspect, setDropSuspect] = React.useState(true);
  const [onlyLong, setOnlyLong] = React.useState(false);
  const [onlyFresh, setOnlyFresh] = React.useState(false);
  const [onlyFavorites, setOnlyFavorites] = React.useState(false);
  const [hideGone, setHideGone] = React.useState(true);
  const [pmin, setPmin] = React.useState(() => loadSettings().defaultMinPrice);
  const [pmax, setPmax] = React.useState('');
  const [subQuery, setSubQuery] = React.useState('');
  const [sortMode, setSortMode] = React.useState<SortMode>(() => loadSettings().defaultSort);
  const [nowSec, setNowSec] = React.useState(() => Math.floor(Date.now() / 1000));

  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const subInputRef = React.useRef<HTMLInputElement>(null);
  const scrollParentRef = React.useRef<HTMLDivElement>(null);
  const lastQueryRef = React.useRef('');
  const inFlightRef = React.useRef(false);

  // 同步主题
  React.useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && mq.matches);
      document.documentElement.classList.toggle('dark', dark);
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [settings.theme]);

  // 定时刷新相对时间
  React.useEffect(() => {
    const id = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 30000);
    return () => window.clearInterval(id);
  }, []);

  const searchSeqRef = React.useRef(0);

  const applySearchPayload = React.useCallback((payload: BridgePayload) => {
    inFlightRef.current = false;
    setLoading(false);
    setForceLoading(false);
    setErrorMsg('');
    const list = Array.isArray(payload.items) ? payload.items : [];
    setItems(list);
    setStatusMap(payload.status || {});
    setFetchedAt(payload.fetched_at || '');
    setFromCache(!!payload.cached);
    if (payload.shield) setShield(payload.shield);
    setNowSec(Math.floor(Date.now() / 1000));
    setTierFilter(0);
    setSourceFilter((prev) => {
      if (!prev) return '';
      if (prev === 'tg') return list.some((r) => isTgOffer(r)) ? prev : '';
      return list.some((r) => r.source === prev || (r.sources || []).includes(prev)) ? prev : '';
    });
    setPriceHistory((prev) => recordPricePoints(prev, list));
    scrollParentRef.current?.scrollTo({ top: 0 });
    document.body.dataset.ready = '1';
  }, []);

  const triggerSearch = React.useCallback(
    (qRaw: string, force = false) => {
      const q = qRaw.trim();
      if (!q) return;
      if (inFlightRef.current && !force && q === lastQueryRef.current) return;
      lastQueryRef.current = q;
      setCommittedQuery(q);
      inFlightRef.current = true;
      const seq = ++searchSeqRef.current;
      setLoading(true);
      setForceLoading(force);
      setErrorMsg('');
      setSearchHistory(pushSearchHistory(q));
      document.body.dataset.ready = '0';

      invokeSearch(q, force)
        .then((payload) => {
          if (seq !== searchSeqRef.current) return;
          applySearchPayload(payload);
        })
        .catch((e) => {
          if (seq !== searchSeqRef.current) return;
          inFlightRef.current = false;
          setLoading(false);
          setForceLoading(false);
          const msg = e?.message || String(e) || '搜索失败';
          setErrorMsg(msg);
          document.body.dataset.ready = '1';
          toast.error(msg);
        });
    },
    [applySearchPayload]
  );

  // 注册全局快捷桥接（菜单栏 / 快捷键触发）
  React.useEffect(() => {
    window.hubForceRefresh = () => triggerSearch(lastQueryRef.current || settings.defaultQuery, true);
    window.hubSearch = (q: string, force = false) => {
      setViewIdx(0);
      setQuery(q);
      triggerSearch(q, force);
    };
    window.hubOpenSettings = () => setSettingsOpen(true);
    window.hubOpenCommand = () => setCommandOpen(true);
    window.hubSetTheme = (t: ThemeMode) =>
      setSettings((prev) => ({ ...prev, theme: t }));

    invokeApplySettings(settings).then((s) => s && setShield(s)).catch(() => {});
    invokeGetShield().then((s) => s && setShield(s)).catch(() => {});
    triggerSearch(settings.defaultQuery || 'team', false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 全局快捷键
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((v) => !v);
      } else if (mod && e.key === ',') {
        e.preventDefault();
        setSettingsOpen(true);
      } else if (mod && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        triggerSearch(query, true);
      } else if (mod && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        subInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [query, triggerSearch]);

  // 根据当前搜索结果动态生成真实存在的倍率选项（无倍率商品搜索如 gemini 时自动隐藏倍率栏）
  const tierOptions = React.useMemo(() => {
    const present = new Set<number>();
    let hasUntiered = false;
    for (const r of items) {
      if (r.tier > 0) present.add(r.tier);
      else hasUntiered = true;
    }
    if (present.size === 0) return [] as Array<{ label: string; value: number }>;
    const opts: Array<{ label: string; value: number }> = [{ label: '全部', value: 0 }];
    for (const t of KNOWN_TIERS) {
      if (present.has(t)) opts.push({ label: `${t}x`, value: t });
    }
    if (hasUntiered) opts.push({ label: '常规', value: -1 });
    return opts;
  }, [items]);

  const hasBusinessOffers = React.useMemo(() => items.some((r) => Boolean(r.business)), [items]);
  const hasWebOffers = React.useMemo(
    () => items.some((r) => /只能用网页|无法使用\s*codex|不能用\s*codex/i.test(r.title)),
    [items]
  );

  // 使用 useDeferredValue 让滑块/开关 0ms 瞬时动画，过滤与虚拟列表在下一帧无阻塞更新
  const deferredTierFilter = React.useDeferredValue(tierFilter);
  const deferredSource = React.useDeferredValue(sourceFilter);
  const deferredOnlyStock = React.useDeferredValue(onlyStock);
  const deferredBusiness = React.useDeferredValue(businessOnly);
  const deferredDropWeb = React.useDeferredValue(dropWeb);
  const deferredDropSuspect = React.useDeferredValue(dropSuspect);
  const deferredOnlyLong = React.useDeferredValue(onlyLong);
  const deferredOnlyFresh = React.useDeferredValue(onlyFresh);
  const deferredOnlyFavs = React.useDeferredValue(onlyFavorites);
  const deferredHideGone = React.useDeferredValue(hideGone);
  const deferredPmin = React.useDeferredValue(pmin);
  const deferredPmax = React.useDeferredValue(pmax);
  const deferredSub = React.useDeferredValue(subQuery);
  const deferredSort = React.useDeferredValue(sortMode);

  const selectedTier = deferredTierFilter > 0 ? deferredTierFilter : 0;

  // 先按除「渠道」外的全部条件过滤，用于精确统计各渠道实时商品数
  const filteredBase = React.useMemo(() => {
    const lo = parseFloat(deferredPmin);
    const hi = parseFloat(deferredPmax);
    const subTokens = deferredSub.trim().toLowerCase().split(/\s+/).filter(Boolean);

    return items.filter((r) => {
      if (deferredHideGone && r.listed === false) return false;
      if (deferredTierFilter > 0 && r.tier !== deferredTierFilter) return false;
      if (deferredTierFilter === -1 && r.tier !== 0) return false;
      if (deferredOnlyFavs && !favorites[r.url.toLowerCase()]) return false;
      if (deferredOnlyStock && !r.in_stock) return false;
      if (deferredBusiness && hasBusinessOffers && !r.business) return false;
      if (
        deferredDropWeb &&
        hasWebOffers &&
        /只能用网页|无法使用\s*codex|不能用\s*codex/i.test(r.title)
      ) {
        return false;
      }
      if (deferredDropSuspect && r.suspect) return false;
      if (deferredOnlyLong && !/长效|不踢|用到死|非轮转|不拉/.test(r.title)) return false;
      if (deferredOnlyFresh) {
        const f = getFreshness(r, nowSec);
        if (!r.verified && f.level !== 'fresh') return false;
      }
      const p = effectivePrice(r);
      if (!isNaN(lo) && p < lo) return false;
      if (!isNaN(hi) && p > hi) return false;
      if (subTokens.length > 0) {
        const hay = `${r.title} ${r.shop} ${r.category} ${r.shop_host || ''}`.toLowerCase();
        for (const tok of subTokens) {
          if (!hay.includes(tok)) return false;
        }
      }
      return true;
    });
  }, [
    items,
    favorites,
    deferredHideGone,
    deferredTierFilter,
    deferredOnlyFavs,
    deferredOnlyStock,
    deferredBusiness,
    hasBusinessOffers,
    deferredDropWeb,
    hasWebOffers,
    deferredDropSuspect,
    deferredOnlyLong,
    deferredOnlyFresh,
    deferredPmin,
    deferredPmax,
    deferredSub,
    nowSec,
  ]);

  // 各渠道（链动 / TG 渠道 / LowB / 数卡 / PriceAI / CardNav / AIProbe）在当前筛选下的实时件数
  const channelCounts = React.useMemo(() => {
    const counts: Record<string, number> = {
      all: filteredBase.length,
      tg: 0,
    };
    for (const k of CHANNEL_FILTER_KEYS) {
      if (k !== 'tg') counts[k] = 0;
    }
    for (const r of filteredBase) {
      if (isTgOffer(r)) counts.tg += 1;
      const srcs = r.sources?.length ? r.sources : [r.source];
      const seen = new Set<string>();
      for (const s of srcs) {
        if (seen.has(s)) continue;
        seen.add(s);
        counts[s] = (counts[s] || 0) + 1;
      }
    }
    return counts;
  }, [filteredBase]);

  const filtered = React.useMemo(() => {
    const out = deferredSource
      ? filteredBase.filter((r) => {
          if (deferredSource === 'tg') return isTgOffer(r);
          return r.source === deferredSource || (r.sources || []).includes(deferredSource);
        })
      : [...filteredBase];

    out.sort((a, b) => {
      const pa = effectivePrice(a);
      const pb = effectivePrice(b);
      if (deferredSort === 'verified') {
        const va = a.verified ? 1 : 0;
        const vb = b.verified ? 1 : 0;
        if (vb !== va) return vb - va;
        return pa - pb;
      }
      if (deferredSort === 'stock') {
        return (effectiveStock(b) || 0) - (effectiveStock(a) || 0) || pa - pb;
      }
      if (deferredSort === 'new') {
        return (b.updated_ts || 0) - (a.updated_ts || 0) || pa - pb;
      }
      const ga = a.listed === false ? 1 : 0;
      const gb = b.listed === false ? 1 : 0;
      if (ga !== gb) return ga - gb;
      return pa - pb;
    });
    return out;
  }, [filteredBase, deferredSource, deferredSort]);

  // 切换过滤条件时自动回到列表顶部
  React.useEffect(() => {
    scrollParentRef.current?.scrollTo({ top: 0 });
  }, [deferredTierFilter, deferredSource, deferredOnlyFavs, deferredSort]);

  const rowEstimate = settings.density === 'compact' ? 62 : 84;
  const rowVirtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => rowEstimate,
    overscan: 6,
  });

  const stats = React.useMemo(() => {
    const valid = filtered.filter((r) => r.listed !== false);
    const lowest = valid.reduce<OfferItem | null>(
      (best, cur) => (!best || effectivePrice(cur) < effectivePrice(best) ? cur : best),
      null
    );
    const verifiedCount = items.filter((r) => r.verified).length;
    const diffCount = items.filter(
      (r) =>
        r.verified &&
        typeof r.real_price === 'number' &&
        Math.abs(r.real_price - r.price) >= 0.01
    ).length;
    const freshCount = filtered.filter(
      (r) => r.verified || getFreshness(r, nowSec).level === 'fresh'
    ).length;
    return {
      lowest,
      verifiedCount,
      diffCount,
      freshPct: filtered.length ? Math.round((freshCount / filtered.length) * 100) : 0,
    };
  }, [filtered, items, nowSec]);

  const sourceEntries = React.useMemo(() => {
    return Object.entries(statusMap).sort((a, b) => {
      const ia = SOURCE_ORDER.indexOf(a[0]);
      const ib = SOURCE_ORDER.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  }, [statusMap]);

  const wafAlertCount = Object.keys(shield?.shop_waf || {}).length;
  const favoriteCount = Object.keys(favorites).length;

  const handleCopy = React.useCallback(async (text: string, msg = '商品链接已复制到剪贴板') => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(msg);
    } catch {
      toast.error('复制失败');
    }
  }, []);

  const handleToggleFavorite = React.useCallback((item: OfferItem) => {
    const key = item.url.toLowerCase();
    setFavorites((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
        toast.info('已移出收藏夹');
      } else {
        next[key] = {
          url: item.url,
          title: item.title,
          shop: item.shop,
          savedPrice: effectivePrice(item),
          savedAt: Math.floor(Date.now() / 1000),
        };
        toast.success(`已收藏（基准价 ¥${effectivePrice(item)}），后续变动将自动提示`);
      }
      saveFavorites(next);
      return next;
    });
  }, []);

  const handleVerifyOne = React.useCallback(
    async (item: OfferItem) => {
      if (verifyingUrl) {
        toast.warning('已有核验任务进行中，防封护盾禁止并发');
        return;
      }
      setVerifyingUrl(item.url);
      try {
        const res = await invokeVerify(item.url);
        invokeGetShield().then((s) => s && setShield(s)).catch(() => {});
        if (!res.ok) {
          if (res.waf) {
            toast.error(res.error || '目标站触发风控，已自动熔断保护 IP', { duration: 5000 });
          } else if (res.blocked) {
            toast.warning(res.error || '防封护盾限流保护中', { duration: 3500 });
          } else {
            toast.info(res.error || '未能自动提取实价，请直接点开原链核对', { duration: 3500 });
          }
          return;
        }
        const norm = (res.url || '').toLowerCase();
        setItems((prev) => {
          const next = prev.map((it) => {
            if (it.url.toLowerCase() !== norm) return it;
            const updated: OfferItem = {
              ...it,
              verified: true,
              listed: res.listed !== false,
              in_stock: res.in_stock ?? it.in_stock,
              verified_at: res.verified_at || it.verified_at,
              verify_method: res.method,
            };
            if (typeof res.real_price === 'number') updated.real_price = res.real_price;
            if (typeof res.max_price === 'number') updated.real_max_price = res.max_price;
            if (typeof res.real_stock === 'number') updated.real_stock = res.real_stock;
            return updated;
          });
          const matched = next.filter((it) => it.url.toLowerCase() === norm);
          if (matched.length) setPriceHistory((hist) => recordPricePoints(hist, matched));
          return next;
        });

        if (res.listed === false) {
          toast.warning('实价核验完成：该商品已下架', { duration: 3500 });
        } else if (typeof res.real_price === 'number') {
          const range =
            typeof res.max_price === 'number' && res.max_price > res.real_price
              ? `–¥${res.max_price}`
              : '';
          const stockText =
            typeof res.real_stock === 'number' ? ` · 库存 ${res.real_stock}` : '';
          toast.success(
            `实价已同步：¥${res.real_price}${range}${stockText}${res.from_cache ? '（命中缓存）' : ''}`,
            { duration: 3200 }
          );
        }
      } catch (e: unknown) {
        toast.error(e instanceof Error ? e.message : '核验调用失败');
      } finally {
        setVerifyingUrl(null);
      }
    },
    [verifyingUrl]
  );

  const loadChannels = React.useCallback(async (kind: 'tg' | 'relays', force = false) => {
    setChannelsLoading(true);
    try {
      const payload = await invokeChannels(kind, force);
      if (!payload.ok) {
        toast.error(payload.error || '渠道目录拉取失败');
        return;
      }
      if (payload.type === 'relays') {
        setRelays(payload.items as RelayChannel[]);
      } else {
        setSuppliers(payload.items as SupplierChannel[]);
      }
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : '拉取渠道失败');
    } finally {
      setChannelsLoading(false);
    }
  }, []);

  const handleVerifyTg = React.useCallback(async (url: string) => {
    setCheckingTgUrl(url);
    try {
      const res = await invokeTgPreview(url);
      setTgPreviews((prev) => ({ ...prev, [url]: res }));
      if (res.ok) toast.success(`已验证公开频道存活：${res.title || url}`);
      else toast.warning(res.error || '未能验证该频道公开状态');
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : '验证失败');
    } finally {
      setCheckingTgUrl(null);
    }
  }, []);

  const handleSaveSettings = React.useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
    invokeApplySettings(next).then((s) => s && setShield(s)).catch(() => {});
    toast.success('设置已保存并生效');
  }, []);

  const resetFilters = React.useCallback(() => {
    setTierFilter(0);
    setSourceFilter('');
    setOnlyStock(true);
    setBusinessOnly(false);
    setDropWeb(true);
    setDropSuspect(true);
    setOnlyLong(false);
    setOnlyFresh(false);
    setOnlyFavorites(false);
    setHideGone(true);
    setPmin(settings.defaultMinPrice);
    setPmax('');
    setSubQuery('');
    setSortMode(settings.defaultSort);
  }, [settings.defaultMinPrice, settings.defaultSort]);

  const cycleTheme = React.useCallback(() => {
    setSettings((prev) => {
      const theme: ThemeMode =
        prev.theme === 'system' ? 'light' : prev.theme === 'light' ? 'dark' : 'system';
      const next: AppSettings = { ...prev, theme };
      saveSettings(next);
      return next;
    });
  }, []);

  const getHostBlockTip = React.useCallback(
    (item: OfferItem) => {
      const host = (item.shop_host || hostFromURL(item.url)).toLowerCase();
      const wafSecs = shield?.shop_waf?.[host];
      if (wafSecs && wafSecs > 0) {
        return `该域名已熔断保护（余 ${Math.max(1, Math.ceil(wafSecs / 60))} 分钟）`;
      }
      const q = shield?.shop_hosts?.[host];
      if (q && q.used_10m >= q.limit_10m) {
        return `${host} 10 分钟安全配额已满（${q.used_10m}/${q.limit_10m}）`;
      }
      return null;
    },
    [shield]
  );

  return (
    <TooltipProvider delayDuration={240}>
      <div className="relative flex h-screen flex-col overflow-hidden">
        <div className="bg-ambient" aria-hidden="true" />
        <Toaster
          position="bottom-right"
          richColors
          closeButton
          toastOptions={{ style: { borderRadius: '12px', fontSize: '13px' } }}
        />

        {/* 顶部 Liquid Glass 融合标题栏（data-tauri-drag-region 原生拖曳，macOS + Windows 全支持） */}
        <header className="glass-header shrink-0 z-30">
          {isMacNative() && <div className="titlebar-drag" data-tauri-drag-region />}
          <div className={cn('mx-auto max-w-[1360px] px-5 pb-3', !isMacNative() && 'pt-3')}>
            <div className="flex items-center gap-2.5">
              {/* 品牌 */}
              <div className="flex items-center gap-2.5 pr-1 select-none shrink-0">
                <img
                  src={appIconUrl}
                  alt="AI Price Hub"
                  className="h-8 w-8 rounded-[9px] shadow-sm object-cover"
                  draggable={false}
                />
                <div>
                  <div className="text-[14px] font-bold tracking-tight leading-tight">
                    AI Price{' '}
                    <span className="bg-gradient-to-r from-teal-500 via-sky-600 to-blue-600 dark:from-teal-300 dark:via-sky-400 dark:to-blue-400 bg-clip-text text-transparent">
                      Hub
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[var(--muted)] leading-tight">
                    AI 卡网聚合 · 实价护盾
                  </div>
                </div>
              </div>

              {/* 搜索条 */}
              <div className="relative flex-1 flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
                  <input
                    id="q"
                    ref={searchInputRef}
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') triggerSearch(query, false);
                    }}
                    placeholder="搜商品关键词：team / team 5x / business / codex / claude…"
                    autoComplete="off"
                    className="h-9 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-solid)] pl-9 pr-14 text-[13.5px] text-[var(--ink)] outline-none transition-colors focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20"
                  />
                  <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10.5px] text-[var(--muted)]">
                    {MOD_KEY}L
                  </kbd>
                </div>

                <Button
                  id="go"
                  onClick={() => triggerSearch(query, false)}
                  disabled={!query.trim()}
                  className="h-9 px-4 rounded-xl"
                >
                  {loading && !forceLoading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      抓取中
                    </>
                  ) : (
                    '搜索'
                  )}
                </Button>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-9 w-9 rounded-xl"
                      onClick={() => triggerSearch(query, true)}
                      disabled={loading}
                      aria-label="强制刷新"
                    >
                      <RefreshCw className={cn('h-4 w-4', loading && forceLoading && 'animate-spin')} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>跳过缓存强制刷新（{MOD_KEY}R）</TooltipContent>
                </Tooltip>
              </div>

              {/* 右侧功能区：命令面板 / 导出 / 防封护盾 / 设置 / 主题 */}
              <div className="flex items-center gap-1.5 shrink-0">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9 rounded-xl px-2.5 text-[var(--muted)]"
                      onClick={() => setCommandOpen(true)}
                    >
                      <Command className="h-3.5 w-3.5" />
                      <span className="text-[11.5px]">{MOD_KEY}K</span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>打开快捷命令面板</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-9 w-9 rounded-xl"
                      disabled={filtered.length === 0}
                      onClick={() => {
                        exportAsCSV(filtered, query);
                        toast.success(`已导出 ${filtered.length} 条记录为 CSV`);
                      }}
                      aria-label="导出 CSV"
                    >
                      <Download className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>导出当前筛选结果为 CSV</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant={wafAlertCount > 0 ? 'danger' : 'outline'}
                      size="sm"
                      className="h-9 rounded-xl px-3"
                      onClick={() => {
                        invokeGetShield().then((s) => s && setShield(s)).catch(() => {});
                        setShieldOpen(true);
                      }}
                    >
                      {wafAlertCount > 0 ? (
                        <ShieldAlert className="h-4 w-4" />
                      ) : (
                        <ShieldCheck className="h-4 w-4 text-[var(--accent)]" />
                      )}
                      <span>护盾</span>
                      {wafAlertCount > 0 ? (
                        <Badge variant="rose" className="px-1.5 py-0 text-[10.5px]">
                          {wafAlertCount}
                        </Badge>
                      ) : (
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      )}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>防封 IP 护盾与配额详情</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-9 w-9 rounded-xl"
                      onClick={() => setSettingsOpen(true)}
                      aria-label="偏好设置"
                    >
                      <Settings2 className="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>偏好设置（{MOD_KEY},）</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-9 w-9 rounded-xl"
                      onClick={cycleTheme}
                      aria-label="切换主题"
                    >
                      {settings.theme === 'light' ? (
                        <Sun className="h-4 w-4" />
                      ) : settings.theme === 'dark' ? (
                        <Moon className="h-4 w-4" />
                      ) : (
                        <Monitor className="h-4 w-4" />
                      )}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    外观：{settings.theme === 'system' ? '跟随系统' : settings.theme === 'light' ? '浅色' : '深色'}
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>

            {/* 快捷常用词 + 多渠道视图切换 */}
            <div className="mt-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
                <span className="text-[11px] text-[var(--muted)] shrink-0 mr-0.5">常用</span>
                {settings.quickQueries.map((kw) => {
                  const active = viewIdx === 0 && query.trim().toLowerCase() === kw.toLowerCase();
                  return (
                    <button
                      key={kw}
                      type="button"
                      onClick={() => {
                        setViewIdx(0);
                        setQuery(kw);
                        triggerSearch(kw, false);
                      }}
                      className={cn(
                        'rounded-full px-2.5 py-0.5 text-[11.5px] transition-colors cursor-pointer shrink-0 border',
                        active
                          ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                          : 'border-transparent bg-slate-500/8 text-[var(--ink-secondary)] hover:bg-slate-500/14'
                      )}
                    >
                      {kw}
                    </button>
                  );
                })}
                {searchHistory
                  .filter((h) => !settings.quickQueries.some((q0) => q0.toLowerCase() === h.toLowerCase()))
                  .slice(0, 3)
                  .map((h) => (
                    <button
                      key={`h-${h}`}
                      type="button"
                      onClick={() => {
                        setViewIdx(0);
                        setQuery(h);
                        triggerSearch(h, false);
                      }}
                      className="rounded-full border border-dashed border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer shrink-0"
                    >
                      {h}
                    </button>
                  ))}
              </div>

              <LiquidSegmented
                className="shrink-0"
                options={VIEW_TABS}
                value={viewIdx}
                onChange={(idx) => {
                  setViewIdx(idx);
                  if (idx === 2 && suppliers.length === 0) {
                    loadChannels('tg', false);
                  } else if (idx === 3 && relays.length === 0) {
                    loadChannels('relays', false);
                  }
                }}
                aria-label="主视图切换"
              />
            </div>
          </div>
        </header>

        {/* 中部工作区（紧凑 KPI 条 + 首页行情脉冲 + 筛选栏 + 弹性全高虚拟滚动表） */}
        <main className="mx-auto flex min-h-0 w-full max-w-[1360px] flex-1 flex-col gap-2.5 px-5 py-2.5 z-10">
          {viewIdx === 1 ? (
            <MarketTrendsView
              onJumpSearch={(kw) => {
                setViewIdx(0);
                setQuery(kw);
                triggerSearch(kw, false);
              }}
            />
          ) : viewIdx === 2 || viewIdx === 3 ? (
            <ChannelsView
              mode={viewIdx === 2 ? 'tg' : 'relays'}
              loading={channelsLoading}
              suppliers={suppliers}
              relays={relays}
              tgPreviews={tgPreviews}
              checkingTgUrl={checkingTgUrl}
              onRefresh={() => loadChannels(viewIdx === 2 ? 'tg' : 'relays', true)}
              onVerifyTg={handleVerifyTg}
            />
          ) : (
            <>
          {/* 紧凑单行 KPI & 数据源状态条（省出 ~80px 垂直空间给商品表） */}
          <div className="bento-card shrink-0 rounded-xl px-3.5 py-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {/* 最低价 */}
            <div className="flex items-center gap-2 shrink-0">
              <span className="inline-flex items-center gap-1 text-[11.5px] text-[var(--muted)]">
                <Tag className="h-3.5 w-3.5 text-[var(--accent)]" />
                最低
              </span>
              {stats.lowest ? (
                <>
                  <span className="text-[16px] font-bold tracking-tight tabular-nums leading-none">
                    <NumberTicker
                      value={effectivePrice(stats.lowest)}
                      decimals={Number.isInteger(effectivePrice(stats.lowest)) ? 0 : 2}
                      prefix="¥"
                    />
                  </span>
                  {stats.lowest.verified && <Badge variant="emerald">实核</Badge>}
                  <button
                    type="button"
                    onClick={() => openExternalURL(stats.lowest!.url)}
                    className="inline-flex items-center gap-0.5 text-[11.5px] text-[var(--accent)] hover:underline truncate max-w-[116px] cursor-pointer"
                    title={`点击直达：${stats.lowest.shop || stats.lowest.title}`}
                  >
                    <span className="truncate">{stats.lowest.shop || '详情'}</span>
                    <ArrowUpRight className="h-3 w-3 shrink-0" />
                  </button>
                </>
              ) : (
                <span className="text-[14px] font-semibold text-[var(--muted)]">—</span>
              )}
            </div>

            <span className="h-3.5 w-px bg-[var(--border)] shrink-0" aria-hidden="true" />

            {/* 匹配结果 */}
            <div className="flex items-center gap-1.5 shrink-0">
              <Layers className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span className="text-[15px] font-bold tracking-tight tabular-nums leading-none">
                <NumberTicker value={filtered.length} />
              </span>
              <span className="text-[11.5px] text-[var(--muted)] tabular-nums">
                / {items.length}
              </span>
              {fromCache && (
                <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                  缓存
                </Badge>
              )}
              {fetchedAt && (
                <span className="text-[11px] text-[var(--muted)] tabular-nums hidden xl:inline">
                  {fetchedAt.slice(11, 19)}
                </span>
              )}
            </div>

            <span className="h-3.5 w-px bg-[var(--border)] shrink-0" aria-hidden="true" />

            {/* 新鲜度 / 实核 */}
            <div className="flex items-center gap-1.5 shrink-0">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              <span className="text-[11.5px] text-[var(--muted)]">新鲜</span>
              <span className="text-[14px] font-bold tabular-nums leading-none">
                <NumberTicker value={stats.freshPct} suffix="%" />
              </span>
              <span className="text-[11px] text-[var(--muted)] tabular-nums">
                · 实核 {stats.verifiedCount}
                {stats.diffCount > 0 ? ` / 纠偏 ${stats.diffCount}` : ''}
              </span>
            </div>

            {/* 右侧：紧凑数据源健康指示灯 */}
            <div className="ml-auto flex items-center gap-1 overflow-x-auto min-w-0">
              {sourceEntries.length === 0 ? (
                <span className="text-[11.5px] text-[var(--muted)]">等待抓取…</span>
              ) : (
                sourceEntries.map(([name, s]) => {
                  const isBiz = name === 'business';
                  const active = isBiz ? businessOnly : sourceFilter === name;
                  const dur = fmtMs(s.ms);
                  const disp = sourceDisplayName(name);
                  const tone = s.throttled
                    ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25'
                    : !s.ok
                      ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25'
                      : 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/20';

                  const shortLabel = s.throttled
                    ? `${disp} 冷却`
                    : !s.ok
                      ? `${disp} 异常`
                      : `${disp} ${s.count}`;

                  const tip = s.throttled
                    ? `${disp}：冷却中（余 ${s.cooldown ? Math.max(1, Math.ceil(s.cooldown / 60)) : 1} 分钟）`
                    : !s.ok
                      ? `${disp}：${s.error || '采集异常'}`
                      : `${disp}：${s.count} 条${dur ? ` · 耗时 ${dur}` : ''}（点击筛选）`;

                  return (
                    <button
                      key={name}
                      type="button"
                      title={tip}
                      onClick={() => {
                        if (isBiz) setBusinessOnly((v) => !v);
                        else setSourceFilter((prev) => (prev === name ? '' : name));
                      }}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium transition-all cursor-pointer shrink-0 tabular-nums',
                        tone,
                        active && 'ring-1.5 ring-[var(--accent)]/60'
                      )}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          s.throttled ? 'bg-amber-500' : !s.ok ? 'bg-rose-500' : 'bg-emerald-500'
                        )}
                      />
                      {shortLabel}
                    </button>
                  );
                })
              )}
              {sourceFilter && (
                <button
                  type="button"
                  onClick={() => setSourceFilter('')}
                  title={`清除「${sourceDisplayName(sourceFilter)}」筛选`}
                  className="inline-flex items-center rounded-md p-0.5 text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] cursor-pointer shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* 首页直接可见：当前搜索商品的实盘行情分布 / 30 天趋势 + 相关降价/低价现货速览 */}
          <HomeMarketPulse
            activeQuery={committedQuery}
            tier={selectedTier}
            channelLabel={deferredSource ? sourceDisplayName(deferredSource) : ''}
            subQuery={deferredSub}
            items={filtered}
            loading={loading}
            onOpenFullTrends={() => setViewIdx(1)}
          />

          {/* 超紧凑 2 行筛选工具栏（压缩垂直占用，让商品表格板块最大化） */}
          <div className="bento-card shrink-0 rounded-xl px-3 py-2 space-y-1.5">
            {/* 第 1 行：渠道筛选（自动隐藏无结果源） + 价格/过滤/排序 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11.5px] font-medium text-[var(--muted)] mr-0.5 shrink-0">渠道</span>
              <button
                type="button"
                onClick={() => setSourceFilter('')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11.5px] font-medium transition-colors cursor-pointer',
                  !sourceFilter
                    ? 'border-[var(--accent)]/45 bg-[var(--accent)] text-white shadow-2xs'
                    : 'border-[var(--border)] bg-[var(--surface-solid)] text-[var(--ink-secondary)] hover:border-[var(--accent)]/35 hover:text-[var(--ink)]'
                )}
              >
                <span>全部</span>
                <span className={cn('text-[10px] tabular-nums', !sourceFilter ? 'text-white/85' : 'text-[var(--muted)]')}>
                  {channelCounts.all}
                </span>
              </button>

              {CHANNEL_FILTER_KEYS.map((key) => {
                const cnt = channelCounts[key] || 0;
                const active = sourceFilter === key;
                if (cnt === 0 && !active) return null;
                const isTg = key === 'tg';
                const label = sourceDisplayName(key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSourceFilter((prev) => (prev === key ? '' : key))}
                    title={
                      isTg
                        ? '筛选附带 Telegram 客服/频道或 t.me 直连的商品'
                        : `仅查看来自「${label}」(${key}) 渠道的商品`
                    }
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11.5px] font-medium transition-colors cursor-pointer',
                      active
                        ? isTg
                          ? 'border-sky-500/50 bg-sky-500 text-white shadow-2xs'
                          : 'border-[var(--accent)]/45 bg-[var(--accent)] text-white shadow-2xs'
                        : isTg
                          ? 'border-sky-500/25 bg-sky-500/8 text-sky-700 dark:text-sky-300 hover:bg-sky-500/15'
                          : 'border-[var(--border)] bg-[var(--surface-solid)] text-[var(--ink-secondary)] hover:border-[var(--accent)]/35 hover:text-[var(--ink)]'
                    )}
                  >
                    {isTg && <Send className="h-2.5 w-2.5 shrink-0" />}
                    <span>{label}</span>
                    <span className={cn('text-[10px] tabular-nums', active ? 'text-white/85' : 'text-[var(--muted)]')}>
                      {cnt}
                    </span>
                  </button>
                );
              })}

              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] px-2 h-7 text-[12px]">
                  <span className="text-[var(--muted)]">¥</span>
                  <input
                    type="number"
                    min={0}
                    value={pmin}
                    onChange={(e) => setPmin(e.target.value)}
                    placeholder="最低"
                    className="w-11 bg-transparent outline-none tabular-nums"
                  />
                  <span className="text-[var(--muted)]">–</span>
                  <input
                    type="number"
                    min={0}
                    value={pmax}
                    onChange={(e) => setPmax(e.target.value)}
                    placeholder="最高"
                    className="w-11 bg-transparent outline-none tabular-nums"
                  />
                </div>

                <div className="relative">
                  <SlidersHorizontal className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[var(--muted)]" />
                  <input
                    ref={subInputRef}
                    type="text"
                    value={subQuery}
                    onChange={(e) => setSubQuery(e.target.value)}
                    placeholder="结果内过滤 (/)"
                    className="h-7 w-36 rounded-lg border border-[var(--border)] bg-[var(--surface-solid)] pl-7 pr-2 text-[12px] outline-none transition-colors focus:border-[var(--accent)]"
                  />
                </div>

                <Select value={sortMode} onValueChange={(v) => setSortMode(v as SortMode)}>
                  <SelectTrigger className="h-7 text-[12px]" aria-label="排序方式">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="price">有效价从低到高</SelectItem>
                    <SelectItem value="new">最新采集优先</SelectItem>
                    <SelectItem value="stock">库存多的优先</SelectItem>
                    <SelectItem value="verified">已核实实价优先</SelectItem>
                  </SelectContent>
                </Select>

                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={resetFilters}
                  title="重置全部筛选条件"
                  aria-label="重置筛选"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            {/* 第 2 行：自适应倍率（仅当当前结果含倍率商品时显示） + 紧凑过滤胶囊开关 + TG 货源目录 */}
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-1.5">
              {tierOptions.length > 0 && (
                <div className="flex items-center gap-1.5 mr-1">
                  <span className="text-[11.5px] font-medium text-[var(--muted)]">倍率</span>
                  <LiquidSegmented
                    options={tierOptions.map((o) => o.label)}
                    value={Math.max(
                      0,
                      tierOptions.findIndex((o) => o.value === tierFilter)
                    )}
                    onChange={(idx) => setTierFilter(tierOptions[idx]?.value ?? 0)}
                    aria-label="倍率筛选"
                  />
                </div>
              )}

              {(
                [
                  { label: '只看有货', checked: onlyStock, toggle: () => setOnlyStock((v) => !v), show: true },
                  { label: '排网页版', checked: dropWeb, toggle: () => setDropWeb((v) => !v), show: hasWebOffers },
                  {
                    label: '滤引流',
                    checked: dropSuspect,
                    toggle: () => setDropSuspect((v) => !v),
                    title: '过滤补差价、专拍、优惠码、纯文字教程等非账号引流链接',
                    show: true,
                  },
                  { label: '长效不踢', checked: onlyLong, toggle: () => setOnlyLong((v) => !v), show: true },
                  { label: 'Business', checked: businessOnly, toggle: () => setBusinessOnly((v) => !v), show: hasBusinessOffers },
                  { label: '新鲜/实核', checked: onlyFresh, toggle: () => setOnlyFresh((v) => !v), show: true },
                  { label: '隐下架', checked: hideGone, toggle: () => setHideGone((v) => !v), show: true },
                ] as Array<{ label: string; checked: boolean; toggle: () => void; title?: string; show: boolean }>
              )
                .filter((f) => f.show)
                .map((f) => (
                <button
                  key={f.label}
                  type="button"
                  title={f.title}
                  onClick={f.toggle}
                  className={cn(
                    'rounded-md border px-2 py-0.5 text-[11.5px] font-medium transition-colors cursor-pointer select-none',
                    f.checked
                      ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
                  )}
                >
                  {f.label}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setOnlyFavorites((v) => !v)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11.5px] font-medium transition-colors cursor-pointer select-none',
                  onlyFavorites
                    ? 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                    : 'border-[var(--border)] bg-transparent text-[var(--muted)] hover:text-[var(--ink)]'
                )}
              >
                <Star className={cn('h-3 w-3', onlyFavorites && 'fill-amber-500 text-amber-500')} />
                收藏 {favoriteCount > 0 ? `(${favoriteCount})` : ''}
              </button>

              <button
                type="button"
                onClick={() => {
                  setViewIdx(2);
                  if (suppliers.length === 0) loadChannels('tg', false);
                }}
                className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 cursor-pointer transition-colors"
                title="查看已验证的 Telegram 频道、机器人与独立供货站目录"
              >
                <Send className="h-3 w-3" />
                TG 货源 →
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="shrink-0 flex items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-2 text-[13px] text-rose-700 dark:text-rose-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 虚拟化高速滚动表格（DOM 恒定 ~18 行，切换零卡顿！） */}
          <div className="flex min-h-0 flex-1 flex-col">
            {loading ? (
              <ShimmerTable rows={8} />
            ) : filtered.length === 0 ? (
              <div className="table-shell flex flex-1 flex-col items-center justify-center rounded-2xl p-10 text-center">
                <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Search className="h-5 w-5" />
                </div>
                <div className="text-[14.5px] font-medium">没有符合当前条件的商品</div>
                <p className="mt-1 text-[12.5px] text-[var(--muted)]">
                  放宽价格区间或取消部分筛选开关试试
                </p>
                <Button variant="outline" size="sm" className="mt-3" onClick={resetFilters}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  重置筛选
                </Button>
              </div>
            ) : (
              <div className="table-shell flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl">
                {/* 固定表头（黄金列序：商品信息 → 价格 → 倍率/属性 → 库存 → 店铺 → 操作，支持点击表头直排） */}
                <div
                  className={cn(
                    'grid shrink-0 items-center border-b border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-[11.5px] font-semibold tracking-wide text-[var(--muted)]',
                    OFFER_GRID_COLS
                  )}
                >
                  <div className="pr-3">商品信息（点击直达）</div>
                  <button
                    type="button"
                    onClick={() => setSortMode((m) => (m === 'price' ? 'new' : 'price'))}
                    className={cn(
                      'px-2 inline-flex items-center gap-1 text-left cursor-pointer hover:text-[var(--ink)] transition-colors',
                      (sortMode === 'price' || sortMode === 'new') && 'text-[var(--accent)]'
                    )}
                    title="点击在「有效价从低到高」与「最新采集优先」间切换"
                  >
                    <span>{sortMode === 'new' ? '价格 · 最新' : '价格'}</span>
                    {(sortMode === 'price' || sortMode === 'new') && (
                      <ArrowDown className="h-3 w-3 shrink-0" />
                    )}
                  </button>
                  <div className="px-2">规格 / 属性</div>
                  <button
                    type="button"
                    onClick={() => setSortMode((m) => (m === 'stock' ? 'price' : 'stock'))}
                    className={cn(
                      'px-2 inline-flex items-center justify-center gap-1 cursor-pointer hover:text-[var(--ink)] transition-colors',
                      sortMode === 'stock' && 'text-[var(--accent)]'
                    )}
                    title="点击按库存从多到少排序"
                  >
                    <span>库存</span>
                    {sortMode === 'stock' && <ArrowDown className="h-3 w-3 shrink-0" />}
                  </button>
                  <div className="px-2">店铺</div>
                  <div className="pl-2 text-right">核实与操作</div>
                </div>

                {/* 虚拟列表视口 */}
                <div
                  ref={scrollParentRef}
                  className="min-h-0 flex-1 overflow-y-auto"
                  style={{ contain: 'strict' }}
                >
                  <div
                    style={{
                      height: `${rowVirtualizer.getTotalSize()}px`,
                      width: '100%',
                      position: 'relative',
                    }}
                  >
                    {rowVirtualizer.getVirtualItems().map((vRow) => {
                      const item = filtered[vRow.index];
                      if (!item) return null;
                      const keyLower = item.url.toLowerCase();
                      return (
                        <div
                          key={item.url}
                          data-index={vRow.index}
                          ref={rowVirtualizer.measureElement}
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            width: '100%',
                            transform: `translate3d(0, ${vRow.start}px, 0)`,
                          }}
                        >
                          <OfferRow
                            item={item}
                            density={settings.density}
                            nowSec={nowSec}
                            isVerifying={verifyingUrl === item.url}
                            anyVerifying={Boolean(verifyingUrl)}
                            blockTip={getHostBlockTip(item)}
                            favorite={favorites[keyLower]}
                            onToggleFavorite={handleToggleFavorite}
                            onVerify={handleVerifyOne}
                            onCopy={(u) => handleCopy(u)}
                            onOpenExternal={openExternalURL}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
            </>
          )}

          <footer className="shrink-0 flex items-center justify-between gap-2 px-1 text-[11px] text-[var(--muted)]">
            <span className="truncate">
              列表仅访问公开聚合站并按最新时间合并；单条「核实实价」受五重防封 IP 护盾保护
            </span>
            <div className="flex items-center gap-2 tabular-nums shrink-0">
              <span className="hidden xl:inline opacity-85">
                {MOD_KEY}K 命令 · {MOD_KEY}L 搜索 · / 过滤 · {MOD_KEY}R 强刷 · {MOD_KEY}, 设置
              </span>
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openExternalURL('https://github.com/Versior/ai-price-hub')}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-solid)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)] transition-colors hover:border-[var(--accent)]/45 hover:text-[var(--ink)] cursor-pointer"
                  title="打开 GitHub 开源仓库 https://github.com/Versior/ai-price-hub"
                >
                  <svg viewBox="0 0 16 16" className="h-3 w-3 fill-current" aria-hidden="true">
                    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
                  </svg>
                  <span>Versior/ai-price-hub</span>
                  <span className="text-[10px] text-[var(--muted)] font-normal">v4.1</span>
                  <ArrowUpRight className="h-2.5 w-2.5 opacity-70" />
                </button>
              </div>
            </div>
          </footer>
        </main>

        {/* 弹窗组 */}
        <ShieldDialog
          open={shieldOpen}
          onOpenChange={setShieldOpen}
          shield={shield}
          onClearCache={() => {
            invokeClearVerifyCache().then((s) => s && setShield(s)).catch(() => {});
            setItems((prev) =>
              prev.map((it) => ({
                ...it,
                verified: false,
                real_price: undefined,
                real_max_price: undefined,
                real_stock: undefined,
              }))
            );
            toast.success('已清空实价缓存（防封冷却记录已保留）');
          }}
        />

        <SettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          settings={settings}
          onSave={handleSaveSettings}
          historyCount={Object.keys(priceHistory).length}
          favoriteCount={favoriteCount}
          onClearHistory={() => {
            clearPriceHistory();
            setPriceHistory({});
            toast.success('已清空历史价格走势记录');
          }}
          onClearFavorites={() => {
            saveFavorites({});
            setFavorites({});
            toast.success('已清空收藏夹');
          }}
        />

        <CommandPalette
          open={commandOpen}
          onOpenChange={setCommandOpen}
          quickQueries={settings.quickQueries}
          onSelectQuery={(q) => {
            setQuery(q);
            triggerSearch(q, false);
          }}
          onForceRefresh={() => triggerSearch(query, true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenShield={() => {
            invokeGetShield().then((s) => s && setShield(s)).catch(() => {});
            setShieldOpen(true);
          }}
          onToggleFavoritesOnly={() => setOnlyFavorites((v) => !v)}
          onExportCSV={() => {
            exportAsCSV(filtered, query);
            toast.success(`已导出 ${filtered.length} 条记录为 CSV`);
          }}
          onCopyMarkdown={() => {
            handleCopy(formatMarkdownTable(filtered), '已复制前 30 条 Markdown 比价表');
          }}
          onSetTheme={(theme) => {
            const next = { ...settings, theme };
            setSettings(next);
            saveSettings(next);
          }}
        />
      </div>
    </TooltipProvider>
  );
}
