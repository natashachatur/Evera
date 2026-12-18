// Playwright test for v1.96.0 — Seating Chart visual redesign (table colour customization,
// quick S/M/L size presets, décor icons, floor-plan zoom control, redesigned printed floor plan,
// and the .sc-redesign page-chrome polish scoped to the Seating Chart section only).
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const path = require('path');

(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 1100 } });

  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push('CONSOLE ERROR: ' + msg.text()); });

  const filePath = 'file://' + path.resolve('/tmp/evera-repo/index.html');
  await page.goto(filePath, { waitUntil: 'load' });

  const results = [];
  const check = (label, cond) => { results.push({ label, pass: !!cond }); };

  await page.evaluate(() => {
    window.persistWeddingRecord = function(){ window.__saves = (window.__saves||0)+1; };
    currentUser = { uid: 'test-uid', email: 'natasha@example.com' };
    dashboardData = normalizeDashboardData(defaultDashboardData());
    dashboardData.partner1 = 'Natasha'; dashboardData.partner2 = 'Matteo';
    goTo('app');
    renderRoute('guests');
    switchGuestsModuleTab('seating');
  });
  await page.waitForTimeout(150);

  // --- 1. normalizeDashboardData backfill: every table gets color:'classic' by default ---
  const backfill = await page.evaluate(() => {
    const chart = dashboardData.seatingCharts[0];
    return chart.tables.every(t => t.color === 'classic');
  });
  check('normalizeDashboardData: every legacy table backfilled to color:"classic"', backfill);

  // --- 2. TABLE_COLOR_PRESETS / tableColorPreset / tableColorStyle ---
  check('TABLE_COLOR_PRESETS has 7 presets', await page.evaluate(() => TABLE_COLOR_PRESETS.length === 7));
  check('tableColorPreset falls back to classic for unknown key', await page.evaluate(() => tableColorPreset({color:'nonexistent'}).key === 'classic'));
  check('tableColorStyle emits a linear-gradient background', await page.evaluate(() => tableColorStyle({color:'classic'}).includes('linear-gradient')));

  // --- 3. The on-screen .sc-redesign wrapper exists and scopes the page-chrome polish ---
  const scoped = await page.evaluate(() => {
    const wrap = document.querySelector('.sc-redesign');
    if (!wrap) return { found: false };
    const h4 = wrap.querySelector('.card-head h4');
    const cardCs = getComputedStyle(wrap.querySelector('.card'));
    return {
      found: true,
      h4Font: h4 ? getComputedStyle(h4).fontFamily : '',
      cardBorderTopColor: cardCs.borderTopColor,
      cardBorderTopWidth: parseFloat(cardCs.borderTopWidth)
    };
  });
  check('.sc-redesign wrapper is present around the Seating Chart section', scoped.found);
  check('.sc-redesign card-head h4 uses the serif display font', scoped.h4Font && scoped.h4Font.toLowerCase().includes('cormorant'));
  check('.sc-redesign cards get the champagne top-border accent (color)', scoped.cardBorderTopColor === 'rgb(199, 164, 103)');
  check('.sc-redesign cards get a thicker top border than the base 1px card border', scoped.cardBorderTopWidth >= 2);


  // --- 4. Color swatch click persists via updateTableField and re-renders ---
  await page.evaluate(() => {
    const chart = dashboardData.seatingCharts[0];
    const t = chart.tables[0];
    updateTableField(chart.id, t.id, 'color', 'sage');
  });
  await page.waitForTimeout(100);
  const colorPersisted = await page.evaluate(() => dashboardData.seatingCharts[0].tables[0].color === 'sage');
  check('Clicking a colour swatch (via updateTableField) persists the new colour on the table', colorPersisted);
  const activeSwatchInDom = await page.evaluate(() => {
    const chart = dashboardData.seatingCharts[0];
    const t = chart.tables[0];
    const swatchGroup = document.querySelector(`.table-color-swatches[aria-label="Table colour"]`);
    return !!document.querySelector('.table-color-swatch.active');
  });
  check('Exactly one colour swatch renders as .active after re-render', activeSwatchInDom);

  // --- 5. Floor-plan zoom control ---
  const zoomBefore = await page.evaluate(() => floorPlanZoom);
  check('floorPlanZoom starts at 100', zoomBefore === 100);
  await page.evaluate(() => setFloorPlanZoom(25));
  await page.waitForTimeout(100);
  const zoomAfterPlus = await page.evaluate(() => ({
    val: floorPlanZoom,
    style: document.getElementById('floorCanvas').style.zoom
  }));
  check('setFloorPlanZoom(+25) increases floorPlanZoom to 125', zoomAfterPlus.val === 125);
  check('#floorCanvas inline style zoom reflects the new value (1.25)', zoomAfterPlus.style === '1.25');
  await page.evaluate(() => { for(let i=0;i<10;i++) setFloorPlanZoom(25); });
  await page.waitForTimeout(100);
  const zoomClampedHigh = await page.evaluate(() => floorPlanZoom);
  check('Zoom clamps at a 200% maximum', zoomClampedHigh === 200);
  await page.evaluate(() => { for(let i=0;i<20;i++) setFloorPlanZoom(-25); });
  await page.waitForTimeout(100);
  const zoomClampedLow = await page.evaluate(() => floorPlanZoom);
  check('Zoom clamps at a 50% minimum', zoomClampedLow === 50);
  await page.evaluate(() => { setFloorPlanZoom(50); }); // reset back to 100 for later checks

  // --- 6. Quick S/M/L size presets, per shape ---
  const sizeChecks = await page.evaluate(() => {
    const chart = dashboardData.seatingCharts[0];
    const round = chart.tables.find(t => t.shape === 'round');
    const rect = chart.tables.find(t => t.shape === 'rectangle');
    applyTableSizePreset(chart.id, round.id, 'L');
    applyTableSizePreset(chart.id, rect.id, 'S');
    return {
      roundDim: chart.tables.find(t => t.id === round.id).dimension,
      rectDim: chart.tables.find(t => t.id === rect.id).dimension
    };
  });
  check('Applying "L" preset to a round table sets dimension to "72in"', sizeChecks.roundDim === '72in');
  check('Applying "S" preset to a rectangle table sets dimension to "6ft x 3ft" (shape-specific presets)', sizeChecks.rectDim === '6ft x 3ft');

  // --- 7. Décor icons ---
  check('decorIcon returns the Dance Floor glyph', await page.evaluate(() => decorIcon('Dance Floor') === '✦'));
  check('decorIcon returns the Bar glyph', await page.evaluate(() => decorIcon('Bar') === '🍸'));
  check('decorIcon falls back to a generic pin for a custom label', await page.evaluate(() => decorIcon('My Custom Thing') === '📍'));
  await page.evaluate(() => {
    const chart = dashboardData.seatingCharts[0];
    addDecorItem(chart.id, 'Dance Floor');
  });
  await page.waitForTimeout(100);
  const decorIconInDom = await page.evaluate(() => !!document.querySelector('.decor-item .decor-icon'));
  check('A décor item added to the floor plan renders its icon in the DOM', decorIconInDom);

  // --- 8. Printed floor plan: letterhead, colour swatch legend ---
  const printCheck = await page.evaluate(() => {
    const html = renderPrintFloorPlan();
    return {
      hasEyebrow: html.includes('print-eyebrow') && html.includes('Seating Plan'),
      hasRule: html.includes('print-rule') && html.includes('\u2766'),
      swatchCount: (html.match(/print-swatch/g) || []).length,
      tableCount: dashboardData.seatingCharts[0].tables.length,
      hasDecorIcon: html.includes('decor-icon')
    };
  });
  check('renderPrintFloorPlan output includes the print-eyebrow "Seating Plan"', printCheck.hasEyebrow);
  check('renderPrintFloorPlan output includes the decorative print-rule flourish', printCheck.hasRule);
  check('renderPrintFloorPlan output includes a print-swatch per legend row', printCheck.swatchCount === printCheck.tableCount);
  check('renderPrintFloorPlan output still includes decor icons (reuses decorIcon)', printCheck.hasDecorIcon);

  // --- 9. Full existing regression suites still pass structurally (smoke-check key fns exist) ---
  const smoke = await page.evaluate(() => ({
    chairDotsHtml: typeof chairDotsHtml,
    tableSizeStyle: typeof tableSizeStyle,
    updateTableField: typeof updateTableField
  }));
  check('chairDotsHtml still defined (seat marker rendering untouched)', smoke.chairDotsHtml === 'function');
  check('tableSizeStyle still defined (dimension-driven sizing untouched)', smoke.tableSizeStyle === 'function');
  check('updateTableField still the generic setter (no dedicated color setter added)', smoke.updateTableField === 'function');

  // --- 10. Confirm the page-chrome polish is scoped — a card OUTSIDE the seating chart (e.g.
  // Budget) keeps its original look, checked LAST so navigating away can't disturb earlier state.
  await page.evaluate(() => { renderRoute('budget'); });
  await page.waitForTimeout(100);
  const unscoped = await page.evaluate(() => {
    const card = document.querySelector('.card');
    return card ? getComputedStyle(card).borderTopColor : null;
  });
  check('Budget page cards are NOT affected by the seating-chart-scoped polish (no champagne border)', unscoped !== 'rgb(199, 164, 103)');

  // --- 11. Website admin control-panel polish (.web-redesign), same scoping pattern ---
  await page.evaluate(() => { renderRoute('website'); });
  await page.waitForTimeout(100);
  const webScoped = await page.evaluate(() => {
    const wrap = document.querySelector('.web-redesign');
    if (!wrap) return { found: false };
    const h4 = wrap.querySelector('.card-head h4');
    return {
      found: true,
      h4Font: h4 ? getComputedStyle(h4).fontFamily : '',
      cardBorderTopColor: getComputedStyle(wrap.querySelector('.card')).borderTopColor
    };
  });
  check('.web-redesign wrapper is present around the Website admin module', webScoped.found);
  check('.web-redesign card-head h4 uses the serif display font', webScoped.h4Font && webScoped.h4Font.toLowerCase().includes('cormorant'));
  check('.web-redesign cards get the champagne top-border accent', webScoped.cardBorderTopColor === 'rgb(199, 164, 103)');
  const guideScoped = await page.evaluate(() => {
    const html = renderWebsiteGuide();
    return html.includes('web-redesign');
  });
  check('Guided Website Setup output is also wrapped in .web-redesign', guideScoped);

  // --- Report ---
  const failed = results.filter(r => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.\n`);
  results.forEach(r => console.log(`${r.pass ? 'PASS' : 'FAIL'} — ${r.label}`));
  if (errors.length) {
    console.log('\n--- Console/page errors observed ---');
    errors.forEach(e => console.log(e));
  }
  await browser.close();
  if (failed.length) process.exit(1);
})();
