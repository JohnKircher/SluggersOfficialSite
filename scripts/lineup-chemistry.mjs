import { miiChemistry } from '../all-star/mii-chemistry.mjs';

// The draft table uses league names. These two All-Stars have different display names.
const draftName = row => ({ 'king-k-rool': 'King K Rool', pianta: 'Pianta' })[row.id] ?? row.name;
const slotOf = row => row.miiSlot ?? (row.mii && row.color && row.gender ? row : null);
const kinds = { good: 'Good', bad: 'Hate', neutral: 'Neutral', pending: 'Mii pending', unknown: 'Unavailable' };

export async function loadChemistry() {
  try {
    const response = await fetch('/data/chemistry.json');
    if (response.ok) return await response.json();
  } catch { /* A missing table must never prevent submitting a lineup. */ }
  return null;
}

export function connection(table, a, b) {
  if (!a || !b || a.id === b.id) return 'unknown';
  if (a.mii || b.mii) {
    const [mii, other] = a.mii ? [a, b] : [b, a];
    const rating = miiChemistry(slotOf(mii), other, slotOf(other));
    if (!rating) return 'pending';
    return ['bad', 'neutral', 'good'][rating.toTeammate] ?? 'unknown';
  }
  const [left, right] = [draftName(a), draftName(b)];
  if (!table?.[left] || !table[right]) return 'unknown';
  if (table[left].likes.includes(right) || table[right].likes.includes(left)) return 'good';
  if (table[left].hates.includes(right) || table[right].hates.includes(left)) return 'bad';
  return 'neutral';
}

export function rosterLinks(table, row, roster) {
  const links = { good: [], bad: [], pending: [] };
  for (const teammate of roster) {
    if (row.id === teammate.id) continue;
    links[connection(table, row, teammate)]?.push(teammate);
  }
  return links;
}

// An undrafted named Mii has no color yet. Show one achievable option, never count it as a saved link.
export function miiSuggestion(table, row, roster, colors) {
  if (!row.mii || slotOf(row)) return null;
  let best = null;
  for (const color of colors) {
    const candidate = { ...row, miiSlot: { color, gender: 'male' } };
    const targets = rosterLinks(table, candidate, roster.filter(other => !other.mii)).good;
    if (targets.length > (best?.targets.length ?? 0)) best = { color, targets };
  }
  return best;
}

export function fieldPairs(table, assignments) {
  return assignments.flatMap((from, index) => assignments.slice(index + 1).flatMap(to => {
    const kind = connection(table, from.player, to.player);
    return kind === 'good' || kind === 'bad' ? [{ from, to, kind }] : [];
  }));
}

export function battingLinks(table, order) {
  return order.map((player, i) => {
    const next = order[(i + 1) % order.length];
    return { player, next, kind: connection(table, player, next) };
  });
}

function element(tag, css, text) {
  const node = document.createElement(tag);
  node.className = css;
  if (text != null) node.textContent = text;
  return node;
}

const anchors = { LF: [16, 21], CF: [50, 11], RF: [84, 21], SS: [33, 40], '2B': [67, 40],
  '3B': [16, 60], P: [50, 64], '1B': [84, 60], C: [50, 88] };

function svg(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

// Prefer a shallow curve unless it runs under an unrelated player card.
function linkPath(from, to) {
  const [x1, y1] = anchors[from];
  const [x2, y2] = anchors[to];
  const dx = x2 - x1, dy = y2 - y1;
  const others = Object.keys(anchors).filter(position => position !== from && position !== to);
  let bestScore = Infinity, path;
  for (const bend of [.1, -.1, .28, -.28, .45, -.45, .62, -.62]) {
    const cx = (x1 + x2) / 2 - dy * bend;
    const cy = (y1 + y2) / 2 + dx * bend;
    let score = Math.abs(bend);
    for (let i = 1; i < 20; i++) {
      const t = i / 20, s = 1 - t;
      const x = s * s * x1 + 2 * t * s * cx + t * t * x2;
      const y = s * s * y1 + 2 * t * s * cy + t * t * y2;
      if (x < 2 || x > 98 || y < 2 || y > 98) score += 100;
      for (const key of others) {
        const [ox, oy] = anchors[key];
        if (Math.abs(x - ox) < 14 && Math.abs(y - oy) < 9) score++;
      }
    }
    if (score < bestScore) {
      bestScore = score;
      path = ['M', x1, y1, 'Q', cx, cy, x2, y2].join(' ');
    }
    if (score < 1) break;
  }
  return path;
}

function fieldGraphic() {
  const field = svg('svg', { class: 'chem-grass', viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  field.append(
    svg('path', { d: 'M50 89L1 33Q50 -22 99 33Z', class: 'chem-turf' }),
    svg('path', { d: 'M50 89L18 58Q50 12 82 58Z', class: 'chem-infield' }),
    svg('path', { d: 'M50 80L30 60L50 41L70 60Z', class: 'chem-turf' }),
    svg('path', { d: 'M50 89L21 60L50 33L79 60ZM1 33L50 89L99 33', class: 'chem-chalk' }),
    svg('circle', { cx: 50, cy: 63, r: 6, class: 'chem-infield' }),
  );
  for (const [x, y] of [[50, 33], [21, 60], [79, 60], [50, 89]]) {
    field.append(svg('rect', { x: x - 1.3, y: y - 1.3, width: 2.6, height: 2.6,
      fill: '#fff4cf', transform: 'rotate(45 ' + x + ' ' + y + ')' }));
  }
  field.append(svg('g', { class: 'chem-paths' }));
  return field;
}

function drawLinks(layer, pairs) {
  const paths = document.createDocumentFragment();
  for (const { from, to, kind } of pairs) {
    const d = linkPath(from.position, to.position);
    paths.append(svg('path', { d, class: 'chem-link-shadow' }), svg('path', { d, class: 'chem-link chem-' + kind }));
  }
  layer.replaceChildren(paths);
}

export function renderFieldLinks(root, table, assignments) {
  root.classList.add('chem-diamond');
  // Keep the field and position controls mounted across All-Star swaps.
  // Only the paths need to change when a player moves or a filter changes.
  if (!root.querySelector(':scope > .chem-grass')) root.prepend(fieldGraphic());
  const layer = root.querySelector('.chem-paths');
  const slots = [...root.querySelectorAll(':scope > label')];
  slots.forEach((field, i) => {
    const { position } = assignments[i];
    if (field.dataset.position === position) return;
    field.dataset.position = position;
    const [left, top] = anchors[position];
    field.style.left = left + '%';
    field.style.top = top + '%';
    field.firstChild.replaceWith(element('span', 'chem-position', position));
  });
  const pairs = fieldPairs(table, assignments);
  const previous = root.nextElementSibling?.classList.contains('chem-guide') ? root.nextElementSibling : null;
  const selected = previous?.querySelector('select')?.value ?? '';
  const guide = element('div', 'chem-guide');
  const toolbar = element('div', 'chem-toolbar');
  const focus = element('select', 'chem-focus');
  focus.setAttribute('aria-label', 'Show chemistry links for a position');
  focus.append(new Option('All positions', ''), ...assignments.map(({ position, player }) =>
    new Option(position + ' · ' + player.name, position)));
  focus.value = selected;
  const legend = element('div', 'chem-key');
  legend.setAttribute('aria-live', 'polite');
  toolbar.append(focus, legend);
  guide.append(toolbar);
  const details = element('details', 'chem-details');
  details.open = Boolean(previous?.querySelector('details')?.open);
  const summary = element('summary', '', 'See linked players');
  const list = element('ul', 'chem-pairs');
  details.append(summary, list);
  guide.append(details);
  if (!table) guide.append(element('p', 'chem-note', 'The character chemistry table could not load.'));
  if (assignments.some(({ player }) => player.mii && !slotOf(player))) {
    guide.append(element('p', 'chem-note', 'Mii links appear after colors and genders are saved.'));
  }
  if (previous) previous.replaceWith(guide);
  else root.after(guide);
  function update() {
    const shown = pairs.filter(({ from, to }) => !focus.value || [from.position, to.position].includes(focus.value));
    drawLinks(layer, shown);
    legend.replaceChildren(...['good', 'bad'].map(kind => element('span', 'chem-' + kind,
      kinds[kind] + ' ' + shown.filter(pair => pair.kind === kind).length)));
    const highlight = new Set(shown.flatMap(pair => [pair.from.position, pair.to.position]));
    for (const field of slots) {
      field.classList.toggle('chem-selected', field.dataset.position === focus.value);
      field.classList.toggle('chem-muted', Boolean(focus.value) && !highlight.has(field.dataset.position)
        && field.dataset.position !== focus.value);
    }
    list.replaceChildren(...shown.map(({ from, to, kind }) => {
      const row = element('li', 'chem-' + kind);
      row.append(element('b', '', kinds[kind]), from.position + ' ' + from.player.name + ' ↔ ' + to.position + ' ' + to.player.name);
      return row;
    }));
    details.hidden = !shown.length;
  }
  // This selector changes only the overlay. It must not mark a card dirty.
  focus.addEventListener('input', event => event.stopPropagation());
  focus.addEventListener('change', event => { event.stopPropagation(); update(); });
  update();
}

export function renderBattingLinks(root, table, order, portrait) {
  root.classList.add('chem-order');
  const rows = [...root.querySelectorAll(':scope > label')];
  const links = battingLinks(table, order);
  links.forEach(({ player, next, kind }, i) => {
    const row = rows[i];
    row.firstChild.replaceWith(element('span', 'chem-index', String(i + 1)));
    row.querySelector('.chem-next')?.remove();
    const tag = element('span', 'chem-next chem-' + kind);
    const label = player.name + ' → ' + next.name + ' · ' + kinds[kind];
    tag.title = label;
    tag.setAttribute('aria-label', label);
    const face = portrait?.(next);
    tag.append(element('b', '', kinds[kind]), element('span', '', '→ ' + ((i + 1) % order.length + 1)));
    if (face) tag.append(face);
    row.append(tag);
  });
  const previous = root.previousElementSibling;
  const note = previous?.classList.contains('chem-bat-note') ? previous : element('div', 'chem-bat-note');
  if (note !== previous) root.before(note);
  const counts = ['good', 'bad'].map(kind => element('b', 'chem-' + kind,
    kinds[kind] + ' ' + links.filter(link => link.kind === kind).length));
  note.replaceChildren(...counts, element('span', '', 'Each row links to the next batter. No. 9 wraps to No. 1.'));
}
