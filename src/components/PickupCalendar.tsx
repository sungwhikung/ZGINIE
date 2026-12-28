import { useState } from 'react';
import { addDays, isPickupDay, koreanDate, todayKst, weekday } from '../../shared/policy.ts';
import type { PayMethod } from '../../shared/types.ts';
import { Icon } from './Icon.tsx';

export function PickupCalendar(props: {
  method: PayMethod;
  closedDates: string[];
  value: string;
  onChange: (ymd: string) => void;
}) {
  const now = Date.now();
  const today = todayKst(now);
  const [month, setMonth] = useState((props.value || today).slice(0, 7));

  const first = `${month}-01`;
  const next = addDays(first, 32).slice(0, 7);
  const prev = addDays(first, -1).slice(0, 7);
  const days: string[] = [];
  for (let d = first; d.startsWith(month); d = addDays(d, 1)) days.push(d);
  const [year, m] = month.split('-').map(Number);
  const hasNext = isAnyAfter(`${next}-01`);

  function isAnyAfter(ymd: string) {
    return ymd <= addDays(today, 60);
  }

  return (
    <div className="calendar">
      <div className="calendar-head">
        <button type="button" className="icon-btn" disabled={month <= today.slice(0, 7)} onClick={() => setMonth(prev)} aria-label="이전 달">
          <Icon name="left" />
        </button>
        <strong>
          {year}년 {m}월
        </strong>
        <button type="button" className="icon-btn" disabled={!hasNext} onClick={() => setMonth(next)} aria-label="다음 달">
          <Icon name="right" />
        </button>
      </div>
      <div className="calendar-grid">
        {[...'일월화수목금토'].map((d) => (
          <span key={d} className="calendar-dow">
            {d}
          </span>
        ))}
        {days.map((ymd, i) => {
          const ok = isPickupDay(ymd, props.method, props.closedDates, now);
          return (
            <button
              key={ymd}
              type="button"
              disabled={!ok}
              aria-pressed={props.value === ymd}
              aria-label={koreanDate(ymd)}
              style={i === 0 ? { gridColumnStart: weekday(ymd) + 1 } : undefined}
              onClick={() => props.onChange(ymd)}
            >
              {Number(ymd.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
