const key = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export async function loadPortraits() {
  let images = {};
  try {
    const response = await fetch('/data/character-art.json');
    if (response.ok) images = await response.json();
  } catch { /* Portraits are decorative and the player names are still visible. */ }

  return (player) => {
    const path = [player.id, player.name, player.engineName].map(key)
      .map(id => images[id]).find(value => typeof value === 'string' && /^\/?assets\/(?:images|draftimages)\//.test(value));
    const frame = document.createElement('span');
    frame.className = 'player-face';
    frame.setAttribute('aria-hidden', 'true');
    frame.textContent = player.name.slice(0, 1);
    if (!path) return frame;

    const image = document.createElement('img');
    image.src = '/' + path.replace(/^\//, '');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => image.remove(), { once: true });
    frame.append(image);
    return frame;
  };
}

export function showLeagueBrand() {
  document.body.classList.add('practice-site');
  const pickerStyles = document.createElement('link');
  pickerStyles.rel = 'stylesheet';
  pickerStyles.href = '/season9/player-picker.css';
  document.head.append(pickerStyles);
  const mark = document.querySelector('.site-mark');
  mark.src = '/favicon.jpg';
  mark.hidden = false;
  for (const navigation of document.querySelectorAll('.test-site-links')) navigation.hidden = false;
}

let closeOpenPicker;
let sequence = 0;

export function closePortraitPicker() {
  closeOpenPicker?.();
}

export function enhancePortraitSelect(select, label, portraitFor) {
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'portrait-picker-trigger';
  trigger.id = select.id;
  trigger.disabled = select.disabled;
  select.removeAttribute('id');
  select.before(trigger);
  select.hidden = true;
  select.tabIndex = -1;
  const menuId = `portrait-options-${++sequence}`;
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  function content(element, option) {
    const image = portraitFor(option.value);
    const text = document.createElement('span');
    text.className = 'portrait-picker-name';
    text.textContent = option.textContent;
    element.replaceChildren(...(image ? [image] : []), text);
  }

  function refresh() {
    const selected = select.selectedOptions[0];
    if (!selected) return;
    content(trigger, selected);
    trigger.setAttribute('aria-label', `${label}: ${selected.textContent}`);
    trigger.title = selected.textContent;
  }

  function open(direction = 1) {
    if (trigger.matches(':disabled') || !select.options.length) return;
    if (trigger.getAttribute('aria-expanded') === 'true') {
      closePortraitPicker();
      return;
    }
    closePortraitPicker();
    const list = document.createElement('div');
    list.id = menuId;
    list.className = 'portrait-picker-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', label);
    const listener = new AbortController();
    const { signal } = listener;
    let active = -1;
    let query = '';
    let searchAt = 0;

    function close(returnFocus = false) {
      listener.abort();
      list.remove();
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-controls');
      closeOpenPicker = undefined;
      if (returnFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
    }

    const options = [...select.options].filter(option => !option.disabled && !option.hidden).map(option => {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'portrait-picker-option';
      choice.tabIndex = -1;
      choice.setAttribute('role', 'option');
      choice.setAttribute('aria-selected', String(option.selected));
      content(choice, option);
      choice.addEventListener('click', () => {
        const changed = select.value !== option.value;
        select.value = option.value;
        close(true);
        if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      return choice;
    });
    if (!options.length) return;

    const viewport = window.visualViewport;
    function place() {
      const { left, right, top, bottom, width } = trigger.getBoundingClientRect();
      const visibleLeft = viewport?.offsetLeft ?? 0;
      const visibleTop = viewport?.offsetTop ?? 0;
      const visibleWidth = viewport?.width ?? innerWidth;
      const visibleHeight = viewport?.height ?? innerHeight;
      const visibleRight = visibleLeft + visibleWidth;
      const visibleBottom = visibleTop + visibleHeight;
      if (bottom <= visibleTop || top >= visibleBottom || right <= visibleLeft || left >= visibleRight || !trigger.isConnected) {
        close();
        return;
      }
      if (visibleWidth <= 600) {
        const menuHeight = Math.min(400, visibleHeight * .62);
        list.style.width = `${Math.max(1, visibleWidth - 16)}px`;
        list.style.left = `${visibleLeft + 8}px`;
        list.style.maxHeight = `${menuHeight}px`;
        list.style.top = 'auto';
        list.style.bottom = `${Math.max(8, innerHeight - visibleBottom + 8)}px`;
        return;
      }
      const roomBelow = visibleBottom - bottom - 12;
      const roomAbove = top - visibleTop - 12;
      const above = roomBelow < Math.min(list.scrollHeight, 234) && roomAbove > roomBelow;
      const menuWidth = Math.min(visibleWidth - 16, Math.max(228, width));
      list.style.width = `${menuWidth}px`;
      list.style.left = `${Math.max(visibleLeft + 8, Math.min(left, visibleRight - menuWidth - 8))}px`;
      list.style.maxHeight = `${Math.min(340, Math.max(32, above ? roomAbove : roomBelow))}px`;
      list.style.top = above ? 'auto' : `${bottom + 4}px`;
      list.style.bottom = above ? `${innerHeight - top + 4}px` : 'auto';
    }

    function focusChoice(index) {
      if (active >= 0) options[active].tabIndex = -1;
      active = (index + options.length) % options.length;
      const option = options[active];
      option.tabIndex = 0;
      option.focus({ preventScroll: true });
      const itemTop = option.offsetTop;
      const itemBottom = itemTop + option.offsetHeight;
      if (itemTop < list.scrollTop) list.scrollTop = itemTop;
      if (itemBottom > list.scrollTop + list.clientHeight) list.scrollTop = itemBottom - list.clientHeight;
    }

    list.addEventListener('keydown', event => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault();
        close(true);
        return;
      }
      const targets = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: options.length - 1 };
      if (Object.hasOwn(targets, event.key)) {
        event.preventDefault();
        focusChoice(targets[event.key]);
      } else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const now = performance.now();
        query = (now - searchAt < 650 ? query : '') + event.key.toLocaleLowerCase();
        searchAt = now;
        const match = options.findIndex(option => option.querySelector('.portrait-picker-name').textContent.toLocaleLowerCase().startsWith(query));
        if (match >= 0) { event.preventDefault(); focusChoice(match); }
      }
    });

    list.replaceChildren(...options);
    document.body.append(list);
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', menuId);
    closeOpenPicker = close;
    place();
    if (!list.isConnected) return;
    const selected = options.findIndex(option => option.getAttribute('aria-selected') === 'true');
    focusChoice(selected < 0 ? (direction === -1 ? options.length - 1 : 0) : selected);
    document.addEventListener('pointerdown', event => {
      if (!list.contains(event.target) && !trigger.contains(event.target)) close();
    }, { signal });
    document.addEventListener('focusin', event => {
      if (!list.contains(event.target) && event.target !== trigger) close();
    }, { signal });
    window.addEventListener('resize', place, { signal });
    window.addEventListener('scroll', event => { if (event.target !== list) place(); }, { signal, capture: true });
    viewport?.addEventListener('resize', place, { signal });
    viewport?.addEventListener('scroll', place, { signal });
  }

  trigger.addEventListener('click', () => open());
  trigger.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    open(event.key === 'ArrowUp' ? -1 : 1);
  });
  select.addEventListener('change', refresh);
  refresh();
  return trigger;
}
