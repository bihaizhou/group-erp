// Keep the source controls, tab order and native table semantics. Only annotate
// ordinary single-header records. Calendars and matrix layouts keep their grid.
export function observeMobileRecords(root: HTMLElement) {
  const phone = window.matchMedia('(max-width: 767px)');
  let frame = 0;
  function annotate() {
    frame = 0;
    for (const table of root.querySelectorAll<HTMLTableElement>(
      'table[data-slot="table"],table[data-mobile-ledger]',
    )) {
      const head = table.tHead;
      if (
        !head ||
        head.rows.length !== 1 ||
        table.closest('[role="grid"],[data-keep-grid]')
      )
        continue;
      const headers = Array.from(head.rows[0].cells);
      if (headers.length < 3 || headers.some((cell) => cell.colSpan !== 1))
        continue;
      table.dataset.records = 'true';
      const labels = headers.map(
        (cell) =>
          cell.textContent?.trim() || cell.getAttribute('aria-label') || '',
      );
      for (const body of Array.from(table.tBodies)) {
        for (const row of Array.from(body.rows)) {
          for (const cell of Array.from(row.cells)) {
            const label =
              cell.colSpan === 1 ? labels[cell.cellIndex] || '' : '';
            if (cell.dataset.label !== label) {
              cell.dataset.label = label;
              // Long translated headings get their own line.
              cell.toggleAttribute(
                'data-full-label',
                Array.from(label).reduce(
                  (width, c) => width + (c.charCodeAt(0) > 255 ? 2 : 1),
                  0,
                ) > 12,
              );
            }
          }
        }
      }
    }
  }
  const observer = new MutationObserver(() => {
    if (!frame) frame = requestAnimationFrame(annotate);
  });
  function update() {
    observer.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    if (!phone.matches) return;
    annotate();
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }
  phone.addEventListener('change', update);
  update();
  return () => {
    phone.removeEventListener('change', update);
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}
