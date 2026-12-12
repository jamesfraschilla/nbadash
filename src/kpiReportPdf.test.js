import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { createKpiReportPdfBytes, kpiPdfGameLabel } from './kpiReportPdf.js';
import { calculateKpiReport } from './kpiCalculations.js';
import { kpiReferenceReport } from '../tests/fixtures/kpiReferenceReport.js';

function pageText(pdf, page) {
  return page.node.Contents().asArray().map(ref => {
    const stream = pdf.context.lookup(ref);
    assert.ok(stream instanceof PDFRawStream);
    return [...new TextDecoder().decode(decodePDFRawStream(stream).decode()).matchAll(/<([0-9A-F]+)> Tj/g)]
      .map(match => Buffer.from(match[1], 'hex').toString('latin1')).join('\n');
  }).join('\n');
}
const game = { gameId: '0022601218', gameDate: '2026-12-10', homeTeam: { teamId: 1610612764, teamName: 'Wizards' }, awayTeam: { teamId: 1610612754, teamCity: 'Indiana' } };

test('KPI PDF has exactly four landscape vector pages, full columns and correct sorted values', async () => {
  const report = calculateKpiReport(kpiReferenceReport().report);
  const before = structuredClone(report);
  const pdf = await PDFDocument.load(await createKpiReportPdfBytes(report, game, { finishingPossessions: { key: 'totalRebScore', direction: 'descending' } }));
  assert.equal(pdf.getPageCount(), 4);
  for (const [index, page] of pdf.getPages().entries()) {
    assert.ok(page.getWidth() > page.getHeight());
    const content = pageText(pdf, page);
    assert.ok(content.includes(['FINISHING POSSESSIONS', 'CREATING ADVANTAGES', 'DEFENSIVE ACTIVITY', 'TOTALS'][index]));
    assert.ok(content.includes('WIZARDS VS INDIANA - DEC 10, 2026'));
    assert.equal((content.match(/SEASON AVG/g) || []).length, 1);
    for (const name of Object.keys(kpiReferenceReport().expected)) assert.ok(content.includes(name));
    assert.ok(!/undefined|NaN|Infinity/.test(content));
  }
  const finishing = pageText(pdf, pdf.getPage(0));
  assert.ok(finishing.indexOf('DAVIS') < finishing.indexOf('YOUNG'));
  assert.ok(finishing.includes('DEFENSE') && finishing.includes('OFFENSE'));
  assert.ok(pageText(pdf, pdf.getPage(1)).includes('POSS #'));
  assert.ok(pageText(pdf, pdf.getPage(2)).includes('POSS #'));
  assert.ok(pageText(pdf, pdf.getPage(3)).includes('0.42'));
  assert.deepEqual(report, before);
});

test('empty or incomplete reports still export four pages without inventing stats or dates', async () => {
  const pdf = await PDFDocument.load(await createKpiReportPdfBytes({}, { gameId: '0022601218' }));
  assert.equal(pdf.getPageCount(), 4);
  for (const page of pdf.getPages()) assert.ok(pageText(pdf, page).includes('No player data loaded.'));
  assert.equal(kpiPdfGameLabel(game), 'WIZARDS VS INDIANA - DEC 10, 2026');
});
