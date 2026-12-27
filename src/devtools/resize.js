/*
 * This file is part of the Symfony package.
 *
 * (c) Fabien Potencier <fabien@symfony.com>
 *
 * For the full copyright and license information, please view the LICENSE
 * file that was distributed with this source code.
 */

// Resizable panes, width kept per browser profile.
const WIDTH_KEY = 'symfony-devtools.requests-width';
// In pixels; the default matches --requests-width in panel.css.
const MIN_LIST = 220;
const DEFAULT_LIST = 340;
const MIN_PROFILE = 320;

/**
 * @param {{ split: HTMLElement, divider: HTMLElement, frame: HTMLElement }} el  The panes and the
 *   divider between them; the frame stops taking pointer events while dragging.
 */
export function installResize(el) {
  const minimum = () => Math.min(MIN_LIST, Math.max(0, el.split.clientWidth - 1));
  /** @param {number} width */
  const clampWidth = (width) =>
    Math.min(
      Math.max(minimum(), Number.isFinite(width) ? width : DEFAULT_LIST),
      Math.max(minimum(), el.split.clientWidth - MIN_PROFILE),
    );
  try {
    const saved = localStorage.getItem(WIDTH_KEY);
    if (saved) {
      el.split.style.setProperty('--requests-width', `${clampWidth(Number(saved))}px`);
    }
  } catch {
    // storage unavailable, default width
  }

  const updateDivider = () => {
    const width = Number.parseInt(getComputedStyle(el.split).getPropertyValue('--requests-width'), 10) || DEFAULT_LIST;
    el.divider.setAttribute('aria-valuenow', String(width));
    el.divider.setAttribute('aria-valuemin', String(minimum()));
    el.divider.setAttribute('aria-valuemax', String(Math.max(minimum(), el.split.clientWidth - MIN_PROFILE)));
  };
  updateDivider();
  let dragging = false;
  el.divider.addEventListener('pointerdown', (event) => {
    dragging = true;
    el.divider.classList.add('active');
    el.divider.setPointerCapture(event.pointerId);
    el.frame.style.pointerEvents = 'none';
  });
  el.divider.addEventListener('pointermove', (event) => {
    if (!dragging) {
      return;
    }
    const width = clampWidth(event.clientX);
    el.split.style.setProperty('--requests-width', `${width}px`);
    updateDivider();
  });
  const stop = () => {
    if (!dragging) {
      return;
    }
    dragging = false;
    el.divider.classList.remove('active');
    el.frame.style.pointerEvents = '';
    saveWidth();
  };
  const saveWidth = () => {
    try {
      localStorage.setItem(WIDTH_KEY, String(Number.parseInt(el.split.style.getPropertyValue('--requests-width'), 10)));
    } catch {
      // storage unavailable, width lives for this session
    }
  };
  el.divider.addEventListener('pointerup', stop);
  el.divider.addEventListener('pointercancel', stop);
  el.divider.addEventListener('keydown', (event) => {
    const delta = /** @type {Record<string, number | undefined>} */ ({ ArrowLeft: -20, ArrowRight: 20 })[event.key];
    if (!delta) {
      return;
    }
    event.preventDefault();
    const current =
      Number.parseInt(getComputedStyle(el.split).getPropertyValue('--requests-width'), 10) || DEFAULT_LIST;
    const width = clampWidth(current + delta);
    el.split.style.setProperty('--requests-width', `${width}px`);
    updateDivider();
    saveWidth();
  });
}
