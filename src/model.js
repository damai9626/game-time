import { MINUTE, WEEKDAYS, addDays, daysInWeek, easternDay, formatTime, wallTime, weekOf, weekday } from './time.js';

export const APP_VERSION = '1.1.2';
export const SCHEMA_VERSION = 2;
export const PLAYER_IDS = ['allen', 'ethan'];
export const RULE_KEYS = [...WEEKDAYS.map(name => name.toLowerCase()), 'holiday'];

export function createData() {
  return {
    schemaVersion: SCHEMA_VERSION,
    players: {allen: 'Allen', ethan: 'Ethan'},
    rules: Object.fromEntries(RULE_KEYS.map((key, i) => [key, {
      minutes: [90, 90, 90, 0, 120, 150, 150, 150][i],
      opens: [960, 960, 960, 0, 960, 0, 0, 0][i],
      closes: [1140, 1140, 1140, 1140, 1140, 1200, 1140, 1200][i],
    }])),
    dayOverrides: {}, records: [], active: {}, pin: null,
  };
}

export function ruleFor(data, day, override = data.dayOverrides[day]) {
  const kind = override?.kind ?? 'default';
  const index = weekday(day);
  const rule = data.rules[kind === 'holiday' ? 'holiday' : RULE_KEYS[index]];
  const minutes = kind === 'closed' ? 0 : kind === 'custom' ? override.minutes : rule.minutes;
  return {...rule, minutes, kind, movie: kind === 'default' && index === 3 && !minutes};
}

export function validOverrideMinutes(minutes) {
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440;
}

export function weekStats(data, monday, now) {
  const days = daysInWeek(monday).map(day => ({
    day, rule: ruleFor(data, day), users: {},
  }));
  const byDate = new Map(days.map(day => [day.day, day]));
  const buckets = new Map(days.map(({day}) => [day, {allen: [], ethan: []}]));
  for (const record of data.records) buckets.get(record.day)?.[record.player].push(record);
  const allowance = days.reduce((sum, {rule}) => sum + rule.minutes * MINUTE, 0);
  const totals = {};
  for (const player of PLAYER_IDS) {
    let balance = 0;
    let played = 0;
    const active = data.active[player];
    for (const date of days) {
      const records = buckets.get(date.day)[player].sort((a, b) => a.start - b.start);
      const running = active?.day === date.day ? Math.max(0, Math.min(now, active.cutoff) - active.start) : 0;
      const used = records.reduce((sum, {start, end}) => sum + end - start, running);
      const available = balance + date.rule.minutes * MINUTE;
      balance = available - used;
      date.users[player] = {records, used, available, balance};
      played += used;
    }
    totals[player] = {played, balance: allowance - played};
  }
  return {monday, days, byDate, allowance, totals};
}

function startBlock(data, player, date, totals, now) {
  if (data.active[player]) return 'A session is already in progress';
  const {day, rule} = date;
  if (rule.movie) return 'Movie Night';
  if (rule.kind === 'closed') return 'No Game Day';
  if (!rule.minutes) return 'No gaming scheduled today';
  if (now < wallTime(day, rule.opens)) return 'Available after ' + formatTime(wallTime(day, rule.opens));
  if (now >= wallTime(day, rule.closes, {later: true})) return 'Gaming hours ended';
  if (date.users[player].balance <= 0) return 'No time remaining today';
  if (totals[player].balance <= 0) return 'No time remaining this week';
  if (date.users[player].records.some(record => record.end > now)) return 'A saved session ends after the device time';
  return '';
}

export function dashboard(data, now) {
  const day = easternDay(now);
  const week = weekStats(data, weekOf(day), now);
  const today = week.byDate.get(day);
  const upcoming = week.days.find(item => item.day > day && item.rule.minutes > 0);
  const nextDay = upcoming?.day ?? addDays(week.monday, 7);
  const nextRule = upcoming?.rule ?? ruleFor(data, nextDay);
  const tomorrow = ruleFor(data, addDays(day, 1));
  const users = {};
  for (const player of PLAYER_IDS) {
    const daily = today.users[player];
    const active = data.active[player];
    users[player] = {
      today: today.rule.minutes ? Math.max(0, daily.balance) : 0,
      weekly: Math.max(0, week.totals[player].balance),
      overtime: active ? Math.max(0, -daily.balance, -week.totals[player].balance) : 0,
      next: Math.max(0, upcoming ? upcoming.users[player].available : nextRule.minutes * MINUTE),
      blocked: startBlock(data, player, today, week.totals, now),
      active,
    };
  }
  return {day, today, nextDay, tomorrow, users, week};
}

export function startSession(data, player, now, id) {
  if (!PLAYER_IDS.includes(player)) return false;
  const view = dashboard(data, now);
  const state = view.users[player];
  if (state.blocked) return false;
  const cutoff = wallTime(view.day, view.today.rule.closes, {later: true});
  data.active[player] = {
    id, player, day: view.day, start: now, cutoff,
    expected: expectedEnd(now, cutoff, state.today, state.weekly),
  };
  return true;
}

function expectedEnd(start, cutoff, dailyBalance, weeklyBalance) {
  return Math.min(cutoff, start + Math.max(0, Math.min(dailyBalance, weeklyBalance)));
}

export function recalculateExpectedEnds(data, ...changedRecords) {
  for (const player of PLAYER_IDS) {
    const active = data.active[player];
    if (!active) continue;
    const monday = weekOf(active.day);
    if (!changedRecords.some(record => record?.player === player && weekOf(record.day) === monday)) continue;
    // Calculate the corrected allowance before the running session has consumed any of it.
    const week = weekStats(data, monday, active.start);
    const date = week.byDate.get(active.day);
    const dailyBalance = date.rule.minutes ? date.users[player].balance : 0;
    active.expected = expectedEnd(active.start, active.cutoff, dailyBalance, week.totals[player].balance);
  }
}

export function endSession(data, player, now, expectedId) {
  const active = data.active[player];
  if (!active || (expectedId && active.id !== expectedId)) return false;
  const end = Math.max(active.start, Math.min(now, active.cutoff));
  if (!data.records.some(record => record.id === active.id)) {
    const {id, day, start} = active;
    data.records.push({
      id, player, day, start, end, durationSeconds: Math.floor((end - start) / 1000),
      automatic: now >= active.cutoff, modified: false,
    });
  }
  delete data.active[player];
  return true;
}

export function settleExpired(data, now) {
  let changed = false;
  for (const player of PLAYER_IDS) {
    const active = data.active[player];
    if (active && now >= active.cutoff) changed = endSession(data, player, now) || changed;
  }
  return changed;
}
