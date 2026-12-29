import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installAliveSurface } from './aliveSurface';

let cleanup: (() => void) | undefined;
let frames: Map<number, FrameRequestCallback>;
let shell: HTMLElement;
let host: HTMLElement;
let row: HTMLElement;

function move(target: Element, x = 60, y = 80): void {
  target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
}

function paint(): void {
  const callbacks = [...frames.values()];
  frames.clear();
  for (const callback of callbacks) callback(0);
}

beforeEach(() => {
  frames = new Map();
  let nextFrame = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
  document.body.innerHTML = '<div class="app-shell"><div class="rk-page__body"><div class="rk-row">Account</div><button class="ram-btn--primary">Launch</button></div></div>';
  shell = document.querySelector<HTMLElement>('.app-shell')!;
  host = document.querySelector<HTMLElement>('.rk-page__body')!;
  row = document.querySelector<HTMLElement>('.rk-row')!;
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 300, 200));
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 50, 280, 40));
  cleanup = installAliveSurface();
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('delegated hover effects', () => {
  it('coalesces pointer bursts without invalidating shell or list styles', () => {
    for (let i = 0; i < 30; i++) move(row, 60 + i);
    expect(frames.size).toBe(1);
    expect(row.getBoundingClientRect).not.toHaveBeenCalled();
    paint();
    const rail = host.querySelector<HTMLElement>('.rk-hover-rail')!;
    expect(rail.style.transform).toBe('translate3d(10px, 30px, 0)');
    expect(rail.style.width).toBe('280px');
    expect(rail.style.height).toBe('40px');
    expect(rail.style.opacity).toBe('1');
    expect(shell.hasAttribute('style')).toBe(false);
    expect(host.hasAttribute('style')).toBe(false);
    expect(row.getBoundingClientRect).toHaveBeenCalledTimes(1);

    move(row, 120);
    paint();
    expect(row.getBoundingClientRect).toHaveBeenCalledTimes(1);
    expect(host.querySelectorAll('.rk-hover-rail')).toHaveLength(1);
  });

  it('measures before writing when entering a different sheen surface', () => {
    const surface = host.querySelector<HTMLElement>('button')!;
    const order: string[] = [];
    vi.spyOn(surface, 'getBoundingClientRect').mockImplementation(() => {
      order.push('measure');
      return new DOMRect(40, 50, 100, 40);
    });
    vi.spyOn(surface.style, 'setProperty').mockImplementation(() => { order.push('write'); });
    move(surface);
    paint();
    expect(order).toEqual(['measure', 'write', 'write']);
  });

  it('cancels stale pointer work on scroll, remeasures, and tears down the rail', () => {
    move(row);
    paint();
    const rail = host.querySelector<HTMLElement>('.rk-hover-rail')!;
    move(row);
    host.dispatchEvent(new Event('scroll'));
    expect(frames.size).toBe(0);
    expect(rail.style.opacity).toBe('0');
    move(row);
    paint();
    expect(row.getBoundingClientRect).toHaveBeenCalledTimes(2);
    cleanup?.();
    expect(rail.isConnected).toBe(false);
    move(row);
    expect(frames.size).toBe(0);
  });

  it('leaves reduced-motion hover to CSS', () => {
    cleanup?.();
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    })));
    cleanup = installAliveSurface();
    move(row);
    expect(frames.size).toBe(0);
    expect(host.querySelector('.rk-hover-rail')).toBeNull();
  });
});
