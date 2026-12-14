import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const STATS = 0x806ce9a0;
const STAT_ROW_SIZE = 0x8e;
const TRAJECTORY = 0x8062a15c;
const STAMINA = 0x80628924;
const readSource = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function statAdjuster() {
  const element = { addEventListener() {}, appendChild() {} };
  const widget = ({ onchange }) => {
    const box = {};
    return { element: { querySelector: () => box }, onchange, setValue(v) { this.value = v; } };
  };
  const context = vm.createContext({
    console, window: {},
    checkbox: widget, selectInput: widget, numInput: widget,
    document: {
      getElementById: () => element,
      getElementsByClassName: () => [],
      querySelectorAll: () => [],
    },
  });
  for (const name of ['bytes', 'consts', 'stats', 'chem']) {
    vm.runInContext(readSource(`scripts/stat-adjuster/${name}.js`), context);
  }
  vm.runInContext('const select = id => playerInput.onchange(String(players.indexOf(playersById[id])))', context);
  const html = readSource('stat-adjuster.html');
  vm.runInContext(html.match(/<script type="text\/javascript">([\s\S]*?)<\/script>/)[1], context);
  return code => vm.runInContext(code, context);
}

function geckoWrites(code) {
  const writes = new Map();
  const lines = code.trim().split('\n').map(line => line.trim().split(/\s+/).map(word => Number.parseInt(word, 16)));
  const write = (address, value, size) => {
    for (let byte = 0; byte < size; byte++) writes.set(address + byte, (value >>> (8 * (size - 1 - byte))) & 0xff);
  };
  for (let i = 0; i < lines.length; i++) {
    const [command, value] = lines[i];
    const address = 0x80000000 + (command & 0x01ffffff);
    const mode = (command >>> 24) & 0xfe;
    if (mode === 0x00 || mode === 0x02 || mode === 0x04) {
      if (mode !== 0x04) assert.equal(value >>> 16, 0);
      write(address, value, 2 ** (mode / 2));
    } else if (mode === 0x06) {
      const raw = [];
      for (let line = 0; line < Math.ceil(value / 8); line++) {
        for (const word of lines[++i]) raw.push(word >>> 24, (word >>> 16) & 0xff, (word >>> 8) & 0xff, word & 0xff);
      }
      for (const [byte, data] of raw.slice(0, value).entries()) writes.set(address + byte, data);
    } else if (mode === 0x08) {
      const [layout, increment] = lines[++i];
      const size = 2 ** (layout >>> 28);
      const count = ((layout >>> 16) & 0xfff) + 1;
      const stride = layout & 0xffff;
      for (let j = 0; j < count; j++) write(address + j * stride, value + j * increment, size);
    } else {
      assert.fail(`Unexpected code type ${mode}`);
    }
  }
  return writes;
}

test('switching players preserves custom and Star edits in the controls and regenerated code', () => {
  const run = statAdjuster();
  run('select(22); starToggle.onchange(true)'); // Red Pianta
  assert.equal(run('statInputs[0x1a].value'), 106);
  run('statInputs[0x1a].onchange(136); select(89); statInputs[0x1e].onchange(97)');
  const before = run('window.__latestGecko');
  run('playerInput.onchange("-1"); select(22)');
  assert.equal(run('statInputs[0x1a].value'), 136);
  assert.equal(run('starToggle.element.querySelector("input").checked'), true);
  run('select(89)');
  assert.equal(run('statInputs[0x1e].value'), 97);
  assert.equal(run('starToggle.element.querySelector("input").checked'), false);
  assert.equal(run('generateCode()'), before);
  run('statInputs[-2].onchange(91)');
  const writes = geckoWrites(run('window.__latestGecko'));
  assert.equal(writes.get(STATS + STAT_ROW_SIZE * 22 + 0x1b), 136);
  assert.equal(writes.get(STATS + STAT_ROW_SIZE * 89 + 0x1f), 97);
  assert.equal(writes.get(STAMINA + 89 * 2 + 1), 91);
  assert.equal(writes.has(STATS + STAT_ROW_SIZE * 22 + 0x0c), false);
  assert.equal(writes.has(TRAJECTORY + 22 * 2), false);
});

test('separate player class and trajectory edits keep the first player’s boosted power intact', () => {
  const run = statAdjuster();
  const code = run(`
    select(22); starToggle.onchange(true); statInputs[0x1a].onchange(136);
    select(89); statInputs[0x0c].onchange(1);
    select(66); statInputs[-1].onchange('1');
    select(22); select(89); select(66);
    generateCode();
  `);
  assert.equal(run('statInputs[-1].value'), 1);
  const writes = geckoWrites(code);
  assert.equal(writes.get(STATS + STAT_ROW_SIZE * 22 + 0x1b), 136);
  assert.equal(writes.get(STATS + STAT_ROW_SIZE * 89 + 0x0c), 1);
  assert.equal(writes.get(TRAJECTORY + 66 * 2), 1);
  assert.equal(writes.has(TRAJECTORY + 66 * 2 + 1), false);
});

test('manual values survive Star toggles until cleared, then follow Star or base values', () => {
  const run = statAdjuster();
  run('select(22); statInputs[0x1a].onchange(136); starToggle.onchange(true)');
  assert.equal(run('statInputs[0x1a].value'), 136);
  assert.equal(run('statInputs[0x1e].value'), 30);
  run('starToggle.onchange(false)');
  assert.equal(run('statInputs[0x1a].value'), 136);
  assert.equal(run('statInputs[0x1e].value'), 20);
  run('starToggle.onchange(true)');
  assert.equal(run('statInputs[0x1a].onchange(NaN)'), 106);
  assert.equal(geckoWrites(run('window.__latestGecko')).get(STATS + STAT_ROW_SIZE * 22 + 0x1b), 106);
  run('starToggle.onchange(false)');
  assert.equal(run('statInputs[0x1a].value'), 82);
  assert.equal(run('window.__latestGecko'), '');
});

test('a player can override an All value with their original stat, then clear the override', () => {
  const run = statAdjuster();
  run('playerInput.onchange("-1"); statInputs[0x1e].onchange(85); select(22)');
  assert.equal(run('statInputs[0x1e].value'), 85);
  run('statInputs[0x1e].onchange(20); select(89); select(22)');
  assert.equal(run('statInputs[0x1e].value'), 20);
  const address = STATS + STAT_ROW_SIZE * 22 + 0x1f;
  assert.equal(geckoWrites(run('window.__latestGecko')).get(address), 20);
  assert.equal(run('statInputs[0x1e].onchange(NaN)'), 85);
  assert.equal(geckoWrites(run('window.__latestGecko')).get(address), 85);
});

test('individual Mii edits use native ID and preserve curse-ball and hit-curve bytes', () => {
  const run = statAdjuster();
  assert.equal(run('players.every(player => player.id === player.old[9])'), true);
  assert.equal(run('playersById[81].old[-1]'), 2); // Green Mii. The old dense offset showed medium.
  assert.equal(run('playersById[89].old[-2]'), 75);
  assert.equal(run('playersById[9].old[-2]'), 100);
  const writes = geckoWrites(run(`
    playersById[89].new[-1] = 1;
    playersById[89].new[-2] = 84;
    generateCode();
  `));
  assert.deepEqual(writes, new Map([
    [TRAJECTORY + 89 * 2, 1],
    [STAMINA + 89 * 2, 0],
    [STAMINA + 89 * 2 + 1, 84],
  ]));
});

test('bulk native writes cover 101 stock slots at the correct width and allow individual overrides', () => {
  const run = statAdjuster();
  const code = run(`
    all.new[-1] = 1;
    all.new[-2] = 92;
    playersById[95].new[-1] = 0;
    playersById[95].new[-2] = 75;
    playersById[95].new[0x1e] = 90;
    generateCode();
  `);
  assert.match(code, /^0862A15C 00000001\n00640002 00000000$/m);
  assert.match(code, /^08628924 0000005C\n10640002 00000000$/m);
  const writes = geckoWrites(code);
  for (let id = 0; id < 101; id++) {
    assert.equal(writes.get(TRAJECTORY + id * 2), id === 95 ? 0 : 1);
    assert.equal(writes.has(TRAJECTORY + id * 2 + 1), false);
    assert.equal(writes.get(STAMINA + id * 2), 0);
    assert.equal(writes.get(STAMINA + id * 2 + 1), id === 95 ? 75 : 92);
    assert.equal(writes.has(STATS + STAT_ROW_SIZE * id + 0x2e), false);
  }
  assert.equal(writes.has(TRAJECTORY + 202), false);
  assert.equal(writes.has(STAMINA + 202), false);
  assert.equal(writes.get(STATS + STAT_ROW_SIZE * 95 + 0x1f), 90);
});

test('Fire Bro and Funky Kong defaults and writes use their native chemistry columns', () => {
  const run = statAdjuster();
  assert.equal(run('defaultChem[89][52]'), 2); // Red Mii and Fire Bro.
  assert.equal(run('defaultChem[78][52]'), 1);
  assert.equal(run('defaultChem[95][56]'), 2); // Light Blue Mii and Funky Kong.
  assert.equal(run('defaultChem[79][56]'), 1);
  const writes = geckoWrites(run(`
    setChemistryValue(playersById[89], playersById[52], 0);
    setChemistryValue(playersById[95], playersById[56], 0);
    generateCode();
  `));
  const chemistryAddress = (a, b) => STATS + a * STAT_ROW_SIZE + 0x30 + b;
  for (const [left, right] of [[89, 52], [52, 89], [95, 56], [56, 95]]) {
    assert.equal(writes.get(chemistryAddress(left, right)), 0);
  }
  assert.equal(writes.has(chemistryAddress(89, 52 + 12)), false);
  assert.equal(writes.has(chemistryAddress(95, 56 + 12)), false);
});
