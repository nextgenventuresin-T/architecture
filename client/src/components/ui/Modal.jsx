import { useEffect } from 'react';
import { X } from 'lucide-react';

const SIZES = {
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
  '2xl': 'sm:max-w-6xl',
  full: 'sm:max-w-[95vw]',
};

/** Dialog used for assign-team and confirm-delete. Escape and backdrop close it. */
export default function Modal({ isOpen, onClose, title, description, children, footer, size = 'md' }) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-slate-950/65 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative w-full max-w-lg overflow-hidden rounded-t-2xl border-2 border-brand-600 bg-card shadow-2xl ring-4 ring-brand-200/60 sm:rounded-2xl ${SIZES[size] ?? SIZES.md}`}
      >
        <div className="flex items-start justify-between gap-4 bg-brand-600 px-5 py-4 text-white">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-white">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-white/85">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/15 text-white hover:bg-white hover:text-brand-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto px-5 py-4">{children}</div>

        {footer && <div className="flex flex-wrap justify-end gap-2 border-t-2 border-brand-100 bg-brand-50 px-5 py-4">{footer}</div>}
      </div>
    </div>
  );
}
