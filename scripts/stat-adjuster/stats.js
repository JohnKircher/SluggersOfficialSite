function boundStat (stat, v) {
    let min = (inputGlobal.devMode ? undefined : stat.min) ?? 0;
    let max = (inputGlobal.devMode ? undefined : stat.max) ?? (1 << (stat.size * 8)) - 1;
    v = v < min ? min : v;
    v = v > max ? max : v;
    return v;
}

function setStat(stat, v) {
    const player = inputGlobal.player;
    if (Number.isNaN(v)) {
        delete player.new[stat.offset];
    } else {
        player.new[stat.offset] = boundStat(stat, v);
    }
    return trueValue(player, stat);
}

// A typed value is an explicit final stat. Star defaults are derived separately
// so switching players or toggling Star never replaces an edit.
function playerEdit(player, stat) {
    const manual = player.new[stat.offset];
    if (manual !== undefined || player === all || !inputGlobal.starred[player.id]) return manual;
    const multiplier = STAR_SPECS.get(stat.name);
    if (multiplier !== undefined) {
        return boundStat(stat, Math.floor(player.old[stat.offset] * multiplier));
    }
}

function trueValue(player, stat) {
    return playerEdit(player, stat) ?? all.new[stat.offset] ?? player.old[stat.offset] ?? '';
}

function renderPlayer() {
    const player = inputGlobal.player;
    const box = starToggle.element.querySelector('input.check_box');
    box.disabled = player === all;
    box.checked = !box.disabled && !!inputGlobal.starred[player.id];

    for (const stat of nonStaticStats) {
        statInputs[stat.offset].default = player.old[stat.offset];
        statInputs[stat.offset].setValue(trueValue(player, stat));
    }
}

function chosePlayer(v) {
    inputGlobal.player = v == -1 ? all : players[v];
    renderPlayer();
}

let playerInds = [];
for(var n in players){playerInds.push(n);}
let playerInput = selectInput({
    txt: 'player',
    options: ['All', ...players.map(x => x['name'])],
    values: [-1, ...playerInds],
    default: -1,
    noHighlight: 1,
    onchange: chosePlayer,
});
fields.appendChild(playerInput.element);

// --- Star Player toggle ---
inputGlobal.starred ??= {}; // remember which players are toggled on across switches

// stat names exactly as defined in consts.js
const STAR_SPECS = new Map([
  ['slap contact size', 1.50],
  ['charge contact size', 1.50],
  ['slap hit power', 1.10],
  ['charge hit power', 1.30],
  ['speed', 1.50],
  ['outfield throwing speed', 1.50],
  ['fielding', 1.50],
  ['curveball speed', 1.10],
  ['fastball speed', 1.30],
  ['curveball curve', 1.50],
]);

// UI control
const starToggle = checkbox({
  txt: '⭐ Star Player',
  onchange: (checked) => {
    if (!inputGlobal.player || inputGlobal.player.name === 'All') return;
    inputGlobal.starred[inputGlobal.player.id] = checked;
    renderPlayer();
    generateCode();
  }
});
fields.appendChild(starToggle.element);


for(let stat of nonStaticStats){
    let name = stat.name;
    let input;
    if (stat.name.match(/trajectory/i)) {
        input = selectInput({
            txt: name,
            options: ['', 'low', 'medium', 'high'],
            values: [255, 2, 0, 1],
            default: 255,
            // potential NaN abuse to fix crashes could work
            
            onchange: (v) => {
                setStat(stat, v == 255 ? NaN : Number(v));
                generateCode();
            }
        });
    } else {
        input = numInput({
            txt: name,
            onchange: (v) => {
                var out = setStat(stat, v);
                generateCode();
                return out;
            }
        });
    }
    fields.appendChild(input.element);
    statInputs[stat.offset] = input;
    if (name.match(/ability/i)) {
        fields.appendChild(descriptor("Changing this can cause crashes, be careful!", 1));
    }
}

renderPlayer();
