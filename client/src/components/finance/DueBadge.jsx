import { fmtDocDate } from './docs/BillTemplate';

/** Due date with how far away it is: overdue (red), due within 7 days (amber), later (grey), paid (green). */
export default function DueBadge({ dueDate, daysToDue, state, compact = false }) {
  if (!dueDate) return <span className="text-slate-400">-</span>;
  const tone = state === 'paid' ? 'text-emerald-700' : state === 'overdue' ? 'text-red-700' : state === 'due_soon' ? 'text-amber-700' : 'text-slate-600';
  const note = state === 'paid' ? 'paid'
    : daysToDue == null ? ''
      : daysToDue < 0 ? `${-daysToDue}d overdue` : daysToDue === 0 ? 'due today' : `in ${daysToDue}d`;
  return (
    <span className={`whitespace-nowrap ${tone}`}>
      {fmtDocDate(dueDate)}
      {note && <span className={`ml-1 ${compact ? 'text-[10px]' : 'text-[11px]'} font-semibold`}>({note})</span>}
    </span>
  );
}
