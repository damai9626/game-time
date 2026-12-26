import { APP_VERSION, PLAYER_IDS, ruleFor, weekStats } from './model.js';
import { DATE_HEAD, TITLES, reportData } from './report.js';
import { MINUTE, WEEKDAYS, addDays, daysInWeek, duration, formatDate, formatTime, wallTime, weekLabel, weekOf, weekday } from './time.js';

export function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
}

const h = escapeHTML;
const longDate = day => formatDate(day, {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'});

export function weekControls(monday) {
  return `<div class="week-controls">
    <button class="arrow" type="button" data-action="previous" aria-label="Previous week">‹</button>
    <span class="week-range">${weekLabel(monday)}</span>
    <button class="arrow" type="button" data-action="next" aria-label="Next week">›</button>
  </div>`;
}

function calendar(data, monday, today) {
  return `<div class="calendar" aria-label="Weekly calendar">${daysInWeek(monday).map(day => {
    const rule = ruleFor(data, day);
    const label = rule.holiday ? 'Holiday' : rule.movie ? 'Movie Night' : !rule.minutes ? 'Closed' : '';
    const className = rule.holiday ? 'is-holiday' : rule.movie ? 'is-movie' : !rule.minutes ? 'is-closed' : '';
    const date = formatDate(day, {month: 'short'});
    return `<button type="button" data-action="holiday" data-day="${day}" class="day ${className} ${day === today ? 'is-today' : ''}"
      aria-label="${longDate(day)}, ${rule.minutes} minutes${label ? ', ' + label : ''}. Holiday settings."
      ${day === today ? 'aria-current="date"' : ''}>
      <span class="day-weekday">${WEEKDAYS[weekday(day)].slice(0, 3)}</span>
      <span class="day-date">${Number(day.slice(-2))} <span class="day-month">${date}</span></span>
      <span class="day-rule">${rule.minutes} min</span>${label ? '<span class="day-note">' + label + '</span>' : ''}
    </button>`;
  }).join('')}</div>`;
}

function playerCard(data, player) {
  const name = data.players[player];
  return `<article class="player-card" data-player="${player}" aria-labelledby="name-${player}">
    <div class="card-inner">
      <div class="card-head">
        <div class="person"><span class="avatar ${player}" aria-hidden="true">${h([...name][0].toUpperCase())}</span><h3 id="name-${player}">${h(name)}</h3></div>
        <span class="session-badge" data-live="badge"></span>
      </div>
      <div class="metrics">
        <div class="metric"><span class="metric-label">Today Remaining</span><strong class="metric-value" data-live="today"></strong></div>
        <div class="metric next"><span class="metric-label" data-live="next-label"></span><strong class="metric-value" data-live="next"></strong><span class="metric-note" data-live="next-note" hidden></span></div>
      </div>
      <div class="session-meta"><span data-live="detail"></span><span class="overtime" data-live="overtime"></span></div>
      <button class="timer-action" type="button" data-action="timer" data-live="button" disabled>START</button>
    </div>
    <div class="card-foot"><span>Weekly Remaining</span><strong data-live="weekly"></strong></div>
  </article>`;
}

export function todayView(data, monday, today) {
  const liveWeek = monday === weekOf(today);
  return `<section class="hero" aria-labelledby="today-title">
    <div><p class="hero-kicker">Today in Eastern Time</p><h1 id="today-title"><span class="hero-weekday">${WEEKDAYS[weekday(today)]}<span class="hero-comma">, </span></span><span class="hero-date">${formatDate(today, {month:'long',day:'numeric'})}</span></h1></div>
    <div class="clock-panel"><div class="live-clock" data-clock></div><p class="clock-label">New York · ${today.slice(0,4)}</p></div>
  </section>
  ${weekday(today) === 0 ? '<div class="callout"><strong>Last Week’s Report</strong><button class="button primary" data-action="last-report">View report ›</button></div>' : ''}
  <section class="week-section" aria-labelledby="week-title">
    <div class="section-bar"><h2 id="week-title">${liveWeek ? 'This week' : 'Calendar week'}</h2>${weekControls(monday)}</div>
    ${calendar(data, monday, today)}
  </section>
  <section class="players-section" aria-labelledby="players-title">
    <div class="section-bar"><h2 id="players-title">Game timers</h2><span class="players-subhead">${liveWeek ? '' : 'Return to this week to start'}</span>${liveWeek ? '' : '<button class="button" data-action="current">This week</button>'}</div>
    <div class="player-grid">${PLAYER_IDS.map(player => playerCard(data, player)).join('')}</div>
  </section>
  ${data.pin ? '' : '<div class="callout"><div><strong>Set up a parent PIN</strong><br>Protect settings and record edits with six digits.</div><button class="button" data-action="setup">Set PIN</button></div>'}`;
}

function setText(el, value) {
  if (el.textContent !== value) el.textContent = value;
}

export function updateToday(main, data, time, view, browsedWeek) {
  setText(main.querySelector('[data-clock]'), formatTime(time));
  const liveWeek = browsedWeek === view.week.monday;
  for (const card of main.querySelectorAll('[data-player]')) {
    const id = card.dataset.player;
    const state = view.users[id];
    const items = Object.fromEntries([...card.querySelectorAll('[data-live]')].map(el => [el.dataset.live, el]));
    const next = view.nextDay === addDays(view.day, 1) && weekday(view.day) !== 6
      ? 'Tomorrow' : WEEKDAYS[weekday(view.nextDay)];
    setText(items.badge, state.active ? 'In progress' : state.blocked ? 'Unavailable' : 'Ready to play');
    setText(items.today, duration(state.today, {remaining: true}));
    setText(items['next-label'], next + ' Available');
    setText(items.next, duration(state.next, {remaining: true}));
    setText(items['next-note'], view.movieTomorrow ? 'Thursday · Movie Night' : '');
    items['next-note'].hidden = !view.movieTomorrow;
    const reason = state.active ? 'Expected End Time · ' + formatTime(state.active.expected)
      : !liveWeek ? 'Viewing another week' : state.blocked || 'Closes at ' + formatTime(wallTime(view.day, view.today.rule.closes, {later: true}));
    setText(items.detail, reason);
    setText(items.overtime, state.overtime > 0 ? 'Overtime: ' + duration(state.overtime) : '');
    setText(items.weekly, duration(state.weekly, {remaining: true}));
    card.classList.toggle('is-active', Boolean(state.active));
    items.button.disabled = !state.active && (!liveWeek || Boolean(state.blocked));
    items.button.dataset.mode = state.active ? 'end' : 'start';
    items.button.dataset.session = state.active?.id ?? '';
    items.button.setAttribute('aria-label', (state.active ? 'END' : 'START') + ' · ' + data.players[id]);
    setText(items.button, state.active ? '■  END' : '▶  START');
  }
}

function recordRow(record) {
  const flags = [record.automatic && 'Auto-ended', record.modified && 'Edited'].filter(Boolean).join(' · ');
  return `<li class="history-record"><span><b>${formatTime(record.start)} – ${formatTime(record.end)}</b><small>${h(duration(record.end - record.start))}${flags ? ' · ' + flags : ''}</small></span>
    <button class="button" data-action="edit" data-record="${h(record.id)}" aria-label="Edit session starting at ${formatTime(record.start)}">Edit</button></li>`;
}

export function weekOptions(data, today, monday) {
  const weeks = new Set([weekOf(today), addDays(weekOf(today), -7), monday]);
  for (const day of [...Object.keys(data.holidays), ...data.records.map(record => record.day)]) weeks.add(weekOf(day));
  return [...weeks].sort().reverse().map(week => `<option value="${week}" ${week === monday ? 'selected' : ''}>${weekLabel(week)}</option>`).join('');
}

export function historyView(data, monday, today, now) {
  const stats = weekStats(data, monday, now);
  return `<div class="view-heading"><div><h1>History</h1><p>Daily sessions and totals by week.</p></div>
    <div class="actions"><button class="button" data-action="view-report">View report</button><button class="button primary" data-action="add">+ Add session</button></div>
  </div>
  <div class="section-bar history-toolbar">
    <label><span class="sr-only">Recorded weeks</span><select class="week-select" data-week-select>${weekOptions(data, today, monday)}</select></label>
    ${weekControls(monday)}
  </div>
  <section class="panel"><div class="history-summary"><h2>Weekly totals</h2><span>${duration(stats.allowance)} each</span></div>
    <div class="history-grid">${PLAYER_IDS.map(id => `<div><h3>${h(data.players[id])}</h3>
      <p class="history-totals"><strong>${duration(stats.totals[id].played)}</strong> played · ${duration(Math.abs(stats.totals[id].balance), {remaining: stats.totals[id].balance > 0})} ${stats.totals[id].balance < 0 ? 'overtime' : 'remaining'}</p></div>`).join('')}</div>
  </section>
  ${stats.days.map(({day, rule, users}) => `<section class="panel">
    <div class="history-summary"><h2>${formatDate(day,{weekday:'long',month:'short',day:'numeric'})}</h2>
      ${rule.holiday || rule.movie ? `<span class="tag ${rule.holiday ? 'holiday' : ''}">${rule.holiday ? 'Holiday' : 'Movie Night'}</span>` : ''}
    </div>
    <div class="history-grid">${PLAYER_IDS.map(id => {
      const info = users[id];
      const active = data.active[id]?.day === day;
      return `<div><h3>${h(data.players[id])}</h3>
        ${info.records.length ? `<ul style="list-style:none;padding:0;margin:0">${info.records.map(recordRow).join('')}</ul>` : ''}
        ${active ? '<p class="history-totals">Session in progress</p>' : ''}
        <p class="history-totals"><strong>${duration(info.used)}</strong> played · ${duration(Math.abs(info.balance), {remaining: info.balance > 0})} ${rule.minutes ? (info.balance < 0 ? 'overtime' : 'remaining') : (info.balance < 0 ? 'debt carried forward' : 'carried forward')}</p>
      </div>`;
    }).join('')}</div>
  </section>`).join('')}`;
}

export function reportView(data, monday, today, now, lastReport) {
  const report = reportData(data, monday, now);
  function row(item) {
    const notes = item.note ? ' · ' + item.note : '';
    return `<tr><th scope="row">${h(item.label)}<small>${h(item.detail + notes)}</small></th>${item.values.map(value => `<td>${h(value)}</td>`).join('')}</tr>`;
  }
  return `<div class="view-heading no-print"><div><h1>${lastReport ? 'Last Week’s Report' : 'Weekly report'}</h1></div>
    <div class="actions"><button class="button" data-action="print">Print</button><button class="button primary" data-action="pdf">Export PDF</button></div>
  </div>
  <div class="section-bar history-toolbar no-print">
    <label><span class="sr-only">Report week</span><select class="week-select" data-week-select>${weekOptions(data, today, monday)}</select></label>
    ${weekControls(monday)}
  </div>
  <article class="report-sheet" aria-label="Weekly Game Time report">
    <div class="report-head"><h2>${TITLES[0]}</h2><p class="zh-title" lang="zh-Hans">${TITLES[1]}</p><p>${report.dates}</p></div>
    <table class="report-table">
      <colgroup><col><col><col></colgroup>
      <thead><tr><th scope="col">${DATE_HEAD}</th>${report.names.map(name => `<th scope="col">${h(name)}</th>`).join('')}</tr></thead>
      <tbody>${report.rows.map(row).join('')}</tbody><tfoot>${report.totals.map(row).join('')}</tfoot>
    </table>
  </article>
  ${lastReport ? '<div class="callout no-print"><span>Save a copy of your local records.</span><button class="button" data-action="backup">Export Backup</button></div>' : ''}`;
}

export function settingsView(data) {
  const settings = [
    ['Player names', PLAYER_IDS.map(id => data.players[id]).join(' · '), 'Edit', 'names'],
    ['Game rules', 'Daily allowances, playing hours and holidays.', 'Edit rules', 'rules'],
    ['Parent PIN', data.pin ? 'Six-digit PIN for protected changes.' : 'Create a six-digit PIN for protected changes.', data.pin ? 'Change PIN' : 'Set PIN', data.pin ? 'pin' : 'setup'],
    ['Export Backup', 'Save timers, records, rules and PIN information as JSON.', 'Export', 'backup'],
    ['Import Backup', 'Restore from a Game Time JSON file.', 'Import', 'import'],
    ['Clear All Data', 'Remove records and restore the default setup.', 'Clear', 'clear'],
  ];
  return `<div class="view-heading"><div><h1>Settings</h1><p>Game Time v${APP_VERSION}</p></div></div>
   <section class="panel">${settings.map(([title, detail, button, action]) => `<div class="setting-row"><div><h2>${title}</h2><p>${h(detail)}</p></div><button class="button ${action === 'clear' ? 'danger' : ''}" data-action="${action}">${button}</button></div>`).join('')}</section>`;
}

export function scheduleSummary(day, rule) {
  if (!rule.minutes) return rule.movie ? '0 min · Movie Night' : '0 min · Closed';
  const start = rule.opens ? formatTime(wallTime(day, rule.opens)) : 'Any time';
  return `${rule.minutes} min · ${start} to ${formatTime(wallTime(day, rule.closes, {later:true}))}`;
}
