(x, y, full) => {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const label = clean(el.getAttribute('aria-label') || el.getAttribute('title') ||
    el.innerText || el.value || el.getAttribute('placeholder') || el.id);
  const out = {
    tag: el.tagName.toLowerCase(),
    id: el.id || '',
    classes: Array.from(el.classList || []).slice(0, 8),
    role: el.getAttribute('role') || '',
    label,
    rect: [r.x, r.y, r.width, r.height],
  };
  if (!full) return out;
  const cs = getComputedStyle(el);
  const esc = value => (window.CSS && CSS.escape) ? CSS.escape(value) : String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  const selector = (() => {
    if (el.id) return '#' + esc(el.id);
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 4) {
      let part = node.tagName.toLowerCase();
      if (node.id) { parts.unshift('#' + esc(node.id)); break; }
      const classes = Array.from(node.classList || []).filter(c => !c.startsWith('lantern-')).slice(0, 2);
      if (classes.length) part += '.' + classes.map(esc).join('.');
      const parent = node.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter(child => child.tagName === node.tagName);
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(' > ');
  })();
  out.selector = selector;
  out.text = clean(el.innerText || el.value || '').slice(0, 400);
  out.html = String(el.outerHTML || '').slice(0, 1800);
  out.parent = el.parentElement ? el.parentElement.tagName.toLowerCase() +
    (el.parentElement.id ? '#' + el.parentElement.id : '') : '';
  out.styles = {
    color: cs.color,
    background: cs.backgroundColor,
    fontSize: cs.fontSize,
    fontWeight: cs.fontWeight,
    lineHeight: cs.lineHeight,
    display: cs.display,
    position: cs.position,
    width: cs.width,
    height: cs.height,
    padding: cs.padding,
    margin: cs.margin,
    border: cs.border,
    borderRadius: cs.borderRadius,
    textAlign: cs.textAlign,
    gap: cs.gap,
    flexDirection: cs.flexDirection,
  };
  return out;
}
