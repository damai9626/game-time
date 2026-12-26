import { PLAYER_IDS, weekStats } from './model.js';
import { WEEKDAYS, WEEKDAYS_ZH, addDays, duration, formatDate, weekLabel, weekday } from './time.js';

export const TITLES = ['WEEKLY GAME TIME', '每周游戏时间记录'];
export const DATE_HEAD = 'Date / 日期';
const DAY_NOTES = {
  holiday: 'Holiday / 假日',
  closed: 'No Game Day / 停玩日',
  custom: 'Custom / 自定义',
};

export function reportData(data, monday, now) {
  const stats = weekStats(data, monday, now);
  const values = callback => PLAYER_IDS.map(callback);
  const rows = stats.days.map(({day, rule, users}) => ({
    label: WEEKDAYS_ZH[weekday(day)] + ' ' + WEEKDAYS[weekday(day)],
    detail: formatDate(day, {month: 'short', day: 'numeric'}),
    note: rule.movie ? 'Movie Night / 电影之夜' : DAY_NOTES[rule.kind] ?? '',
    values: values(player => (rule.movie || rule.kind === 'closed') && !users[player].used ? '—' : duration(users[player].used)),
  }));
  const totals = [
    {label: 'Weekly Allowance', detail: '每周额度', values: values(() => duration(stats.allowance))},
    {label: 'Total Played', detail: '实际使用', values: values(player => duration(stats.totals[player].played))},
    {label: 'Unused Time', detail: '剩余时间', values: values(player => duration(stats.totals[player].balance))},
  ];
  if (PLAYER_IDS.some(player => stats.totals[player].balance < 0)) {
    totals.push({label: 'Overtime', detail: '超时时间', values: values(player => duration(-stats.totals[player].balance))});
  }
  return {
    names: values(player => data.players[player]),
    dates: weekLabel(monday, true),
    filename: `Game-Time-${monday}_to_${addDays(monday, 6)}.pdf`,
    rows, totals,
  };
}

function drawReport(canvas, report) {
  const ctx = canvas.getContext('2d', {alpha: false});
  if (!ctx) throw new Error('PDF export is unavailable in this browser.');
  ctx.scale(canvas.width / 595.276, canvas.height / 841.89);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 595.276, 841.89);
  ctx.fillStyle = '#101010';
  const font = '"Game Time Report SC", system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
  function text(value, x, y, size, weight, width, align = 'left') {
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, width);
  }
  function line(y, thick = false) {
    ctx.strokeStyle = thick ? '#101010' : '#9e9e9e';
    ctx.lineWidth = thick ? 1.65 : .65;
    ctx.beginPath();
    ctx.moveTo(40, y);
    ctx.lineTo(555, y);
    ctx.stroke();
  }
  const centers = [374, 499];
  text(TITLES[0], 297.64, 68, 33, 850, 510, 'center');
  text(TITLES[1], 297.64, 101, 23, 750, 510, 'center');
  text(report.dates, 297.64, 128, 15, 550, 510, 'center');
  line(151, true);
  text(DATE_HEAD, 40, 180, 18, 800, 240);
  report.names.forEach((name, index) => text(name, centers[index], 180, 19, 800, 112, 'center'));
  line(195, true);
  report.rows.forEach((row, index) => {
    const y = 195 + 62 * index;
    text(row.label, 40, y + 26, 17, 800, 251);
    text(row.detail + (row.note ? '  ·  ' + row.note : ''), 40, y + 47, 12, 550, 251);
    row.values.forEach((value, column) => text(value, centers[column], y + 35, 20, 750, 112, 'center'));
    line(y + 62, index === 6);
  });
  report.totals.forEach((row, index) => {
    const y = 629 + 42 * index;
    text(row.label, 40, y + 17, 14, 750, 251);
    text(row.detail, 40, y + 33, 11, 550, 251);
    row.values.forEach((value, column) => text(value, centers[column], y + 26, 17, 750, 112, 'center'));
    line(y + 42);
  });
}

function imagePDF(image, width, height) {
  const encode = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let length = 0;
  function append(value) {
    const bytes = typeof value === 'string' ? encode.encode(value) : value;
    chunks.push(bytes);
    length += bytes.byteLength;
  }
  function object(content, stream) {
    offsets.push(length);
    append(offsets.length - 1 + ' 0 obj\n' + content);
    if (stream) {
      append('\nstream\n');
      append(stream);
      append('\nendstream');
    }
    append('\nendobj\n');
  }

  append('%PDF-1.4\n');
  append(Uint8Array.of(37, 226, 227, 207, 211, 10));
  const commands = encode.encode('q\n595.276 0 0 841.89 0 0 cm\n/Report Do\nQ\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.276 841.89] /Resources << /XObject << /Report 4 0 R >> >> /Contents 5 0 R >>');
  object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>`, image);
  object(`<< /Length ${commands.length} >>`, commands);
  const start = length;
  append('xref\n0 6\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10, '0') + ' 00000 n \n');
  append(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(chunks, {type: 'application/pdf'});
}

export async function exportPDF(report) {
  await document.fonts.load('750 23px "Game Time Report SC"', TITLES[1]);
  const canvas = document.createElement('canvas');
  canvas.width = 1654;
  canvas.height = 2339;
  drawReport(canvas, report);
  const encoded = canvas.toDataURL('image/jpeg', .97).split(',')[1];
  if (!encoded) throw new Error('The report could not be rendered.');
  const image = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
  return imagePDF(image, canvas.width, canvas.height);
}
