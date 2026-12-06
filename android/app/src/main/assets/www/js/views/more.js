import { icon } from '../ui.js';
import { NAV } from '../app.js';

export async function render(el) {
  el.innerHTML = `<div class="page-head"><div><h1>More tools</h1><p>Analysis modules, map, history and settings.</p></div></div>
    <div class="more-grid">${NAV.filter((n) => !n.primary).map((n) => `<a href="#/${n.id}">${icon(n.icon, 26)}<b>${n.label}</b></a>`).join('')}</div>`;
}
