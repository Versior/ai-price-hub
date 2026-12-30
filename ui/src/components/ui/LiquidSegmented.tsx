import * as React from 'react';
import { cn } from '@/lib/utils';

interface LiquidSegmentedProps {
  options: string[];
  value: number;
  onChange: (index: number) => void;
  className?: string;
  'aria-label'?: string;
}

/**
 * 零卡顿 GPU 合成液态玻璃分段控件（替代重度 SVG 镜面克隆）。
 * 滑块仅动画 transform(translate3d) 与 width，120Hz 瞬时响应。
 */
export const LiquidSegmented = React.memo(function LiquidSegmented({
  options,
  value,
  onChange,
  className,
  'aria-label': ariaLabel,
}: LiquidSegmentedProps) {
  const btnRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const [thumb, setThumb] = React.useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 0,
    ready: false,
  });

  const measure = React.useCallback(() => {
    const el = btnRefs.current[value];
    if (!el) return;
    setThumb({ x: el.offsetLeft, w: el.offsetWidth, ready: true });
  }, [value]);

  React.useLayoutEffect(() => {
    measure();
  }, [measure, options.length]);

  React.useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn('liquid-seg-track select-none', className)}
    >
      {thumb.ready && (
        <span
          aria-hidden="true"
          className="liquid-seg-thumb"
          style={{
            width: `${thumb.w}px`,
            transform: `translate3d(${thumb.x}px, 0, 0)`,
          }}
        />
      )}
      {options.map((label, idx) => {
        const active = idx === value;
        return (
          <button
            key={label}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(idx)}
            className={cn(
              'relative z-10 rounded-full px-3 py-1 text-[12.5px] leading-tight transition-colors duration-150 cursor-pointer',
              active
                ? 'font-semibold text-[var(--ink)]'
                : 'font-medium text-[var(--muted)] hover:text-[var(--ink)]'
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
});
