export const ZONE = 'America/New_York';
export const MINUTE = 60_000;
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const WEEKDAYS_ZH = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];

const dateParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE, hour: 'numeric', minute: '2-digit', hour12: true,
});
const dateAtUTC = new Map();

function parts(timestamp) {
  return Object.fromEntries(dateParts.formatToParts(timestamp).map(({type, value}) => [type, value]));
}

export function easternDay(timestamp) {
  const {year, month, day} = parts(timestamp);
  return `${year}-${month}-${day}`;
}

function dayUTC(day) {
  return Date.parse(day + 'T00:00:00Z');
}

export function validDay(day) {
  return typeof day === 'string' && /^[2-9]\d{3}-\d\d-\d\d$/.test(day)
    && Number.isFinite(dayUTC(day)) && new Date(dayUTC(day)).toISOString().slice(0, 10) === day;
}

export function addDays(day, count) {
  return new Date(dayUTC(day) + count * 86_400_000).toISOString().slice(0, 10);
}

export function weekday(day) {
  return (new Date(dayUTC(day)).getUTCDay() + 6) % 7;
}

export function weekOf(day) {
  return addDays(day, -weekday(day));
}

export function daysInWeek(monday) {
  return WEEKDAYS.map((_, index) => addDays(monday, index));
}

function wallAsUTC(timestamp) {
  const {year, month, day, hour, minute, second} = parts(timestamp);
  return Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
}

// Check both offsets around the civil date so the result is independent of the device zone.
export function wallTime(day, minutes, {later = false, strict = false} = {}) {
  const target = dayUTC(day) + Math.round(minutes * MINUTE);
  if (!dateAtUTC.has(day)) {
    const samples = [-1, 1].map(offset => dayUTC(addDays(day, offset)) + 12 * 60 * MINUTE);
    const offsets = [...new Set(samples.map(sample => wallAsUTC(sample) - sample))];
    if (dateAtUTC.size >= 64) dateAtUTC.clear();
    dateAtUTC.set(day, offsets);
  }
  const candidates = dateAtUTC.get(day).map(offset => target - offset).sort((a, b) => a - b);
  const matching = candidates.filter(candidate => wallAsUTC(candidate) === target);
  if (matching.length) return later ? matching.at(-1) : matching[0];
  return strict ? null : candidates.at(-1);
}

export function formatTime(timestamp) {
  return clock.format(timestamp);
}

export function formatDate(day, options) {
  return new Intl.DateTimeFormat('en-US', {...options, timeZone: 'UTC'}).format(dayUTC(day));
}

export function weekLabel(monday, full = false) {
  const sunday = addDays(monday, 6);
  const options = {month: full ? 'long' : 'short', day: 'numeric'};
  if (monday.slice(0, 4) !== sunday.slice(0, 4)) {
    options.year = 'numeric';
    return formatDate(monday, options) + ' – ' + formatDate(sunday, options);
  }
  return formatDate(monday, options) + ' – ' + formatDate(sunday, {...options, year: 'numeric'});
}

export function duration(ms, {remaining = false} = {}) {
  const value = Math.max(0, ms);
  if (!remaining && value > 0 && value < MINUTE) return '<1m';
  const minutes = Math[remaining ? 'ceil' : 'floor'](value / MINUTE);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? hours + 'h' + (rest ? ' ' + rest + 'm' : '') : rest + 'm';
}

export function inputTime(minutes) {
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
}

export function timestampInput(timestamp) {
  const {hour, minute, second} = parts(timestamp);
  return `${hour}:${minute}:${second}`;
}

export function parseTime(value) {
  const match = /^(\d\d):(\d\d)(?::(\d\d))?$/.exec(value);
  if (!match || +match[1] > 23 || +match[2] > 59 || +(match[3] || 0) > 59) return NaN;
  return +match[1] * 60 + +match[2] + +(match[3] || 0) / 60;
}
