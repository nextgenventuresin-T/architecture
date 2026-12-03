/**
 * Turn a rendered document (invoice, purchase order, payslip) into an A4 PDF in the browser.
 * The libraries load only when first used, so they don't slow the rest of the app.
 */
export async function elementToPdfBlob(element) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const canvas = await html2canvas(element, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = 6;
  const imgW = pageW - margin * 2;
  const imgH = (canvas.height * imgW) / canvas.width;
  const usableH = pageH - margin * 2;
  if (imgH <= usableH) {
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', margin, margin, imgW, imgH);
  } else {
    // Long documents: slice the canvas page by page.
    const pxPerMm = canvas.width / imgW;
    const sliceH = Math.floor(usableH * pxPerMm);
    for (let y = 0, page = 0; y < canvas.height; y += sliceH, page += 1) {
      const part = document.createElement('canvas');
      part.width = canvas.width;
      part.height = Math.min(sliceH, canvas.height - y);
      part.getContext('2d').drawImage(canvas, 0, y, canvas.width, part.height, 0, 0, canvas.width, part.height);
      if (page) pdf.addPage();
      pdf.addImage(part.toDataURL('image/jpeg', 0.95), 'JPEG', margin, margin, imgW, part.height / pxPerMm);
    }
  }
  return pdf.output('blob');
}

/** Open the PDF in a new tab and start printing. */
export function printPdfBlob(blob) {
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  if (w) w.addEventListener('load', () => { try { w.print(); } catch { /* the PDF viewer prints */ } });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const safeFileName = (s) => String(s || 'document').replace(/[^\w.\- ]+/g, '-').replace(/-+/g, '-');
