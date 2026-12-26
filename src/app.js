import { PLAYER_IDS, dashboard, endSession, startSession } from './model.js';
import { exportPDF, reportData } from './report.js';
import { STORAGE_KEY, exportBackup, loadData, transact } from './storage.js';
import { addDays, easternDay, weekOf } from './time.js';
import { historyView, reportView, settingsView, todayView, updateToday } from './views.js';
import { adminActions } from './admin.js';

const main = document.querySelector('#main');
const dialog = document.querySelector('#modal');
const notice = document.querySelector('#notice');
let data;
let selected = null;
let currentDay;
let view = '';
let report;
let toastTimeout;
let pending = false;
let settling = false;
let dataError = '';
const timerClicks = {};

function route() {
  const page = location.hash.slice(1);
  return ['history', 'report', 'settings'].includes(page) ? page : 'today';
}

function activeWeek(now = Date.now()) {
  return selected ?? weekOf(easternDay(now));
}

function message(text) {
  notice.hidden = false;
  notice.textContent = text;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { notice.hidden = true; }, 4500);
}

function read() {
  try {
    data = loadData();
    dataError = '';
  } catch {
    dataError = 'Game Time could not read your saved data. Check your browser storage settings and reload.';
  }
}

function render(now = Date.now()) {
  view = route();
  currentDay = easternDay(now);
  const monday = activeWeek(now);
  for (const link of document.querySelectorAll('.topbar a')) {
    if (link.getAttribute('href') === '#' + view && !link.classList.contains('brand')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (dataError) {
    main.innerHTML = '<div class="panel"><h1>Storage unavailable</h1><p class="hint" role="alert"></p></div>';
    main.querySelector('[role="alert"]').textContent = dataError;
    return;
  }
  if (view === 'today') {
    main.innerHTML = todayView(data, monday, currentDay);
    updateToday(main, data, dashboard(data, now), monday);
  } else if (view === 'history') {
    main.innerHTML = historyView(data, monday, currentDay, now);
  } else if (view === 'report') {
    const last = monday === addDays(weekOf(currentDay), -7) && currentDay === weekOf(currentDay);
    report = reportData(data, monday, now);
    main.innerHTML = reportView(data, monday, currentDay, now, last);
  } else {
    main.innerHTML = settingsView(data);
  }
}

function refresh() {
  read();
  render();
}

function moveTo(week, page = view) {
  selected = week === weekOf(easternDay(Date.now())) ? null : week;
  if (page === view) render();
  else location.hash = page;
}

function download(file, filename) {
  const url = URL.createObjectURL(file);
  const link = Object.assign(document.createElement('a'), {href: url, download: filename});
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function backup() {
  const now = Date.now();
  const current = loadData();
  const file = new Blob([exportBackup(current, now)], {type: 'application/json'});
  download(file, 'Game-Time-Backup-' + easternDay(now) + '.json');
}

function openDialog({title, body, submit = 'Save', accept, extra = '', onExtra, prepare, wide = false}) {
  if (dialog.open) dialog.close();
  dialog.classList.toggle('wide', wide);
  dialog.innerHTML = `<form class="dialog-inner">
    <div class="dialog-head"><h2 id="dialog-title"></h2><button class="button close" type="button" aria-label="Close">×</button></div>
    ${body}
    <p class="form-error" role="alert" hidden></p>
    <div class="actions">${extra}<button type="submit" class="button primary">${submit}</button></div>
  </form>`;
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('.close').onclick = () => { if (!pending) dialog.close(); };
  const form = dialog.querySelector('form');
  const error = form.querySelector('.form-error');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending) return;
    const values = new FormData(form);
    const button = form.querySelector('[type="submit"]');
    pending = true;
    button.disabled = true;
    error.hidden = true;
    try {
      const after = await accept(values);
      dialog.close();
      if (typeof after === 'function') after();
    } catch (problem) {
      error.textContent = problem.message || 'The change could not be saved.';
      error.hidden = false;
    } finally {
      pending = false;
      button.disabled = false;
    }
  });
  if (onExtra && extra) form.querySelector('[data-extra]').onclick = () => { if (!pending) onExtra(form, error); };
  prepare?.(form);
  dialog.showModal();
}

dialog.addEventListener('cancel', event => { if (pending) event.preventDefault(); });
const admin = adminActions({openDialog, getData: () => data, activeWeek, message, backup, refresh});

async function timer(button) {
  const player = button.closest('[data-player]').dataset.player;
  const mode = button.dataset.mode;
  const session = button.dataset.session;
  if (!PLAYER_IDS.includes(player) || (timerClicks[player] ?? 0) > performance.now()) return;
  timerClicks[player] = performance.now() + 500;
  button.disabled = true;
  try {
    await transact((current, now) => {
      if (mode === 'end') return endSession(current, player, now, session);
      if (activeWeek(now) !== weekOf(easternDay(now))) return false;
      return startSession(current, player, now, crypto.randomUUID());
    });
  } finally {
    refresh();
  }
}

main.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled || dataError) return;
  const action = button.dataset.action;
  try {
    if (action === 'timer') await timer(button);
    else if (action === 'previous') moveTo(addDays(activeWeek(), -7));
    else if (action === 'next') moveTo(addDays(activeWeek(), 7));
    else if (action === 'current') moveTo(weekOf(easternDay(Date.now())));
    else if (action === 'last-report') moveTo(addDays(weekOf(easternDay(Date.now())), -7), 'report');
    else if (action === 'view-report') moveTo(activeWeek(), 'report');
    else if (action === 'pdf') {
      const snapshot = report;
      download(await exportPDF(snapshot), snapshot.filename);
    }
    else if (action === 'print') {
      await document.fonts.ready;
      const name = document.title;
      document.title = report.filename.replace(/\.pdf$/, '');
      try { window.print(); } finally { document.title = name; }
    }
    else if (action === 'backup') backup();
    else if (admin[action]) admin[action](button.dataset);
  } catch (error) {
    message(error.message || 'Game Time could not complete this action.');
  }
});

main.addEventListener('change', event => {
  if (event.target.matches('[data-week-select]')) moveTo(event.target.value);
});

document.querySelector('.topbar').addEventListener('click', event => {
  if (!event.target.closest('a[href="#today"]')) return;
  selected = null;
  if (view === 'today') render();
});

window.addEventListener('hashchange', () => {
  render();
  main.focus({preventScroll: true});
  window.scrollTo(0, 0);
});
window.addEventListener('storage', event => {
  if (event.key === null || event.key === STORAGE_KEY) {
    refresh();
    void tick();
  }
});

async function tick() {
  if (dataError || settling) return;
  const now = Date.now();
  if (PLAYER_IDS.some(player => data.active[player] && now >= data.active[player].cutoff)) {
    settling = true;
    try {
      await transact(() => false);
      refresh();
    } catch (error) {
      message(error.message || 'The timer could not be saved.');
    } finally {
      settling = false;
    }
  }
  if (easternDay(now) !== currentDay) render(now);
  if (view === 'today' && !dataError) updateToday(main, data, dashboard(data, now), activeWeek(now));
}

async function resume() {
  if (!dataError) {
    // Read again on restore because a second tab could have updated the data while suspended.
    refresh();
    await tick();
  }
}

read();
render();
void tick();
setInterval(() => { if (document.visibilityState === 'visible') void tick(); }, 1000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void resume(); });
window.addEventListener('pageshow', event => { if (event.persisted) void resume(); });

if ('serviceWorker' in navigator) {
  const status = document.querySelector('#offline-status');
  function showOfflineStatus() {
    status.textContent = navigator.serviceWorker.controller
      ? 'Ready offline · saved on this device' : 'Saved on this device';
  }
  navigator.serviceWorker.addEventListener('controllerchange', showOfflineStatus);
  navigator.serviceWorker.register('./sw.js').then(showOfflineStatus).catch(showOfflineStatus);
}
