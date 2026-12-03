import { useRef, useState } from 'react';
import { Download, Printer, Mail, Link2, Share2 } from 'lucide-react';
import Button from '../../ui/Button';
import { elementToPdfBlob, printPdfBlob, safeFileName } from '../../../utils/pdfExport';
import { saveBlob } from '../../../api/financeDocsApi';
import { toApiError } from '../../../api/axiosClient';

/** WhatsApp's own icon is not in lucide; a simple glyph keeps the button recognisable. */
function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true" fill="currentColor">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.6a2.8 2.8 0 0 0 1.8-1.3 2.3 2.3 0 0 0 .2-1.3c-.1-.1-.2-.2-.5-.3Z" />
    </svg>
  );
}

/**
 * Download PDF / Print / WhatsApp / E-mail / Copy link for a rendered document.
 *   targetRef   ref to the rendered template element
 *   fileName    PDF file name (without .pdf)
 *   createLink  async () => ({ token }) - a private link, made only when sharing
 *   recipient   { phone, email, name } prefilled for WhatsApp / e-mail
 *   subject     e-mail subject / share title
 */
export default function DocumentActions({ targetRef, fileName, createLink, recipient = {}, subject, onError }) {
  const [busy, setBusy] = useState(null);
  const [copied, setCopied] = useState(false);
  const linkRef = useRef(null);

  const pdf = async () => elementToPdfBlob(targetRef.current);
  const name = `${safeFileName(fileName)}.pdf`;
  const run = async (key, fn) => {
    setBusy(key); onError?.(null);
    try { await fn(); } catch (e) { onError?.(toApiError(e).message || 'Something went wrong. Try again.'); } finally { setBusy(null); }
  };
  async function shareUrl() {
    if (!linkRef.current) {
      const { token } = await createLink();
      linkRef.current = `${window.location.origin}/share/${token}`;
    }
    return linkRef.current;
  }
  const message = (url) => `${recipient.name ? `Dear ${recipient.name},\n` : ''}Please find the ${subject}.\nView / download: ${url}\n(The link works for 30 days.)`;
  const digits = (p) => {
    const d = String(p || '').replace(/\D/g, '');
    return d.length === 10 ? `91${d}` : d;
  };

  const whatsapp = () => {
    const waUrl = (url) => `https://wa.me/${digits(recipient.phone)}?text=${encodeURIComponent(message(url))}`;
    // On a phone, send the PDF itself through the share sheet when the browser allows it.
    const probe = typeof File !== 'undefined' ? new File([''], 'x.pdf', { type: 'application/pdf' }) : null;
    const mobileShare = /Mobi|Android|iPhone/i.test(navigator.userAgent) && navigator.canShare && probe && navigator.canShare({ files: [probe] });
    if (mobileShare) {
      return run('wa', async () => {
        const file = new File([await pdf()], name, { type: 'application/pdf' });
        try {
          await navigator.share({ files: [file], title: subject, text: subject });
        } catch (e) {
          if (e?.name === 'AbortError') return; // closed the share sheet
          window.location.href = waUrl(await shareUrl());
        }
      });
    }
    // Desktop: open the tab now (before any waiting) so the browser doesn't block it.
    const w = window.open('', '_blank');
    return run('wa', async () => {
      try {
        const url = waUrl(await shareUrl());
        if (w) { w.opener = null; w.location.href = url; } else window.location.href = url;
      } catch (e) {
        if (w) w.close();
        throw e;
      }
    });
  };

  const email = () => run('mail', async () => {
    const url = await shareUrl();
    window.location.href = `mailto:${encodeURIComponent(recipient.email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message(url))}`;
  });

  const copy = () => run('copy', async () => {
    const url = await shareUrl();
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" disabled={!!busy} onClick={() => run('dl', async () => saveBlob(await pdf(), name))}>
        <Download className="h-4 w-4" aria-hidden="true" /> {busy === 'dl' ? 'Preparing…' : 'Download PDF'}
      </Button>
      <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => run('print', async () => printPdfBlob(await pdf()))}>
        <Printer className="h-4 w-4" aria-hidden="true" /> {busy === 'print' ? 'Preparing…' : 'Print'}
      </Button>
      {createLink && (
        <>
          <Button size="sm" variant="secondary" disabled={!!busy} onClick={whatsapp}>
            {busy === 'wa' ? <Share2 className="h-4 w-4" aria-hidden="true" /> : <WhatsAppIcon />} WhatsApp
          </Button>
          <Button size="sm" variant="secondary" disabled={!!busy} onClick={email}>
            <Mail className="h-4 w-4" aria-hidden="true" /> E-mail
          </Button>
          <Button size="sm" variant="secondary" disabled={!!busy} onClick={copy}>
            <Link2 className="h-4 w-4" aria-hidden="true" /> {copied ? 'Link copied' : 'Copy link'}
          </Button>
        </>
      )}
    </div>
  );
}
