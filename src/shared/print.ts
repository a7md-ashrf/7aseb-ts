/**
 * Port of 7aseb-rs/src/platform/print.rs
 *
 * JavaScript that opens the system print dialog for the receipt area.
 * The page rule follows the rendered receipt (58/80 mm), and two animation
 * frames give the UI time to mount a newly committed sale's receipt first.
 */
export const PRINT_JS = `
(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
        const receipt = document.querySelector('.receipt-print-area');
        const renderedWidth = receipt ? receipt.style.width : '';
        const width = /^\\d{2,3}mm$/.test(renderedWidth) ? renderedWidth : '80mm';
        let style = document.getElementById('receipt-dynamic-page-style');
        if (!style) {
            style = document.createElement('style');
            style.id = 'receipt-dynamic-page-style';
            document.head.appendChild(style);
        }
        style.textContent = \`@media print {
            @page { size: \${width} auto; margin: 0; }
            html, body { width: \${width} !important; }
            .receipt-print-area { width: \${width} !important; }
        }\`;
        window.print();
    }));
})();
`;
