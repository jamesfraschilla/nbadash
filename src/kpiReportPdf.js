import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { KPI_REPORT_SECTIONS } from './kpiReportDefinitions.js';
import { formatKpiCalculation } from './kpiCalculations.js';
import { sortKpiRows } from './kpiReportSort.js';

const WIDTH = 1152, HEIGHT = 648, MARGIN = 34;
const colors = { ink: rgb(.05, .05, .06), gray: rgb(.89, .9, .91), score: rgb(.96, .83, .86), rating: rgb(.79, .88, .94), total: rgb(.88, .16, .12), muted: rgb(.4, .43, .47) };
const text = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[−–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7e]/g, '');
const valueText = (section, column, value) => value == null || value === '' ? ''
  : text(column.emphasis && typeof value === 'number' ? formatKpiCalculation(section, column.key, value) : value);

function wrap(value, font, size, width) {
  const lines = [];
  let line = '';
  for (const word of text(value).split(/\s+/)) {
    if (line && font.widthOfTextAtSize(`${line} ${word}`, size) > width) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}
function drawCell(page, font, value, x, top, width, height, { size = 13, color = colors.ink, fill, border = false } = {}) {
  if (fill || border) page.drawRectangle({ x, y: top - height, width, height, ...(fill ? { color: fill } : {}), ...(border ? { borderColor: colors.ink, borderWidth: .6 } : {}) });
  const paragraphs = (Array.isArray(value) ? value : [value]).map(text);
  const longest = paragraphs.flatMap(p => p.split(/\s+/)).reduce((n, w) => Math.max(n, font.widthOfTextAtSize(w, 1)), 1);
  size = Math.min(size, (width - 10) / longest);
  let lines = paragraphs.flatMap(p => wrap(p, font, size, width - 10));
  if (lines.length * size * 1.2 > height - 6) {
    size *= (height - 6) / (lines.length * size * 1.2);
    lines = paragraphs.flatMap(p => wrap(p, font, size, width - 10));
  }
  const lineHeight = size * 1.2;
  const firstY = top - (height - lines.length * lineHeight) / 2 - size;
  lines.forEach((line, index) => page.drawText(line, { x: x + (width - font.widthOfTextAtSize(line, size)) / 2, y: firstY - index * lineHeight, size, font, color }));
}
export function kpiPdfGameLabel(game = {}, teamId = 1610612764) {
  const home = String(game.homeTeam?.teamId) === String(teamId);
  const own = home ? game.homeTeam : game.awayTeam;
  const opponent = home ? game.awayTeam : game.homeTeam;
  const team = own?.teamName || own?.teamTricode || 'Team';
  const other = opponent?.teamCity || opponent?.teamName || opponent?.teamTricode || 'Opponent';
  const raw = game.gameDate || game.gameTimeUTC || game.gameDateTimeUTC;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(raw)) ? new Date(`${raw}T12:00:00Z`) : new Date(raw);
  const dateLabel = Number.isFinite(date.getTime()) ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: /^\d{4}-\d{2}-\d{2}$/.test(String(raw)) ? 'UTC' : 'America/New_York' }) : `Game ${game.gameId || ''}`;
  return text(`${team} ${home ? 'vs' : 'at'} ${other} - ${dateLabel}`).toUpperCase();
}

// Four vector pages, independent of the browser viewport, theme or scroll state.
// Manual denominators are included as in the original printed report examples.
export async function createKpiReportPdfBytes(report = {}, game = {}, sorts = {}) {
  const pdf = await PDFDocument.create();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.setTitle(`Game KPIs - ${game.gameId || ''}`);
  pdf.setSubject(kpiPdfGameLabel(game, report.teamId));
  for (const definition of KPI_REPORT_SECTIONS) {
    const page = pdf.addPage([WIDTH, HEIGHT]);
    const data = report[definition.key] || {};
    const rows = sortKpiRows(data.rows, sorts[definition.key]);
    drawCell(page, bold, definition.title.toUpperCase(), MARGIN, HEIGHT - 24, WIDTH - MARGIN * 2, 44, { size: 30 });
    page.drawLine({ start: { x: WIDTH * .2, y: HEIGHT - 76 }, end: { x: WIDTH * .8, y: HEIGHT - 76 }, thickness: 1.5, color: colors.ink });
    drawCell(page, bold, kpiPdfGameLabel(game, report.teamId), MARGIN, HEIGHT - 86, WIDTH - MARGIN * 2, 28, { size: 14 });
    const columns = [{ key: 'player', label: 'Player' }, ...definition.columns];
    const playerWidth = 152, statWidth = (WIDTH - MARGIN * 2 - playerWidth) / definition.columns.length;
    const widths = [playerWidth, ...definition.columns.map(() => statWidth)];
    const headerHeight = 84, top = HEIGHT - 145;
    const rowHeight = Math.min(30, (top - headerHeight - 110) / Math.max(rows.length, 1));
    let x = MARGIN;
    columns.forEach((column, index) => {
      drawCell(page, bold, [column.label.toUpperCase(), column.context?.toUpperCase(), column.weight].filter(Boolean), x, top, widths[index], headerHeight,
        { size: 12, fill: column.emphasis === 'rating' ? colors.rating : column.emphasis === 'score' ? colors.score : colors.gray, border: true });
      x += widths[index];
    });
    let y = top - headerHeight;
    for (const row of rows) {
      x = MARGIN;
      columns.forEach((column, index) => {
        drawCell(page, bold, index === 0 ? row.player : valueText(definition.key, column, row.values?.[column.key]), x, y, widths[index], rowHeight,
          { size: Math.min(14, rowHeight * .56), fill: column.emphasis === 'rating' ? colors.rating : column.emphasis === 'score' ? colors.score : undefined, border: true });
        x += widths[index];
      });
      y -= rowHeight;
    }
    if (!rows.length) { drawCell(page, normal, 'No player data loaded.', MARGIN, y, WIDTH - MARGIN * 2, rowHeight, { size: 13, color: colors.muted, border: true }); y -= rowHeight; }
    const footerHeight = 31;
    for (const [label, values, color, font] of [
      ['TOTAL', data.totals, colors.total, bold],
      [`SEASON AVG${Number.isInteger(report.seasonGames) && report.seasonGames > 0 ? ` (${report.seasonGames} GAMES)` : ''}`, data.seasonAverage, colors.ink, normal],
    ]) {
      x = MARGIN;
      columns.forEach((column, index) => {
        drawCell(page, font, index === 0 ? label : valueText(definition.key, column, values?.[column.key]), x, y - 5, widths[index], footerHeight, { size: 14, color });
        x += widths[index];
      });
      y -= footerHeight;
    }
    page.drawText(`${KPI_REPORT_SECTIONS.indexOf(definition) + 1} / 4`, { x: WIDTH - MARGIN - 25, y: 18, font: normal, size: 9, color: colors.muted });
  }
  return pdf.save();
}

export async function downloadKpiReportPdf(report, game, sorts) {
  const bytes = await createKpiReportPdfBytes(report, game, sorts);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url; link.download = `KPI-${String(game?.gameId || 'report').replace(/[^a-z0-9_-]/gi, '')}.pdf`; link.rel = 'noopener';
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
