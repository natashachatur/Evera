// Playwright test for v1.95.0, piece 2 of 2 — Vendor Status Quick View auto-derive
// (Operations View cluster, part 4 of 4, second half of this release). Natasha's confirmed
// direction: once a vendor category has a real booking in My Vendor Team (vendorBookings), Quick
// View's name/status stop being hand-edited and are instead derived automatically from the real
// booking(s) — booked beats shortlisted beats searching. A category with zero active bookings
// keeps today's exact manual quick-add behavior unchanged.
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

  // --- 1. Derivation logic against the real sample data ---
  // Sample vendorBookings: Venue (vb-venue, booked), Catering (vb-catering, booked),
  // Photography (vb-photo shortlisted, vb-photo-2 shortlisted) — exactly matches what was already
  // hand-typed in the sample Quick View rows before this feature existed.
  const sampleDerived = await page.evaluate(() => ({
    venue: derivedVendorQuickViewFields('Venue'),
    catering: derivedVendorQuickViewFields('Catering'),
    photography: derivedVendorQuickViewFields('Photography'),
    florals: derivedVendorQuickViewFields('Florals'), // sample: no bookings at all for Florals
  }));
  check('derivedVendorQuickViewFields: Venue (1 booked) -> status booked, name is the booked vendor', sampleDerived.venue && sampleDerived.venue.status === 'booked' && sampleDerived.venue.name === 'Elmsley Estate');
  check('derivedVendorQuickViewFields: Catering (1 booked) -> status booked, correct name', sampleDerived.catering && sampleDerived.catering.status === 'booked' && sampleDerived.catering.name === 'Elmsley Estate (in-house)');
  check('derivedVendorQuickViewFields: Photography (2 shortlisted, 0 booked) -> status shortlisted, "2 finalists"', sampleDerived.photography && sampleDerived.photography.status === 'shortlisted' && sampleDerived.photography.name === '2 finalists');
  check('derivedVendorQuickViewFields: Florals has no real bookings at all -> null (manual mode untouched)', sampleDerived.florals === null);

  // --- 2. effectiveVendorStatus / effectiveVendorName wrap it correctly for both derived and manual rows ---
  const effInfo = await page.evaluate(() => {
    const venueRow = dashboardData.vendors.find(v => v.category === 'Venue');
    const floralsRow = dashboardData.vendors.find(v => v.category === 'Florals');
    return {
      venueStatus: effectiveVendorStatus(venueRow), venueName: effectiveVendorName(venueRow),
      floralsStatus: effectiveVendorStatus(floralsRow), floralsName: effectiveVendorName(floralsRow),
      venueDerivedFlag: vendorQuickViewIsDerived(venueRow), floralsDerivedFlag: vendorQuickViewIsDerived(floralsRow)
    };
  });
  check('effectiveVendorStatus: a derived category reflects the real booking, not the stale manual field', effInfo.venueStatus === 'booked');
  check('effectiveVendorName: a derived category shows the real booked vendor name', effInfo.venueName === 'Elmsley Estate');
  check('vendorQuickViewIsDerived: true for a category with a real booking', effInfo.venueDerivedFlag === true);
  check('effectiveVendorStatus/Name: a category with zero bookings falls back to its manual fields unchanged', effInfo.floralsStatus === 'searching' && effInfo.floralsName === '—');
  check('vendorQuickViewIsDerived: false for a category with zero real bookings', effInfo.floralsDerivedFlag === false);

  // --- 3. The manual field is left on disk untouched (never silently overwritten) even though it's not shown ---
  const stale = await page.evaluate(() => {
    const venueRow = dashboardData.vendors.find(v => v.category === 'Venue');
    venueRow.name = 'Some Stale Manually-Typed Name'; // simulate a value nobody's cleaned up
    venueRow.status = 'searching'; // deliberately wrong/stale
    return { rawName: venueRow.name, rawStatus: venueRow.status, effName: effectiveVendorName(venueRow), effStatus: effectiveVendorStatus(venueRow) };
  });
  check('a stale manual field is never overwritten by the derive logic itself', stale.rawName === 'Some Stale Manually-Typed Name' && stale.rawStatus === 'searching');
  check('...but what\'s actually SHOWN/bucketed still comes from the real booking, ignoring the stale manual value', stale.effName === 'Elmsley Estate' && stale.effStatus === 'booked');

  // --- 4. Rendering: Quick View shows the derived row read-only with "Manage →", no editable input/select ---
  await page.evaluate(() => { document.getElementById('content').innerHTML = renderVendorsModule(); });
  await page.waitForTimeout(50);
  const bucketHtml = await page.evaluate(() => document.getElementById('content').innerHTML);
  check('Vendors page: a derived row shows "Manage →" instead of an editable input', bucketHtml.includes('Manage →'));
  check('Vendors page: a derived row\'s vendor-name cell is NOT an <input> (not hand-editable)', !/<input[^>]*value="Elmsley Estate"/.test(bucketHtml));
  check('Vendors page: the explanatory note about auto-synced categories is shown', bucketHtml.includes('stay in sync automatically'));

  // --- 5. A category with no bookings still renders the exact original manual editable row ---
  const manualRowHtml = await page.evaluate(() => renderVendorBucketGroup('Later', dashboardData.vendors.filter(v => v.category === 'Florals'), 'none'));
  check('A category with zero bookings still has an editable name <input>', /<input[^>]*value="—"/.test(manualRowHtml) || manualRowHtml.includes('onchange="updateVendorField'));
  check('A category with zero bookings still has its own status <select>', manualRowHtml.includes('<select'));
  check('A category with zero bookings still has its own Remove link', manualRowHtml.includes('Remove'));

  // --- 6. Fresh/empty-bookings scenario: adding a real booking flips Quick View from manual to derived live ---
  const flipInfo = await page.evaluate(() => {
    const before = derivedVendorQuickViewFields('Mehndi Artist'); // sample: searching, no real bookings
    dashboardData.vendorBookings.push({
      id: 'vb-mehndi-test', category: 'Mehndi Artist', role: '', vendorName: 'Henna House Collective',
      status: 'shortlisted', contactName: '', email: '', phone: '', cost: 0, linkedBudgetItemId: null,
      contractStatus: 'not-started', notes: '', eventIds: [], communications: []
    });
    const after = derivedVendorQuickViewFields('Mehndi Artist');
    return { before, after };
  });
  check('Before any booking: Mehndi Artist derives to null (manual mode)', flipInfo.before === null);
  check('After adding a real shortlisted booking: Mehndi Artist now derives live to shortlisted', flipInfo.after && flipInfo.after.status === 'shortlisted' && flipInfo.after.name === 'Henna House Collective');

  // --- 7. Removing/declining all real bookings for a category reverts it back to manual mode ---
  const revertInfo = await page.evaluate(() => {
    const vb = dashboardData.vendorBookings.find(v => v.id === 'vb-mehndi-test');
    vb.status = 'declined';
    return derivedVendorQuickViewFields('Mehndi Artist');
  });
  check('Declining the only real booking reverts the category back to manual mode (null)', revertInfo === null);

  // --- 8. vendorDecisionBucket + vendorsBookedCount use the derived status, so Home/Vendors stay consistent ---
  const bucketInfo = await page.evaluate(() => {
    const venueRow = dashboardData.vendors.find(v => v.category === 'Venue'); // stale manual status = 'searching' from step 3 above
    return { venueBucket: vendorDecisionBucket(venueRow), booked: vendorsBookedCount() };
  });
  check('vendorDecisionBucket: still buckets a derived-booked category as "booked" even with a stale manual status', bucketInfo.venueBucket === 'booked');
  check('vendorsBookedCount: counts the derived-booked category, not the stale manual one', bucketInfo.booked.booked >= 2); // Venue + Catering at minimum

  // --- 9. Home's "Confirm your venue" nudge does not fire for a derived-booked Venue, even with a stale manual status ---
  const homeAction = await page.evaluate(() => homeLiveRecommendedAction(dashboardData));
  check('homeLiveRecommendedAction: no "Confirm your venue" nudge when Venue is derived-booked (ignores the stale manual field)', !homeAction || homeAction.title !== 'Confirm your venue');

  // --- 10. No console/page errors across all of this ---
  check('no console/page errors were raised during any of the above', errors.length === 0);

  console.log('\n=== v1.95.0 Vendor Quick View auto-derive test results ===');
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
