/**
 * Port of 7aseb-rs/src/platform/print.rs (`print`)
 *
 * Equivalent to PRINT_JS in `src/shared/print.ts`, implemented directly
 * because the renderer's CSP forbids eval/new Function.
 */
export function printReceipt(): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const receipt = document.querySelector<HTMLElement>('.receipt-print-area');
      const renderedWidth = receipt ? receipt.style.width : '';
      const width = /^\d{2,3}mm$/.test(renderedWidth) ? renderedWidth : '80mm';
      let style = document.getElementById('receipt-dynamic-page-style');
      if (!style) {
        style = document.createElement('style');
        style.id = 'receipt-dynamic-page-style';
        document.head.appendChild(style);
      }
      style.textContent = `@media print {
            @page { size: ${width} auto; margin: 0; }
            html, body { width: ${width} !important; }
            .receipt-print-area { width: ${width} !important; }
        }`;
      window.print();
    }),
  );
}
