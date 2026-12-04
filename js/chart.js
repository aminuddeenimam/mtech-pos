// Tiny SVG charts (area + bars) with hover tips and draw-in animation
import { compact, esc } from './util.js';

export function areaChart(el, points, { height = 180, color = 'var(--gold)', fmt = compact, label = (p) => p.label } = {}) {
  if (!points.length) { el.innerHTML = '<div class="muted small center" style="padding:40px 0">No data yet for this period</div>'; return; }
  const w = Math.max(el.clientWidth || 600, 280); const h = height; const pad = { l: 6, r: 6, t: 14, b: 22 };
  const max = Math.max(...points.map((p) => p.value), 1);
  const x = (i) => pad.l + (points.length === 1 ? (w - pad.l - pad.r) / 2 : (i * (w - pad.l - pad.r)) / (points.length - 1));
  const y = (v) => pad.t + (h - pad.t - pad.b) * (1 - v / max);
  let d = '';
  points.forEach((p, i) => {
    if (!i) { d = `M${x(0)},${y(p.value)}`; return; }
    const cx = (x(i - 1) + x(i)) / 2;
    d += ` C${cx},${y(points[i - 1].value)} ${cx},${y(p.value)} ${x(i)},${y(p.value)}`;
  });
  const area = `${d} L${x(points.length - 1)},${h - pad.b} L${x(0)},${h - pad.b} Z`;
  const id = 'g' + Math.random().toString(36).slice(2, 7);
  const step = Math.ceil(points.length / 7);
  el.style.position = 'relative';
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="overflow:visible">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${[0.25, 0.5, 0.75].map((f) => `<line x1="${pad.l}" x2="${w - pad.r}" y1="${pad.t + (h - pad.t - pad.b) * f}" y2="${pad.t + (h - pad.t - pad.b) * f}" stroke="var(--line)" stroke-dasharray="4 4"/>`).join('')}
    <path d="${area}" fill="url(#${id})" style="opacity:0;animation:fade .8s .3s forwards reverse"/>
    <path d="${d}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" pathLength="1" style="stroke-dasharray:1;stroke-dashoffset:1;animation:draw 1.1s cubic-bezier(.2,.8,.2,1) forwards"/>
    ${points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.value)}" r="4" fill="var(--glass-strong)" stroke="${color}" stroke-width="2.5" data-i="${i}" style="cursor:pointer"/>`).join('')}
    ${points.map((p, i) => (i % step === 0 || i === points.length - 1 ? `<text x="${x(i)}" y="${h - 4}" text-anchor="middle" font-size="10.5" fill="var(--ink-3)">${esc(label(p))}</text>` : '')).join('')}
  </svg><div class="chart-tip hide"></div>`;
  el.querySelector('path:nth-of-type(1)').style.animation = 'none';
  el.querySelector('path:nth-of-type(1)').style.opacity = 1;
  const tip = el.querySelector('.chart-tip');
  el.querySelectorAll('circle').forEach((c) => {
    c.addEventListener('mouseenter', () => {
      const p = points[c.dataset.i]; tip.classList.remove('hide');
      tip.textContent = `${p.tip || label(p)}: ${fmt(p.value)}`;
      tip.style.left = (Number(c.getAttribute('cx')) / w) * 100 + '%'; tip.style.top = c.getAttribute('cy') + 'px';
    });
    c.addEventListener('mouseleave', () => tip.classList.add('hide'));
  });
}

export function barChart(el, points, { height = 180, color = 'var(--navy-3)', fmt = compact } = {}) {
  if (!points.length) { el.innerHTML = '<div class="muted small center" style="padding:40px 0">No data yet</div>'; return; }
  const max = Math.max(...points.map((p) => Math.abs(p.value)), 1);
  el.innerHTML = `<div style="display:flex;align-items:flex-end;gap:6px;height:${height}px;padding-top:16px">
    ${points.map((p, i) => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;height:100%;justify-content:flex-end;min-width:0" title="${esc(p.label)}: ${esc(fmt(p.value))}">
      <div class="tiny muted" style="white-space:nowrap">${p.value ? fmt(p.value) : ''}</div>
      <div style="width:100%;max-width:38px;border-radius:9px 9px 4px 4px;background:${p.color || color};height:0;transition:height .9s cubic-bezier(.2,.8,.2,1) ${i * 40}ms" data-h="${(Math.abs(p.value) / max) * (height - 40)}"></div>
      <div class="tiny muted ellipsis" style="max-width:100%">${esc(p.label)}</div></div>`).join('')}</div>`;
  requestAnimationFrame(() => requestAnimationFrame(() => el.querySelectorAll('[data-h]').forEach((b) => { b.style.height = b.dataset.h + 'px'; })));
}
