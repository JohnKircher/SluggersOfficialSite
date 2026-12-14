// Stock relationships from stat-adjuster/bytes.js, using the native character IDs.
// Within a color, both Mii genders have the same relationships with built-ins.
const goodChemistry = {
  Red: ['Baby Mario', 'Dark Bones', 'Fire Bro.', 'Koopa Paratroopa', 'Mario', 'Red Koopa Troopa', 'Red Kritter',
    'Red Magikoopa', 'Red Noki', 'Red Pianta', 'Red Toad', 'Red Yoshi', 'Shy Guy'],
  Orange: ['Baby Daisy', 'Daisy'],
  Yellow: ['Wario', 'Wiggler', 'Yellow Magikoopa', 'Yellow Pianta', 'Yellow Shy Guy', 'Yellow Toad', 'Yellow Yoshi'],
  'Light Green': ['Petey Piranha', 'Yoshi'],
  Green: ['Baby Luigi', 'Green Dry Bones', 'Green Koopa Paratroopa', 'Green Magikoopa', 'Green Noki',
    'Green Shy Guy', 'Green Toad', 'Hammer Bro.', 'King K. Rool', 'Koopa Troopa', 'Kritter', 'Luigi'],
  Blue: ['Blue Dry Bones', 'Blue Kritter', 'Blue Noki', 'Blue Pianta', 'Blue Shy Guy', 'Blue Toad', 'Blue Yoshi',
    'Boomerang Bro.', 'Magikoopa'],
  'Light Blue': ['Funky Kong', 'Light Blue Yoshi', 'Tiny Kong'],
  Pink: ['Baby Peach', 'Birdo', 'Dixie Kong', 'Peach', 'Pink Yoshi', 'Toadette'],
  Purple: ['Purple Toad', 'Waluigi'],
  Brown: ['Baby DK', 'Brown Kritter', 'Donkey Kong', 'Goomba', 'Monty Mole', 'Paragoomba', 'Toadsworth'],
  White: ['Blooper', 'Boo', 'Dry Bones', 'King Boo'],
  Black: ['Bowser', 'Bowser Jr.', 'Gray Shy Guy'],
};

const normalizeName = name => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const stockPartners = Object.fromEntries(Object.entries(goodChemistry).map(([color, names]) =>
  [color, new Set(names.map(normalizeName))]));
const siteNames = {
  toad: 'red toad',
  'red koopa paratroopa': 'koopa paratroopa',
  'koopa paratroopa': 'green koopa paratroopa',
  pianta: 'blue pianta',
  noki: 'blue noki',
  'black shy guy': 'gray shy guy',
};

function validSlot(slot) {
  return slot && Object.hasOwn(stockPartners, slot.color) && ['male', 'female'].includes(slot.gender);
}

export function miiChemistry(slot, teammate, teammateSlot = teammate?.miiSlot) {
  if (!validSlot(slot) || !teammate) return null;
  if (teammate.mii || teammateSlot) {
    if (!validSlot(teammateSlot)) return null;
    const rating = slot.color === teammateSlot.color && slot.gender !== teammateSlot.gender ? 2 : 1;
    return { toTeammate: rating, fromTeammate: rating };
  }
  const name = normalizeName(teammate.engineName ?? teammate.name ?? '');
  if (!name) return null;
  const engineName = teammate.engineName ? name : siteNames[name] ?? name;
  const rating = stockPartners[slot.color].has(engineName) ? 2 : 1;
  return { toTeammate: rating, fromTeammate: rating };
}
