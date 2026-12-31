import * as React from 'react';

interface NumberTickerProps {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}

/** 零依赖原生 requestAnimationFrame 数字缓动，尊重 prefers-reduced-motion */
export function NumberTicker({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  className,
}: NumberTickerProps) {
  const [display, setDisplay] = React.useState(value);
  const prevRef = React.useRef(value);

  React.useEffect(() => {
    const from = prevRef.current;
    prevRef.current = value;
    if (
      !isFinite(value) ||
      from === value ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      setDisplay(value);
      return;
    }
    let rafId = 0;
    const duration = 320;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      // ease-out-expo approximation
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      setDisplay(from + (value - from) * eased);
      if (t < 1) rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  const formatted =
    decimals > 0
      ? Number(display.toFixed(decimals)).toString()
      : Math.round(display).toLocaleString('zh-CN');

  return (
    <span className={className} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

export function ShimmerTable({ rows = 8 }: { rows?: number }) {
  return (
    <div className="table-shell overflow-hidden rounded-2xl">
      <div className="border-b border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-2.5 flex items-center gap-4">
        <div className="shimmer-box h-3.5 w-16 rounded" />
        <div className="shimmer-box h-3.5 w-14 rounded" />
        <div className="shimmer-box h-3.5 flex-1 max-w-xs rounded" />
        <div className="shimmer-box h-3.5 w-20 rounded" />
        <div className="shimmer-box h-3.5 w-14 rounded" />
        <div className="shimmer-box h-3.5 w-24 rounded" />
      </div>
      <div className="divide-y divide-[var(--border)]">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-3.5">
            <div className="w-24 space-y-1.5">
              <div className="shimmer-box h-4 w-14 rounded" />
              <div className="shimmer-box h-3 w-20 rounded" />
            </div>
            <div className="w-20">
              <div className="shimmer-box h-5 w-12 rounded-md" />
            </div>
            <div className="flex-1 space-y-1.5">
              <div className="shimmer-box h-4 w-3/4 rounded" />
              <div className="shimmer-box h-3 w-1/3 rounded" />
            </div>
            <div className="w-28">
              <div className="shimmer-box h-3.5 w-20 rounded" />
            </div>
            <div className="w-16">
              <div className="shimmer-box h-5 w-12 rounded-md" />
            </div>
            <div className="w-28 flex justify-end gap-1.5">
              <div className="shimmer-box h-7 w-16 rounded-md" />
              <div className="shimmer-box h-7 w-7 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
