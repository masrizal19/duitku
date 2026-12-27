import React, { useRef, useState, useEffect, useCallback } from 'react';
import { rp } from '../utils/formatters';

export interface MonthSummaryItem {
  month: string;
  count: number;
  remainingTotal: number;
  nominalTotal: number;
}

interface MonthFilterStripProps {
  monthSummaries: MonthSummaryItem[];
  selectedMonth: string;
  allRemainingTotal: number;
  onSelectMonth: (month: string) => void;
  formatMonthLabel: (ym: string) => string;
}

export const MonthFilterStrip: React.FC<MonthFilterStripProps> = ({
  monthSummaries,
  selectedMonth,
  allRemainingTotal,
  onSelectMonth,
  formatMonthLabel,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const rafId = window.requestAnimationFrame(updateScrollState);
    el.addEventListener('scroll', updateScrollState, { passive: true });
    window.addEventListener('resize', updateScrollState, { passive: true });

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        updateScrollState();
      });
      observer.observe(el);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', updateScrollState);
      window.removeEventListener('resize', updateScrollState);
      observer?.disconnect();
    };
  }, [updateScrollState, monthSummaries.length, allRemainingTotal]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const activeChip = el.querySelector<HTMLElement>('[aria-current="true"], [data-active="true"]');
    if (!activeChip) return;

    activeChip.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'nearest',
    });

    const timer = window.setTimeout(updateScrollState, 320);
    return () => window.clearTimeout(timer);
  }, [selectedMonth, monthSummaries.length, updateScrollState]);

  if (monthSummaries.length === 0) return null;

  const handleScrollBy = (offset: number) => {
    scrollRef.current?.scrollBy({ left: offset, behavior: 'smooth' });
  };

  const showDesktopArrows = canScrollLeft || canScrollRight;
  const fadeClass =
    canScrollLeft && canScrollRight
      ? 'month-strip-fade-both'
      : canScrollLeft
      ? 'month-strip-fade-left'
      : canScrollRight
      ? 'month-strip-fade-right'
      : '';

  const isAllActive = selectedMonth === 'all';

  return (
    <div className="rv mb-4 flex items-center gap-2 w-full min-w-0">
      {showDesktopArrows && (
        <button
          type="button"
          onClick={() => handleScrollBy(-280)}
          disabled={!canScrollLeft}
          aria-label="Geser daftar bulan ke kiri"
          className="month-strip-arrow hidden md:flex items-center justify-center shrink-0"
        >
          <svg className="i w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
      )}

      <div
        ref={scrollRef}
        role="tablist"
        aria-label="Filter bulan utang-piutang"
        className={`chips sc flex-1 min-w-0 flex overflow-x-auto snap-x snap-mandatory gap-2 pb-1 no-scrollbar ${fadeClass}`}
      >
        <button
          type="button"
          role="tab"
          aria-selected={isAllActive}
          aria-current={isAllActive ? 'true' : undefined}
          data-active={isAllActive ? 'true' : 'false'}
          className={`chip shrink-0 snap-start whitespace-nowrap ${isAllActive ? 'on' : ''}`}
          onClick={() => onSelectMonth('all')}
        >
          <span>Semua Bulan</span>
          <span className="n tabular-nums">{rp(allRemainingTotal)}</span>
        </button>

        {monthSummaries.map((m) => {
          const isActive = selectedMonth === m.month;
          return (
            <button
              key={m.month}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-current={isActive ? 'true' : undefined}
              data-active={isActive ? 'true' : 'false'}
              className={`chip shrink-0 snap-start whitespace-nowrap ${isActive ? 'on' : ''}`}
              onClick={() => onSelectMonth(m.month)}
            >
              <span>{formatMonthLabel(m.month)}</span>
              <span className="n tabular-nums">
                {m.remainingTotal > 0 ? rp(m.remainingTotal) : 'Lunas'}
              </span>
            </button>
          );
        })}
      </div>

      {showDesktopArrows && (
        <button
          type="button"
          onClick={() => handleScrollBy(280)}
          disabled={!canScrollRight}
          aria-label="Geser daftar bulan ke kanan"
          className="month-strip-arrow hidden md:flex items-center justify-center shrink-0"
        >
          <svg className="i w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      )}
    </div>
  );
};
