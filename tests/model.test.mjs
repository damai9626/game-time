import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {
  createData, dashboard, endSession, recalculateExpectedEnds, ruleFor, settleExpired, startSession, weekStats,
} from '../src/model.js';
import { reportData } from '../src/report.js';
import {
  STORAGE_KEY, createPin, exportBackup, loadData, parseBackup, transact, verifyPin,
} from '../src/storage.js';
import { MINUTE, easternDay, formatTime, wallTime, weekOf } from '../src/time.js';

const MON = '2027-01-04';
const TUE = '2027-01-05';
const WED = '2027-01-06';
const THU = '2027-01-07';
const FRI = '2027-01-08';
const SAT = '2027-01-09';
const SUN = '2027-01-10';
const NEXT = '2027-01-11';
const minute = (day, hour, minutes = 0) => wallTime(day, hour * 60 + minutes);
const state = (data, day, hour = 16, player = 'allen') => dashboard(data, minute(day, hour)).users[player];
const storage = () => {
  const items = new Map();
  return {getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, value)};
};

function record(data, day, count, player = 'allen', hour = 16) {
  const start = minute(day, hour);
  const id = day + '-' + player + '-' + data.records.length;
  const result = {
    id, player, day, start, end: start + count * MINUTE, durationSeconds: count * 60,
    automatic: false, modified: true,
  };
  data.records.push(result);
  return result;
}

test('01 · Unused allowance carries from Monday to Tuesday', () => {
  const data = createData();
  record(data, MON, 60);
  assert.equal(state(data, TUE).today, 120 * MINUTE);
});

test('02 · Monday overtime reduces Tuesday’s allowance', () => {
  const data = createData();
  record(data, MON, 120);
  assert.equal(state(data, TUE).today, 60 * MINUTE);
});

test('03 · 180 minutes on Monday blocks START throughout Tuesday', () => {
  const data = createData();
  record(data, MON, 180);
  for (let hour = 0; hour < 24; hour++) {
    assert.equal(startSession(data, 'allen', minute(TUE, hour), 'blocked'), false);
  }
  assert.equal(state(data, TUE).today, 0);
});

test('04 · Overtime debt larger than Tuesday’s credit survives until Wednesday', () => {
  const data = createData();
  record(data, MON, 210);
  const stats = weekStats(data, MON, minute(WED, 16));
  assert.equal(stats.byDate.get(TUE).users.allen.balance, -30 * MINUTE);
  assert.equal(state(data, WED).today, 60 * MINUTE);
});

test('05 · Wednesday’s 30 minutes rollover skips Movie Night', () => {
  const data = createData();
  record(data, WED, 240, 'allen', 12);
  const view = dashboard(data, minute(WED, 16));
  assert.equal(view.nextDay, FRI);
  assert.equal(view.tomorrow.movie, true);
  assert.equal(view.users.allen.next, 150 * MINUTE);
  assert.equal(state(data, THU).today, 0);
  assert.equal(state(data, FRI).today, 150 * MINUTE);
});

test('06 · Holiday Thursday receives Wednesday’s rollover', () => {
  const data = createData();
  record(data, WED, 240, 'allen', 12);
  data.dayOverrides[THU] = {kind: 'holiday'};
  const view = dashboard(data, minute(WED, 16));
  assert.equal(view.tomorrow.movie, false);
  assert.equal(view.nextDay, THU);
  assert.equal(state(data, THU, 8).today, 180 * MINUTE);
  assert.equal(startSession(data, 'allen', minute(THU, 8), 'holiday'), true);
});

test('07 · Ordinary Thursday is closed all day', () => {
  const data = createData();
  for (let hour = 0; hour < 24; hour++) {
    assert.equal(state(data, THU, hour).blocked, 'Movie Night');
    assert.equal(startSession(data, 'allen', minute(THU, hour), 'blocked'), false);
  }
});

test('08 · Working days prohibit START before 4 PM Eastern', () => {
  const data = createData();
  assert.equal(state(data, MON, 15).blocked, 'Available after 4:00 PM');
  assert.equal(startSession(data, 'allen', minute(MON, 16) - 1, 'early'), false);
  assert.equal(startSession(data, 'allen', minute(MON, 16), 'on-time'), true);
});

test('09 · Ordinary game day settles at exactly 7 PM', () => {
  const data = createData();
  startSession(data, 'allen', minute(FRI, 16), 'cutoff');
  assert.equal(settleExpired(data, minute(FRI, 19) - 1), false);
  assert.equal(settleExpired(data, minute(FRI, 19)), true);
  assert.equal(data.records[0].durationSeconds, 180 * 60);
  assert.equal(data.records[0].automatic, true);
});

test('10 · Saturday and holidays settle at 8 PM Eastern', () => {
  for (const day of [SAT, THU]) {
    const data = createData();
    data.dayOverrides[THU] = {kind: 'holiday'};
    startSession(data, 'allen', minute(day, 14), 'cutoff');
    assert.equal(settleExpired(data, minute(day, 20) - 1), false);
    assert.equal(settleExpired(data, minute(day, 20)), true);
    assert.equal(data.records[0].end, minute(day, 20));
  }
});

test('11 · Expected end uses the earlier allowance exhaustion or daily cutoff', () => {
  for (const [hour, expected] of [[16, minute(MON, 17, 30)], [18, minute(MON, 19)]]) {
    const data = createData();
    startSession(data, 'allen', minute(MON, hour), 'expected');
    assert.equal(data.active.allen.expected, expected);
  }
});

test('12 · Session keeps running past allowance and updates overtime and next day', () => {
  const data = createData();
  startSession(data, 'allen', minute(MON, 16), 'overtime');
  const now = minute(MON, 17, 45);
  assert.equal(settleExpired(data, now), false);
  const active = dashboard(data, now).users.allen;
  assert.equal(active.today, 0);
  assert.equal(active.active.expected, minute(MON, 17, 30));
  assert.equal(active.overtime, 15 * MINUTE);
  assert.equal(active.next, 75 * MINUTE);
});

test('13 · END at zero remaining disables a new START', () => {
  const data = createData();
  startSession(data, 'allen', minute(MON, 16), 'first');
  endSession(data, 'allen', minute(MON, 17, 30));
  assert.equal(startSession(data, 'allen', minute(MON, 18), 'next'), false);
});

test('14 · Multiple sessions aggregate exact elapsed time before display rounding', () => {
  const data = createData();
  const first = minute(MON, 16);
  startSession(data, 'allen', first, 'a');
  endSession(data, 'allen', first + 30_600);
  startSession(data, 'allen', first + MINUTE, 'b');
  endSession(data, 'allen', first + MINUTE + 30_600);
  assert.equal(weekStats(data, MON, first + 2 * MINUTE).totals.allen.played, 61_200);
  assert.equal(reportData(data, MON, first + 2 * MINUTE).rows[0].values[0], '1m');
});

test('15 · Both players can run independent timers', () => {
  const data = createData();
  startSession(data, 'allen', minute(MON, 16), 'a');
  startSession(data, 'ethan', minute(MON, 17), 'b');
  endSession(data, 'allen', minute(MON, 17, 10), 'a');
  assert.equal(data.active.ethan.start, minute(MON, 17));
  assert.equal(dashboard(data, minute(MON, 17, 10)).users.ethan.today, 80 * MINUTE);
  assert.equal(data.records[0].durationSeconds, 70 * 60);
});

test('16–17 · Reload and resumed storage after a suspended clock retain the original timestamp', async () => {
  const local = storage();
  const start = minute(MON, 16);
  await transact((data, now) => startSession(data, 'allen', now, 'restore'), {storage: local, now: () => start});
  const persisted = loadData(local);
  assert.equal(persisted.active.allen.start, start);
  assert.equal(dashboard(persisted, minute(MON, 17)).users.allen.today, 30 * MINUTE);
});

test('18–19 · Delayed settlement from a later day or week uses the original cutoff, date and week', () => {
  for (const reopened of [TUE, NEXT]) {
    const data = createData();
    startSession(data, 'ethan', minute(MON, 16), 'closed');
    settleExpired(data, minute(reopened, 14));
    const item = data.records[0];
    assert.equal(item.end, minute(MON, 19));
    assert.equal(item.day, MON);
    assert.equal(weekOf(item.day), MON);
    assert.equal(item.durationSeconds, 180 * 60);
  }
});

test('20 · Monday resets positive balance and overtime debt', () => {
  const data = createData();
  record(data, SUN, 720, 'allen', 0);
  assert.equal(weekStats(data, MON, minute(NEXT, 16)).totals.allen.balance, -30 * MINUTE);
  assert.equal(state(data, NEXT).today, 90 * MINUTE);
  assert.equal(state(data, NEXT, 16, 'ethan').today, 90 * MINUTE);
});

test('21 · An edited record recalculates the affected week only', () => {
  const data = createData();
  const session = record(data, MON, 60);
  assert.equal(state(data, TUE).today, 120 * MINUTE);
  session.end += 30 * MINUTE;
  session.durationSeconds += 1800;
  assert.equal(state(data, TUE).today, 90 * MINUTE);
  assert.equal(state(data, NEXT).weekly, 690 * MINUTE);
});

test('22 · Changing a holiday recalculates credits and preserves sessions and their deadline', () => {
  const data = createData();
  data.dayOverrides[THU] = {kind: 'holiday'};
  const saved = record(data, THU, 30, 'allen', 10);
  assert.equal(state(data, FRI).weekly, 810 * MINUTE);
  assert.equal(ruleFor(data, THU).closes, 1200);
  startSession(data, 'ethan', minute(THU, 17), 'holiday');
  delete data.dayOverrides[THU];
  assert.equal(state(data, FRI).weekly, 660 * MINUTE);
  assert.equal(data.records[0], saved);
  assert.equal(data.active.ethan.cutoff, minute(THU, 20));
  assert.equal(state(data, FRI).today, 360 * MINUTE);
});

test('23 · Weekend rollover can exceed the Saturday base', () => {
  const data = createData();
  record(data, FRI, 60);
  assert.equal(state(data, SAT, 10).today, 480 * MINUTE);
});

test('24 · Credits larger than the playing window still stop at 7 PM', () => {
  const data = createData();
  assert.equal(state(data, FRI).today, 390 * MINUTE);
  startSession(data, 'allen', minute(FRI, 16), 'extended');
  assert.equal(data.active.allen.expected, minute(FRI, 19));
  settleExpired(data, minute(FRI, 20));
  assert.equal(data.records[0].durationSeconds, 180 * 60);
});

test('25 · Eastern date and cutoff are independent of the process time zone', () => {
  const timeModule = new URL('../src/time.js', import.meta.url).href;
  for (const TZ of ['Asia/Shanghai', 'America/Los_Angeles', 'Pacific/Auckland']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { easternDay, wallTime } from '${timeModule}';
      console.log(easternDay(Date.parse('2027-01-05T02:00:00Z')));
      console.log(new Date(wallTime('2027-01-04', 1140)).toISOString());
    `], {encoding: 'utf8', env: {...process.env, TZ}});
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '2027-01-04\n2027-01-05T00:00:00.000Z');
  }
});

test('26 · Spring and fall DST transitions preserve Eastern day and cutoff', () => {
  assert.equal(new Date(minute('2027-03-14', 19)).toISOString(), '2027-03-14T23:00:00.000Z');
  assert.equal(new Date(minute('2027-11-07', 19)).toISOString(), '2027-11-08T00:00:00.000Z');
  assert.equal(easternDay(Date.parse('2027-03-14T04:59:59Z')), '2027-03-13');
  assert.equal(easternDay(Date.parse('2027-03-14T05:00:00Z')), '2027-03-14');
  assert.equal(wallTime('2027-03-14', 150, {strict: true}), null);
  assert.equal(wallTime('2027-11-07', 90, {later: true}) - wallTime('2027-11-07', 90), 60 * MINUTE);
  assert.equal(formatTime(wallTime('2027-01-04', 16 * 60 + 17 / 60)), '4:00 PM');
  assert.equal(wallTime('2027-01-04', 16 * 60 + 17 / 60) % MINUTE, 17_000);
});

test('27 · Repeated START and END leave one record per session', () => {
  const data = createData();
  assert.equal(startSession(data, 'allen', minute(MON, 16), 'one'), true);
  assert.equal(startSession(data, 'allen', minute(MON, 16), 'two'), false);
  assert.equal(endSession(data, 'allen', minute(MON, 17), 'one'), true);
  assert.equal(endSession(data, 'allen', minute(MON, 17), 'one'), false);
  assert.equal(data.records.length, 1);
});

test('28 · Automatic retries cannot duplicate a record', () => {
  const data = createData();
  startSession(data, 'allen', minute(MON, 16), 'one');
  assert.equal(settleExpired(data, minute(MON, 19)), true);
  assert.equal(settleExpired(data, minute(MON, 20)), false);
  assert.equal(data.records.length, 1);
});

test('29 · Backup round-trips settings, PIN verifier, records and active timers', async () => {
  const data = createData();
  data.players.allen = 'Alex';
  data.rules.friday.minutes = 135;
  data.dayOverrides[THU] = {kind: 'holiday'};
  data.pin = await createPin('726194');
  record(data, MON, 60);
  startSession(data, 'ethan', minute(MON, 16), 'active');
  assert.deepEqual(parseBackup(exportBackup(data, minute(MON, 17))).data, data);
});

test('30 · Invalid JSON and invalid versioned records are rejected before any storage change', async () => {
  const local = storage();
  await transact((data, now) => startSession(data, 'allen', now, 'original'), {storage: local, now: () => minute(MON, 16)});
  const data = loadData(local);
  const original = local.getItem(STORAGE_KEY);
  assert.throws(() => parseBackup('{broken'), /JSON/);
  assert.throws(() => parseBackup(exportBackup({...data, schemaVersion: 99}, Date.now())), /version/);
  assert.throws(() => parseBackup(exportBackup({...data, dayOverrides: {'2027-02-30': {kind: 'closed'}}}, Date.now())), /day settings/i);
  assert.throws(() => parseBackup(exportBackup({...data, active: {allen: {...data.active.allen, cutoff: 0}}}, Date.now())), /timer/);
  assert.equal(local.getItem(STORAGE_KEY), original);
});

test('31 · Existing storage at the stable versioned key loads without rewrite or reset', async () => {
  const local = storage();
  const data = createData();
  record(data, SUN, 150, 'ethan', 12);
  local.setItem(STORAGE_KEY, JSON.stringify(data));
  await transact(() => false, {storage: local, now: () => minute(NEXT, 0)});
  assert.deepEqual(loadData(local), data);
});

test('37 · Sunday shows only next Monday’s base allowance, even for overtime', () => {
  const data = createData();
  record(data, SUN, 720, 'allen', 0);
  const view = dashboard(data, minute(SUN, 16));
  assert.equal(view.nextDay, NEXT);
  assert.equal(view.users.allen.next, 90 * MINUTE);
  assert.equal(view.users.ethan.next, 90 * MINUTE);
});

test('38–39 · PIN and failed protected write, while ordinary timers work without PIN', async () => {
  const local = storage();
  const now = () => minute(MON, 16);
  await transact((data, timestamp) => startSession(data, 'allen', timestamp, 'without-pin'), {storage: local, now});
  await transact(async data => { data.pin = await createPin('638241'); }, {storage: local, now});
  const data = loadData(local);
  assert.equal(await verifyPin(data.pin, '638241'), true);
  assert.equal(await verifyPin(data.pin, '000000'), false);
  assert.equal(JSON.stringify(data).includes('638241'), false);
  const original = local.getItem(STORAGE_KEY);
  await assert.rejects(transact(async data => {
    if (!await verifyPin(data.pin, '000000')) throw new Error('Incorrect parent PIN.');
    data.players.allen = 'Wrong';
  }, {storage: local, now}), /Incorrect/);
  assert.equal(local.getItem(STORAGE_KEY), original);
});

test('40 · Startup reconciles every expired timer in a single persisted update', async () => {
  const local = storage();
  const data = createData();
  startSession(data, 'allen', minute(MON, 16), 'a');
  startSession(data, 'ethan', minute(MON, 17), 'b');
  local.setItem(STORAGE_KEY, JSON.stringify(data));
  for (let i = 0; i < 2; i++) await transact(() => false, {storage: local, now: () => minute(NEXT, 0)});
  const after = loadData(local);
  assert.deepEqual(after.active, {});
  assert.equal(after.records.length, 2);
  assert.ok(after.records.every(item => item.end === minute(MON, 19)));
});

test('No Game Day blocks new timers and carries credits and debt to the next game day', () => {
  const data = createData();
  record(data, MON, 60, 'allen');
  record(data, MON, 120, 'ethan');
  data.dayOverrides[TUE] = {kind: 'closed'};
  const view = dashboard(data, minute(MON, 18));
  assert.equal(view.tomorrow.kind, 'closed');
  assert.equal(view.nextDay, WED);
  assert.equal(state(data, TUE).blocked, 'No Game Day');
  assert.equal(startSession(data, 'allen', minute(TUE, 16), 'closed'), false);
  assert.equal(state(data, WED).today, 120 * MINUTE);
  assert.equal(state(data, WED, 16, 'ethan').today, 60 * MINUTE);
  assert.equal(weekStats(data, MON, minute(WED, 16)).allowance, 600 * MINUTE);
  assert.equal(reportData(data, MON, minute(WED, 16)).rows[1].note, 'No Game Day / 停玩日');
});

test('Custom minutes replace the base allowance and keep the weekday window', () => {
  const data = createData();
  data.dayOverrides[MON] = {kind: 'custom', minutes: 40};
  assert.equal(state(data, MON, 15).blocked, 'Available after 4:00 PM');
  assert.equal(startSession(data, 'allen', minute(MON, 18, 50), 'custom'), true);
  assert.equal(data.active.allen.expected, minute(MON, 19));
  assert.equal(state(data, MON, 18, 'ethan').today, 40 * MINUTE);
  assert.equal(weekStats(data, MON, minute(MON, 18)).allowance, 640 * MINUTE);
  assert.equal(reportData(data, MON, minute(MON, 18)).rows[0].note, 'Custom / 自定义');
  delete data.dayOverrides[MON];
  assert.equal(state(data, MON, 18, 'ethan').today, 90 * MINUTE);
});

test('Closing a date with play recorded preserves the running deadline and includes actual usage', () => {
  const data = createData();
  record(data, MON, 20);
  startSession(data, 'allen', minute(MON, 17), 'existing-timer');
  const active = structuredClone(data.active.allen);
  data.dayOverrides[MON] = {kind: 'closed'};
  assert.equal(state(data, MON, 17).today, 0);
  assert.equal(state(data, MON, 17, 'ethan').blocked, 'No Game Day');
  assert.deepEqual(data.active.allen, active);
  endSession(data, 'allen', minute(MON, 17, 30));
  assert.equal(state(data, TUE).today, 40 * MINUTE);
  assert.equal(reportData(data, MON, minute(TUE, 16)).rows[0].values[0], '50m');
});

test('Existing storage and a v1 backup migrate holidays, history, PIN and live timers', async () => {
  const local = storage();
  const {dayOverrides, ...data} = createData();
  data.schemaVersion = 1;
  data.holidays = {[THU]: true};
  data.pin = await createPin('472863');
  record(data, MON, 60);
  data.active.ethan = {
    id: 'live-v1', player: 'ethan', day: MON, start: minute(MON, 16),
    cutoff: minute(MON, 19), expected: minute(MON, 17, 30),
  };
  local.setItem(STORAGE_KEY, JSON.stringify(data));
  const migrated = loadData(local);
  assert.equal(migrated.schemaVersion, 2);
  assert.deepEqual(migrated.dayOverrides, {[THU]: {kind: 'holiday'}});
  assert.deepEqual(migrated.records, data.records);
  assert.deepEqual(migrated.active, data.active);
  assert.deepEqual(migrated.pin, data.pin);
  assert.deepEqual(parseBackup(exportBackup(data, minute(MON, 17))).data, migrated);
  await transact(current => { current.dayOverrides[TUE] = {kind: 'custom', minutes: 35}; },
    {storage: local, now: () => minute(MON, 17)});
  assert.equal(JSON.parse(local.getItem(STORAGE_KEY)).schemaVersion, 2);
  assert.deepEqual(loadData(local).dayOverrides, {[THU]: {kind: 'holiday'}, [TUE]: {kind: 'custom', minutes: 35}});
});

test('Backups reject invalid custom amounts and conflicting date options', () => {
  for (const override of [{kind:'custom',minutes:0}, {kind:'custom',minutes:2.5}, {kind:'custom',minutes:1441},
    {kind:'closed',minutes:90}, {kind:'invalid'}]) {
    const data = createData();
    data.dayOverrides[MON] = override;
    assert.throws(() => parseBackup(exportBackup(data, Date.now())), /day settings/i);
  }
});

test('Adding missed time moves an active timer estimate earlier without changing its start or cutoff', () => {
  const data = createData();
  data.dayOverrides[MON] = {kind: 'holiday'};
  startSession(data, 'allen', minute(MON, 11, 53.5), 'running');
  startSession(data, 'ethan', minute(MON, 11, 53.5), 'other-player');
  const original = {...data.active.allen};
  const now = minute(MON, 12, 48);
  const missed = record(data, MON, 12, 'allen', 11);
  recalculateExpectedEnds(data, missed);
  const {today, active} = dashboard(data, now).users.allen;
  assert.equal(today, 83.5 * MINUTE);
  assert.deepEqual(active, {...original, expected: minute(MON, 14, 11.5)});
  assert.equal(data.active.ethan.expected, original.expected);

  data.records = [];
  recalculateExpectedEnds(data, missed);
  assert.deepEqual(data.active.allen, original);
});

test('A history correction keeps the hard cutoff and supports a fully used allowance', () => {
  const data = createData();
  startSession(data, 'allen', minute(MON, 18, 45), 'near-cutoff');
  const smaller = record(data, MON, 45);
  recalculateExpectedEnds(data, smaller);
  assert.equal(data.active.allen.expected, minute(MON, 19));

  const larger = {...smaller, end: minute(MON, 17, 30), durationSeconds: 5400};
  data.records = [larger];
  recalculateExpectedEnds(data, smaller, larger);
  assert.equal(data.active.allen.expected, data.active.allen.start);
  assert.equal(data.active.allen.cutoff, minute(MON, 19));
  assert.equal(state(data, MON, 18).today, 0);
  assert.deepEqual(parseBackup(exportBackup(data, minute(MON, 18, 46))).data, data);
});
