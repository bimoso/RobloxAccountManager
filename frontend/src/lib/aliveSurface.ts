/** Delegated hover effects, isolated from the shell and the list's descendants. */
const SHEEN_SELECTOR = '.rk-panel, .rk-card, .acc-card, .rk-stat, .pkg-card, .ram-btn--primary';
const RAIL_HOST_SELECTOR = '.rk-page__body';

/** Install once; batch pointer samples and measure before changing styles. */
export function installAliveSurface(): () => void {
  let activeRow: HTMLElement | null = null;
  let activeSurface: HTMLElement | null = null;
  let rail: HTMLDivElement | null = null;
  let pending: { x: number; y: number; target: Element } | null = null;
  let frame = 0;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  const clearRail = (): void => {
    if (rail) rail.style.opacity = '0';
    activeRow = null;
  };

  const clearSheen = (): void => {
    activeSurface?.style.removeProperty('--mx');
    activeSurface?.style.removeProperty('--my');
    activeSurface = null;
  };

  const reset = (): void => {
    pending = null;
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    clearRail();
    clearSheen();
  };

  const apply = (): void => {
    frame = 0;
    const sample = pending;
    pending = null;
    if (!sample || !sample.target.isConnected) return;

    const row = sample.target.closest<HTMLElement>('[data-rail-row]')
      ?? sample.target.closest<HTMLElement>('.rk-row');
    const host = row?.closest<HTMLElement>(RAIL_HOST_SELECTOR) ?? null;
    const surface = sample.target.closest<HTMLElement>(SHEEN_SELECTOR);

    // Complete every layout read before writing: the old read/write/read
    // sequence forced a synchronous style/layout flush on each pointer frame.
    const movedRow = row !== activeRow || host !== rail?.parentElement;
    const rowBox = row && host && movedRow ? row.getBoundingClientRect() : null;
    const hostBox = rowBox ? host!.getBoundingClientRect() : null;
    const x = rowBox && hostBox ? rowBox.left - hostBox.left + host!.scrollLeft : 0;
    const y = rowBox && hostBox ? rowBox.top - hostBox.top + host!.scrollTop : 0;
    const surfaceBox = surface?.getBoundingClientRect();

    if (row && host) {
      if (rowBox) {
        if (!rail) {
          rail = document.createElement('div');
          rail.className = 'rk-hover-rail';
          rail.setAttribute('aria-hidden', 'true');
        }
        if (rail.parentElement !== host) host.appendChild(rail);
        // A dedicated leaf avoids invalidating every row via inherited CSS
        // variables on their shared scroll container.
        rail.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
        rail.style.width = `${Math.round(rowBox.width)}px`;
        rail.style.height = `${Math.round(rowBox.height)}px`;
        rail.style.opacity = '1';
        activeRow = row;
      }
    } else {
      clearRail();
    }

    if (surface && surfaceBox) {
      if (activeSurface !== surface) clearSheen();
      const mx = `${Math.round(sample.x - surfaceBox.left)}px`;
      const my = `${Math.round(sample.y - surfaceBox.top)}px`;
      if (surface.style.getPropertyValue('--mx') !== mx) surface.style.setProperty('--mx', mx);
      if (surface.style.getPropertyValue('--my') !== my) surface.style.setProperty('--my', my);
      activeSurface = surface;
    } else {
      clearSheen();
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (reducedMotion?.matches || event.pointerType === 'touch' || !(event.target instanceof Element)) return;
    pending = { x: event.clientX, y: event.clientY, target: event.target };
    if (!frame) frame = window.requestAnimationFrame(apply);
  };

  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerleave', reset);
  document.addEventListener('scroll', reset, { passive: true, capture: true });
  window.addEventListener('resize', reset);
  window.addEventListener('blur', reset);
  reducedMotion?.addEventListener('change', reset);

  return () => {
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerleave', reset);
    document.removeEventListener('scroll', reset, true);
    window.removeEventListener('resize', reset);
    window.removeEventListener('blur', reset);
    reducedMotion?.removeEventListener('change', reset);
    reset();
    rail?.remove();
  };
}
