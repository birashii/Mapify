/**
 * Mapify™ Mascot Asset System (birashii.dev)
 * Consistent master chicken character with 4 live commute phases:
 * idle | walking | running | transit
 */
window.MapifyMascot = (() => {
  const SVG_TEMPLATE = `
  <svg class="mascot-svg" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
    <ellipse class="m-shadow" cx="60" cy="110" rx="28" ry="6" fill="rgba(0,0,0,0.32)" />
    <g class="m-char">
      <rect x="24" y="64" width="20" height="28" rx="9" fill="#18181b" stroke="#09090b" stroke-width="3" />
      <ellipse class="m-foot-l" cx="49" cy="103" rx="8" ry="5" fill="#ff7a00" stroke="#111113" stroke-width="2.8" />
      <ellipse class="m-foot-r" cx="71" cy="103" rx="8" ry="5" fill="#ff7a00" stroke="#111113" stroke-width="2.8" />
      <rect x="37" y="64" width="46" height="36" rx="16" fill="#ff5500" stroke="#111113" stroke-width="3.2" />
      <line x1="60" y1="67" x2="60" y2="99" stroke="#111113" stroke-width="2.6" />
      <path d="M71 75c-2.2 0-4 1.8-4 4 0 3 4 6.5 4 6.5s4-3.5 4-6.5c0-2.2-1.8-4-4-4zm0 5.4a1.4 1.4 0 1 1 0-2.8 1.4 1.4 0 0 1 0 2.8z" fill="#fff7ed" />
      <ellipse class="m-wing-l" cx="35" cy="79" rx="8" ry="11" transform="rotate(15 35 79)" fill="#ff5500" stroke="#111113" stroke-width="3" />
      <ellipse class="m-wing-r" cx="85" cy="79" rx="8" ry="11" transform="rotate(-15 85 79)" fill="#ff5500" stroke="#111113" stroke-width="3" />
      <circle cx="60" cy="50" r="26" fill="#fff7ed" stroke="#111113" stroke-width="3.2" />
      <ellipse cx="43" cy="56" rx="4.5" ry="2.6" fill="rgba(255,122,0,0.35)" />
      <ellipse cx="77" cy="56" rx="4.5" ry="2.6" fill="rgba(255,122,0,0.35)" />
      <path d="M58 14c-3-4-9-2-8 4-4-1-6 4-3 7h22c4-3 2-9-3-8 1-4-4-7-8-3z" fill="#ef4444" stroke="#111113" stroke-width="2.8" stroke-linejoin="round" />
      <path d="M33 42c2-15 13-22 27-22s25 7 27 22c-16-4-38-4-54 0z" fill="#18181b" stroke="#09090b" stroke-width="3.2" stroke-linejoin="round" />
      <path d="M32 42c16-4 40-4 56 0" stroke="#27272a" stroke-width="4" stroke-linecap="round" />
      <path d="M60 25c-3 0-5.4 2.4-5.4 5.4 0 4 5.4 8.6 5.4 8.6s5.4-4.6 5.4-8.6c0-3-2.4-5.4-5.4-5.4zm0 7.3a1.9 1.9 0 1 1 0-3.8 1.9 1.9 0 0 1 0 3.8z" fill="#ff5500" />
      <circle cx="49" cy="51" r="4" fill="#111113" />
      <circle cx="47.8" cy="49.6" r="1.4" fill="#ffffff" />
      <circle cx="71" cy="51" r="4" fill="#111113" />
      <circle cx="69.8" cy="49.6" r="1.4" fill="#ffffff" />
      <path d="M55 56c2.5-2.5 7.5-2.5 10 0 1 1 0 3-2 4-2 1-4 1-6 0-2-1-3-3-2-4z" fill="#ff7a00" stroke="#111113" stroke-width="2.4" stroke-linejoin="round" />
    </g>
  </svg>`;

  function mount(el, phase = 'idle') {
    if (!el) return;
    el.innerHTML = SVG_TEMPLATE;
    setPhase(el, phase);
  }

  function setPhase(el, phase) {
    if (!el) return;
    el.classList.remove('phase-idle', 'phase-walking', 'phase-running', 'phase-transit');
    el.classList.add(`phase-${phase}`);
  }

  function phaseFromSpeed(speedKmh) {
    if (speedKmh >= 15) return { key: 'transit', label: 'On Transit' };
    if (speedKmh >= 7) return { key: 'running', label: 'Running' };
    if (speedKmh >= 1.2) return { key: 'walking', label: 'Walking' };
    return { key: 'idle', label: 'Idle' };
  }

  return { mount, setPhase, phaseFromSpeed };
})();
