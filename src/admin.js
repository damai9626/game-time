import { PLAYER_IDS, RULE_KEYS, createData, recalculateExpectedEnds, ruleFor, settleExpired, validOverrideMinutes } from './model.js';
import { createPin, parseBackup, transact, validName, validRule, verifyPin } from './storage.js';
import { WEEKDAYS, addDays, easternDay, formatDate, inputTime, parseTime, timestampInput, validDay, wallTime } from './time.js';
import { escapeHTML as h, scheduleSummary } from './views.js';

function field(label, name, attributes = '') {
  return `<label class="field">${label}<input name="${name}" ${attributes}></label>`;
}

function pinField(label = 'Parent PIN', name = 'pin', mode = 'current-password') {
  return field(label, name, `type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="${mode}" required`);
}

function confirmField(label) {
  return `<label class="field checkbox"><input type="checkbox" name="confirm" required><span>${label}</span></label>`;
}

function equalPin(values) {
  if (values.get('new-pin') !== values.get('repeat-pin')) throw new Error('The new PINs must match.');
  return createPin(values.get('new-pin'));
}

function timeField(label, key, value) {
  return field(label, key, `type="time" step="1" value="${value || ''}" required`);
}

const DAY_OPTIONS = {
  default: 'Use regular schedule',
  holiday: 'Holiday',
  closed: 'No Game Day',
  custom: 'Custom Allowance',
};

function readOverride(kind, minutes) {
  if (kind === 'default') return null;
  return kind === 'custom' ? {kind, minutes} : {kind};
}

function prepareDayForm(form, data, day) {
  const minutes = form.elements.minutes;
  const mode = form.elements.dayMode;
  const controls = form.querySelector('[data-minutes]');
  const summary = form.querySelector('output');
  function update() {
    const custom = mode.value === 'custom';
    controls.hidden = !custom;
    minutes.disabled = !custom;
    const count = minutes.valueAsNumber;
    const override = readOverride(mode.value, count);
    summary.textContent = custom && !validOverrideMinutes(count)
      ? 'Enter a whole number from 1 to 1440.'
      : scheduleSummary(day, ruleFor(data, day, override));
  }
  form.addEventListener('input', update);
  for (const button of controls.querySelectorAll('[data-step]')) {
    button.addEventListener('click', () => {
      const value = minutes.valueAsNumber || 0;
      minutes.value = String(Math.min(1440, Math.max(1, value + Number(button.dataset.step))));
      update();
    });
  }
  update();
}

function validateRecord(data, original, values, now) {
  const player = values.get('player');
  const day = values.get('date');
  if (!PLAYER_IDS.includes(player) || !validDay(day) || day > easternDay(now)) throw new Error('Choose a current or past Eastern date and a player.');
  const startInput = values.get('start');
  const endInput = values.get('end');
  const startMinutes = parseTime(startInput);
  const endMinutes = parseTime(endInput);
  if (!Number.isFinite(startMinutes) || !Number.isFinite(endMinutes)) throw new Error('Enter valid start and end times.');
  const sameDate = original?.day === day;
  const start = sameDate && parseTime(timestampInput(original.start)) === startMinutes
    ? original.start : wallTime(day, startMinutes, {strict: true});
  let end = sameDate && parseTime(timestampInput(original.end)) === endMinutes
    ? original.end : wallTime(day, endMinutes, {strict: true});
  if (end !== null && end <= start) end = wallTime(day, endMinutes, {strict: true, later: true});
  if (start === null || end === null) throw new Error('This time does not exist in New York on that date.');
  if (end <= start || end > now) throw new Error('End must be after start on the same date, and no later than now.');
  const overlaps = data.records.some(record => record.id !== original?.id && record.player === player && start < record.end && end > record.start);
  const active = data.active[player];
  if (overlaps || (active && start < active.cutoff && end > active.start)) throw new Error('This overlaps another session for this player.');
  return {
    id: original?.id ?? crypto.randomUUID(), player, day, start, end,
    durationSeconds: Math.floor((end - start) / 1000), automatic: original?.automatic ?? false, modified: true,
  };
}

export function adminActions({openDialog, getData, activeWeek, message, backup, refresh}) {
  async function save(values, update, confirmation) {
    await transact(async (data, now) => {
      if (!await verifyPin(data.pin, values.get('pin'))) throw new Error('Incorrect parent PIN.');
      return update(data, now);
    });
    refresh();
    message(confirmation);
  }

  function setup(after) {
    if (getData().pin) return;
    openDialog({
      title: 'Set your parent PIN',
      body: '<p class="hint">Use this PIN for settings and changes to saved sessions.</p>'
        + pinField('Create a six-digit PIN', 'new-pin', 'new-password') + pinField('Confirm PIN', 'repeat-pin', 'new-password'),
      submit: 'Set PIN',
      async accept(values) {
        const pin = await equalPin(values);
        await transact(data => {
          if (data.pin) throw new Error('A PIN was already set. Close this window and try again.');
          data.pin = pin;
        });
        refresh();
        message('Parent PIN set.');
        return after;
      },
    });
  }

  function protectedAction(open) {
    return (...args) => {
      if (!getData().pin) setup(() => open(...args));
      else open(...args);
    };
  }

  function recordDialog(original) {
    const data = getData();
    const today = easternDay(Date.now());
    const week = activeWeek();
    const day = original?.day ?? (week <= today && today < addDays(week, 7) ? today : week <= today ? week : today);
    const options = PLAYER_IDS.map(id => `<option value="${id}" ${original?.player === id ? 'selected' : ''}>${h(data.players[id])}</option>`).join('');
    const snapshot = JSON.stringify(original);
    const find = current => {
      const index = current.records.findIndex(record => record.id === original.id);
      if (index < 0 || JSON.stringify(current.records[index]) !== snapshot) throw new Error('This session changed. Reopen it to try again.');
      return index;
    };
    openDialog({
      title: original ? 'Edit session' : 'Add session',
      body: '<p class="hint">Enter the actual session times in US Eastern time.</p>'
        + `<label class="field">Player<select name="player">${options}</select></label>`
        + field('Date', 'date', `type="date" value="${day}" max="${today}" required`)
        + `<div class="fields">${timeField('Start', 'start', original && timestampInput(original.start))}${timeField('End', 'end', original && timestampInput(original.end))}</div>`
        + pinField(),
      extra: original ? '<button type="button" class="button danger" data-extra>Delete…</button>' : '',
      onExtra: () => openDialog({
        title: 'Delete session?',
        body: '<p class="hint">This removes the saved session and recalculates its week.</p>'
          + confirmField('Delete this session permanently.') + pinField(),
        submit: 'Delete session',
        accept: values => save(values, current => {
          const [deleted] = current.records.splice(find(current), 1);
          recalculateExpectedEnds(current, deleted);
        }, 'Session deleted.'),
      }),
      accept: values => save(values, (current, now) => {
        const record = validateRecord(current, original, values, now);
        if (original) current.records[find(current)] = record;
        else current.records.push(record);
        recalculateExpectedEnds(current, record, original);
      }, original ? 'Session updated.' : 'Session added.'),
    });
  }

  return {
    setup: () => setup(),
    'day-settings': protectedAction(({day}) => {
      const data = getData();
      if (!validDay(day)) return;
      const original = data.dayOverrides[day] ?? null;
      const mode = original?.kind ?? 'default';
      const regular = ruleFor(data, day, null);
      const minutes = original?.minutes ?? (regular.minutes || 90);
      const affected = current => current.records.some(record => record.day === day)
        || PLAYER_IDS.some(id => current.active[id]?.day === day);
      openDialog({
        title: 'Day settings',
        body: `<h3>${formatDate(day, {weekday:'long',month:'long',day:'numeric',year:'numeric'})}</h3>
          <fieldset class="day-options">
            <legend class="sr-only">Schedule for this date</legend>
            ${Object.entries(DAY_OPTIONS).map(([value, label]) => `
              <label class="checkbox"><input type="radio" name="dayMode" value="${value}" ${value === mode ? 'checked' : ''}>${label}</label>`).join('')}
          </fieldset>
          <div class="field" data-minutes hidden>
            <label for="custom-minutes">Base minutes for each player</label>
            <div class="minute-stepper">
              <button type="button" class="button" data-step="-5" aria-label="Subtract 5 minutes">−5</button>
              <input type="number" id="custom-minutes" name="minutes" inputmode="numeric" min="1" max="1440" value="${minutes}" required>
              <button type="button" class="button" data-step="5" aria-label="Add 5 minutes">+5</button>
            </div>
          </div>
          <output class="day-preview"></output>`
          + (affected(data) ? confirmField('Recalculate allowances for this date. Saved sessions and active timer deadlines stay as recorded.') : '')
          + pinField(),
        prepare: form => prepareDayForm(form, data, day),
        accept: values => save(values, current => {
          const kind = values.get('dayMode');
          const count = Number(values.get('minutes'));
          if (!Object.hasOwn(DAY_OPTIONS, kind) || (kind === 'custom' && !validOverrideMinutes(count))) {
            throw new Error('Choose a schedule and enter 1 to 1440 whole minutes for a custom allowance.');
          }
          const saved = current.dayOverrides[day] ?? null;
          if (saved?.kind !== original?.kind || saved?.minutes !== original?.minutes) {
            throw new Error('The day setting changed. Reopen this date to try again.');
          }
          const next = readOverride(kind, count);
          if (next?.kind === saved?.kind && next?.minutes === saved?.minutes) return false;
          if (affected(current) && !values.has('confirm')) throw new Error('This date now has a session. Reopen the day settings to confirm.');
          if (next) current.dayOverrides[day] = next;
          else delete current.dayOverrides[day];
        }, 'Day settings saved.'),
      });
    }),
    edit: protectedAction(({record}) => {
      const original = getData().records.find(item => item.id === record);
      if (original) recordDialog(original);
    }),
    add: protectedAction(() => recordDialog()),
    names: protectedAction(() => {
      const {players} = getData();
      openDialog({
        title: 'Player names',
        body: PLAYER_IDS.map((id, i) => field('Player ' + (i + 1), id, `value="${h(players[id])}" maxlength="36" required`)).join('') + pinField(),
        accept: values => save(values, current => {
          const names = PLAYER_IDS.map(id => String(values.get(id)).trim());
          if (!names.every(validName)) throw new Error('Use a name between 1 and 18 characters.');
          for (const [i, id] of PLAYER_IDS.entries()) current.players[id] = names[i];
        }, 'Player names updated.'),
      });
    }),
    rules: protectedAction(() => {
      const {rules} = getData();
      openDialog({
        title: 'Default game rules', wide: true,
        body: '<p class="hint">Times are US Eastern. Use zero minutes for a closed day and midnight for no earliest start. Saving recalculates past weeks. Active timers keep their original deadlines.</p>'
          + '<div class="rule-editor"><strong>Day</strong><strong>Minutes</strong><strong>Opens</strong><strong>Closes</strong>'
          + RULE_KEYS.map((key, index) => {
            const label = WEEKDAYS[index] ?? 'Holiday';
            return `<span>${label}</span>
              <label class="field"><span class="sr-only">${label} minutes</span><input name="${key}-minutes" type="number" inputmode="numeric" min="0" max="1440" value="${rules[key].minutes}" required></label>
              <label class="field"><span class="sr-only">${label} opens</span><input name="${key}-opens" type="time" value="${inputTime(rules[key].opens)}" required></label>
              <label class="field"><span class="sr-only">${label} closes</span><input name="${key}-closes" type="time" value="${inputTime(rules[key].closes)}" required></label>`;
          }).join('') + '</div>' + pinField(),
        accept: values => save(values, current => {
          for (const key of RULE_KEYS) {
            const rule = {
              minutes: Number(values.get(key + '-minutes')),
              opens: parseTime(values.get(key + '-opens')),
              closes: parseTime(values.get(key + '-closes')),
            };
            if (!validRule(rule)) throw new Error('For every day, close time must be after open time on the same date.');
            current.rules[key] = rule;
          }
        }, 'Game rules updated.'),
      });
    }),
    pin: protectedAction(() => openDialog({
      title: 'Change parent PIN',
      body: pinField('Current PIN') + pinField('New six-digit PIN', 'new-pin', 'new-password')
        + pinField('Confirm new PIN', 'repeat-pin', 'new-password'),
      accept: async values => {
        const pin = await equalPin(values);
        await save(values, current => { current.pin = pin; }, 'Parent PIN changed.');
      },
    })),
    import: protectedAction(() => openDialog({
      title: 'Choose a backup',
      body: '<p class="hint">Select a Game Time JSON backup to review before restoring.</p>'
        + field('Backup file', 'file', 'type="file" accept=".json,application/json" required'),
      submit: 'Review backup',
      async accept(values) {
        const file = values.get('file');
        if (!file || !file.size) throw new Error('Choose a backup file.');
        const imported = parseBackup(await file.text());
        const saved = imported.data;
        const date = formatDate(easternDay(Date.parse(imported.createdAt)), {year:'numeric',month:'long',day:'numeric'});
        return () => openDialog({
          title: 'Restore backup?',
          body: `<p class="hint">Backup from ${date}<br>${saved.records.length} saved sessions · ${Object.keys(saved.active).length} running timers</p>
            <p class="hint">This replaces the current data on this device.${saved.pin ? ' The PIN in the backup becomes the active PIN.' : ' Your current PIN is kept.'}</p>`
            + confirmField('Replace the current data with this backup.') + pinField('Current parent PIN'),
          extra: '<button type="button" class="button" data-extra>Export current data</button>',
          submit: 'Restore backup',
          onExtra: (_form, error) => {
            try { backup(); } catch (problem) { error.textContent = problem.message; error.hidden = false; }
          },
          accept: values => save(values, (current, now) => {
            const replacement = structuredClone(saved);
            replacement.pin ??= current.pin;
            settleExpired(replacement, now);
            return {replacement};
          }, 'Backup restored.'),
        });
      },
    })),
    clear: protectedAction(() => openDialog({
      title: 'Clear all data?',
      body: '<p class="hint">This permanently removes all timers, records and settings on this device.</p>'
        + confirmField('Clear all Game Time data on this device.') + pinField(),
      submit: 'Clear all data',
      accept: values => save(values, () => ({replacement: createData()}), 'Game Time data cleared.'),
    })),
  };
}
