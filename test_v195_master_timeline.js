// Playwright test for v1.95.0, piece 1 of 2 — the Master Timeline enhancement
// (Operations View cluster, part 4 of 4). Natasha's confirmed direction: rather than build a
// second, separate "Master Timeline" feature, pull MORE into the existing cross-event Playbook
// Timeline — specifically each event's own Start Time / End Time / Access Time fields — so the
// timeline (and its PDF exports, and the Wedding Party specialty timeline) are never sparse just
// because nobody's manually typed in a run-of-show moment yet.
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
    window.__saves = 0;
    window.persistWeddingRecord = function(){ window.__saves++; };
    currentUser = { uid: 'test-uid', email: 'natasha@example.com' };
    dashboardData = normalizeDashboardData(defaultDashboardData());
    dashboardData.partner1 = 'Natasha'; dashboardData.partner2 = 'Matteo';
    goTo('app');
    renderRoute('home');
  });
  await page.waitForTimeout(150);

  // --- 1. parseLeadingTimeAndNote unit checks, against real sample accessTime strings ---
  const parseChecks = await page.evaluate(() => ({
    mehndi: parseLeadingTimeAndNote('11:00 AM (florals & henna station setup)'),
    sangeet: parseLeadingTimeAndNote('3:00 PM (stage & AV setup)'),
    empty: parseLeadingTimeAndNote(''),
    nullish: parseLeadingTimeAndNote(null),
    noParen: parseLeadingTimeAndNote('9:30 AM'),
    noLeadingTime: parseLeadingTimeAndNote('TBD — vendor to confirm')
  }));
  check('parseLeadingTimeAndNote: pulls "11:00 AM" out of the Mehndi access string', parseChecks.mehndi.time === '11:00 AM');
  check('parseLeadingTimeAndNote: folds the parenthetical into note, unwrapped', parseChecks.mehndi.note === 'florals & henna station setup');
  check('parseLeadingTimeAndNote: Sangeet access string parses too', parseChecks.sangeet.time === '3:00 PM' && parseChecks.sangeet.note === 'stage & AV setup');
  check('parseLeadingTimeAndNote: empty string -> null time, empty note', parseChecks.empty.time === null && parseChecks.empty.note === '');
  check('parseLeadingTimeAndNote: null -> null time, empty note (no throw)', parseChecks.nullish.time === null && parseChecks.nullish.note === '');
  check('parseLeadingTimeAndNote: a bare time with no note parses with empty note', parseChecks.noParen.time === '9:30 AM' && parseChecks.noParen.note === '');
  check('parseLeadingTimeAndNote: non-time text -> null time, full text as note (no mis-sort to midnight)', parseChecks.noLeadingTime.time === null && parseChecks.noLeadingTime.note === 'TBD — vendor to confirm');

  // --- 2. masterTimelineItems() against the real sample data: confirm dedup actually worked ---
  // By design, the sample data's manually-added moments already line up with every event's own
  // start/end/access times EXCEPT the Church Ceremony's end time (4:30 PM — no real moment there,
  // since the Reception's own civil-signing moment starts at 4:30 PM under a different event) and
  // the Reception's own access time (12:00 PM — no real moment there either). So exactly 2
  // synthetic entries should survive dedup against the 26 real ones.
  const masterInfo = await page.evaluate(() => {
    const master = masterTimelineItems();
    const real = dashboardData.playbookTimeline;
    const synthetic = master.filter(i => i.synthetic);
    return {
      totalCount: master.length,
      realCount: real.length,
      syntheticCount: synthetic.length,
      syntheticIds: synthetic.map(i => i.id).sort(),
      syntheticTitles: synthetic.map(i => i.title)
    };
  });
  check('masterTimelineItems(): total = real + synthetic survivors', masterInfo.totalCount === masterInfo.realCount + masterInfo.syntheticCount);
  check('masterTimelineItems(): exactly 2 synthetic entries survive dedup against the sample data', masterInfo.syntheticCount === 2);
  check('masterTimelineItems(): Church Ceremony end-time synthetic entry present (no real 4:30 PM moment for ev-church)', masterInfo.syntheticIds.includes('auto-end-ev-church'));
  check('masterTimelineItems(): Reception access-time synthetic entry present (no real 12:00 PM moment for ev-reception)', masterInfo.syntheticIds.includes('auto-access-ev-reception'));
  check('masterTimelineItems(): synthetic Reception access title folds in the parenthetical note', masterInfo.syntheticTitles.some(t => t.includes('vendor access begins') && t.includes('florals & décor delivery')));
  check('masterTimelineItems(): synthetic Church end title reads naturally', masterInfo.syntheticTitles.some(t => t === 'Church Ceremony ends'));

  // --- 3. A brand-new event with ZERO manual moments gets all 3 synthetic entries (access/start/end) ---
  const freshEventInfo = await page.evaluate(() => {
    dashboardData.events.push({
      id: 'ev-afterparty', name: 'After-Party', date: 'Sun, Apr 25', dateISO: '2027-04-25',
      startTime: '1:00 AM', endTime: '3:00 AM', accessTime: '12:30 AM (DJ load-in)',
      location: 'The Camden Rooftop', status: 'planning', guestCount: 60,
      vendorCategories: ['Late-Night Snacks']
    });
    const items = syntheticEventTimelineItems(dashboardData.events.find(e => e.id === 'ev-afterparty'));
    return {
      count: items.length,
      ids: items.map(i => i.id).sort(),
      accessTags: (items.find(i => i.id === 'auto-access-ev-afterparty') || {}).tags,
      startTags: (items.find(i => i.id === 'auto-start-ev-afterparty') || {}).tags,
      endTags: (items.find(i => i.id === 'auto-end-ev-afterparty') || {}).tags
    };
  });
  check('syntheticEventTimelineItems: a fresh event with no real moments gets all 3 synthetic entries', freshEventInfo.count === 3);
  check('syntheticEventTimelineItems: access/start/end ids as expected', JSON.stringify(freshEventInfo.ids) === JSON.stringify(['auto-access-ev-afterparty','auto-end-ev-afterparty','auto-start-ev-afterparty']));
  check('syntheticEventTimelineItems: the new vendor category flows through on the access-time entry', (freshEventInfo.accessTags||[]).includes('vendor:Late-Night Snacks'));
  check('syntheticEventTimelineItems: start-time entry is tagged weddingparty', (freshEventInfo.startTags||[]).includes('weddingparty'));
  check('syntheticEventTimelineItems: end-time entry is coordinator-only (not weddingparty)', (freshEventInfo.endTags||[]).includes('coordinator') && !(freshEventInfo.endTags||[]).includes('weddingparty'));

  // --- 4. The new vendor category ("Late-Night Snacks") now shows up in the vendor-category filter ---
  await page.evaluate(() => { playbookRole = 'vendor'; playbookVendorCategory = null; });
  const vendorSelectHtml = await page.evaluate(() => renderPlaybookVendorSelect());
  check('renderPlaybookVendorSelect(): picks up a category that only exists via a synthetic entry', vendorSelectHtml.includes('Late-Night Snacks'));

  // --- 5. Wedding Party specialty timeline includes the new synthetic weddingparty-tagged entries ---
  const partyItems = await page.evaluate(() => getWeddingPartyTimelineItems().map(i => i.id));
  check('getWeddingPartyTimelineItems(): includes the synthetic After-Party start-time entry', partyItems.includes('auto-start-ev-afterparty'));
  check('getWeddingPartyTimelineItems(): still includes real weddingparty-tagged moments (e17, Nikkah begins)', partyItems.includes('e17'));
  check('getWeddingPartyTimelineItems(): does NOT include the coordinator-only synthetic end entry', !partyItems.includes('auto-end-ev-afterparty'));

  // --- 6. Rendering: a synthetic row renders non-clickable with the Auto badge, no chevron ---
  await page.evaluate(() => { playbookRole = 'couple'; });
  const timelineHtml = await page.evaluate(() => renderPlaybookTimeline());
  check('renderPlaybookTimeline(): synthetic row carries the pb-item-auto class', timelineHtml.includes('pb-item-auto'));
  check('renderPlaybookTimeline(): synthetic row shows the "Auto" badge', timelineHtml.includes('pb-auto-badge') && timelineHtml.includes('>Auto<'));
  check('renderPlaybookTimeline(): synthetic row has NO onclick (not drillable — no real record to open)', !/pb-item-auto"[^>]*onclick/.test(timelineHtml) && !/onclick="openItemDetail\('auto-/.test(timelineHtml));
  check('renderPlaybookTimeline(): synthetic row has no chevron svg (visually distinct from a real, clickable moment)', (() => {
    const autoRowMatch = timelineHtml.match(/<div class="pb-item pb-item-auto"[\s\S]*?<\/div>\s*<\/div>/);
    return !!autoRowMatch && !autoRowMatch[0].includes('pb-chevron');
  })());
  check('renderPlaybookTimeline(): a real moment\'s row is untouched — still has its onclick + chevron', /onclick="openItemDetail\('e17'\)"/.test(timelineHtml) && timelineHtml.includes('pb-chevron'));

  // --- 7. PDF export model includes synthetic entries safely (no missing-field crash) ---
  const exportInfo = await page.evaluate(() => {
    const model = buildPlaybookExportModel('couple');
    const allItems = model.dayGroups.flatMap(g => g.items);
    return {
      hasSynthetic: allItems.some(i => i.synthetic),
      afterPartyEntriesPresent: ['auto-access-ev-afterparty','auto-start-ev-afterparty','auto-end-ev-afterparty'].every(id => allItems.some(i => i.id === id))
    };
  });
  check('buildPlaybookExportModel: includes synthetic entries in the printed Day-by-Day Timeline', exportInfo.hasSynthetic);
  check('buildPlaybookExportModel: the fresh After-Party event\'s synthetic entries all made it into the export', exportInfo.afterPartyEntriesPresent);
  const exportHtml = await page.evaluate(() => renderPlaybookExportDocument(buildPlaybookExportModel('couple')));
  check('renderPlaybookExportDocument: rendered real markup (no throw) for a model containing synthetic items', typeof exportHtml === 'string' && exportHtml.includes('pb-export-item'));

  // --- 8. Per-event "Linked Playbook Moments" tab is deliberately UNCHANGED — manual-only, no synthetic mixed in ---
  const eventTimelineTabHtml = await page.evaluate(() => {
    try { return renderEventTimelineTab(dashboardData.events.find(e=>e.id==='ev-afterparty')); }
    catch(e) { return '__ERROR__:' + e.message; }
  });
  check('renderEventTimelineTab: did not error for an event with only synthetic (no real) moments', !eventTimelineTabHtml.startsWith('__ERROR__'));
  check('renderEventTimelineTab: scope boundary held — no "Auto" badge leaked into the per-event manual tab', !eventTimelineTabHtml.includes('pb-auto-badge'));

  // --- 9. No real console/page errors across all of this ---
  check('no console/page errors were raised during any of the above', errors.length === 0);

  console.log('\n=== v1.95.0 Master Timeline test results ===');
  let fails = 0;
  results.forEach(r => {
    console.log(`${r.pass ? 'PASS' : 'FAIL'} — ${r.label}`);
    if (!r.pass) fails++;
  });
  console.log(`\n${results.length - fails}/${results.length} passed.`);
  if (errors.length) {
    console.log('\nConsole/page errors seen:');
    errors.forEach(e => console.log(' - ' + e));
  }

  await browser.close();
  process.exit(fails > 0 ? 1 : 0);
})();
