// Inline SVG icon set (stroke-based, 24×24). No icon font, no CDN.
// icon("power", 16) → "<svg …>…</svg>"
(function () {
  const P = {
    power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>',
    cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
    load: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 21h16"/>',
    unload: '<path d="M12 21V9"/><path d="M7 14l5-5 5 5"/><path d="M4 3h16"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>',
    check: '<path d="M5 12l5 5L20 7"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 10h8M8 13h5"/>',
    vector:
      '<circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6.5 17.5l11-11M7 19h9"/>',
    memory:
      '<rect x="3" y="6" width="18" height="11" rx="1.5"/><path d="M7 6v11M11 6v11M15 6v11M5 20h14"/>',
    live: '<path d="M4.9 16.5a9 9 0 0 1 0-9M19.1 7.5a9 9 0 0 1 0 9M8.2 14.2a4.5 4.5 0 0 1 0-4.4M15.8 9.8a4.5 4.5 0 0 1 0 4.4"/><circle cx="12" cy="12" r="1.2"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    pulse: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
    terminal: '<path d="M4 6l6 6-6 6M12 18h8"/>',
    box: '<path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    spark:
      '<path d="M12 3v5M12 16v5M3 12h5M16 12h5M6.3 6.3l2.8 2.8M14.9 14.9l2.8 2.8M6.3 17.7l2.8-2.8M14.9 9.1l2.8-2.8"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    zap: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    orbit: '<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="10" ry="4.5"/>',
    command: '<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z"/>',
  };
  window.ICONS = P;
  window.icon = (name, size = 16, extra = "") =>
    `<svg class="i i-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${P[name] ?? ""}</svg>`;
})();
