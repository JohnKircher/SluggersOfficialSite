const fields = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
const instant = new Intl.DateTimeFormat('en-US', { ...fields, timeZone: 'America/New_York' });
const easternWallTime = new Intl.DateTimeFormat('en-US', { ...fields, timeZone: 'UTC' });
const inputFormat = new Intl.DateTimeFormat('en-US', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const carriesZone = (value) => /(?:Z|[+-]\d\d:\d\d)$/.test(value);

export function displayGameTime(value) {
  if (!value) return '';
  const zoned = carriesZone(value);
  const date = new Date(zoned ? value : `${value}Z`);
  return Number.isNaN(date.valueOf()) ? '' : `${(zoned ? instant : easternWallTime).format(date)} ET`;
}

export function localDateInput(value) {
  if (!value) return '';
  if (!carriesZone(value)) return value.slice(0, 16);
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return '';
  const { year, month, day, hour, minute } = Object.fromEntries(
    inputFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}T${hour}:${minute}`;
}
