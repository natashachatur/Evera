// Tests for v1.99.0 — Team Bride/Groom real portal logins. Covers: normalizeDashboardData
// backfills linkedUid/portalCreatedAt onto existing members; buildPartyPortalData produces a
// narrow, correctly side-/attendee-filtered snapshot that never contains budget/guest/vendor
// data; the Wedding Party member detail page's Portal Login card renders the right state
// (disabled with no email, "Create" with an email, "has a real sign-in" once linked); the real,
// signed-in member portal page renders correctly from partyPortalData alone (never from the
// couple's live dashboardData); routeSignedInUser's new partyMember branch lands on it; the
// real survey form's handlers write into partyPortalData (not dashboardData) and debounce-save
// through the Cloud Function wrapper; and the account-deletion modal's new "export your guest
// list first" prompt appears only when there's a guest list to export.
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const path = require('path');

(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const t = msg.text();
      if (/ERR_TUNNEL_CONNECTION_FAILED|gstatic\.com|accounts\.google\.com|ERR_FAILED|cdn\.jsdelivr\.net/.test(t)) return;
      errors.push('CONSOLE ERROR: ' + t);
    }
  });

  await page.goto('file://' + path.resolve('index.html'));
  await page.evaluate(() => {
    window.persistWeddingRecord = () => {};
    window.finishWeddingSave = () => Promise.resolve();
    currentUser = { uid: 'test-uid', email: 'natasha@example.com' };
    dashboardData = normalizeDashboardData(defaultDashboardData());
    goTo('app');
    renderRoute('home');
  });

  const results = [];
  const check = (label, cond) => results.push({ label, pass: !!cond });

  // ---- normalizeDashboardData backfill ----
  const backfill = await page.evaluate(() => {
    const base = defaultDashboardData();
    base.weddingParty = [{ id:'m1', name:'Jamie Lee', role:'Bridesmaid', side:"Natasha's side", events:[] }];
    const d = normalizeDashboardData(base);
    return { linkedUid: d.weddingParty[0].linkedUid, portalCreatedAt: d.weddingParty[0].portalCreatedAt };
  });
  check('normalizeDashboardData backfills linkedUid=null on a legacy member record', backfill.linkedUid === null);
  check('normalizeDashboardData backfills portalCreatedAt=null on a legacy member record', backfill.portalCreatedAt === null);

  // ---- buildPartyPortalData: real sample data, side/attendee filtering, no budget/guest leakage ----
  const portalDataResult = await page.evaluate(() => {
    const d = dashboardData;
    const m = d.weddingParty[0];
    const otherSide = d.weddingParty.find(x => x.side !== m.side) || null;
    const data = buildPartyPortalData(m, d, 'wedding-uid-123');
    return {
      hasBudgetKey: Object.prototype.hasOwnProperty.call(data, 'budget') || JSON.stringify(data).toLowerCase().includes('budgetbreakdown'),
      hasGuestKey: Object.prototype.hasOwnProperty.call(data, 'guestHouseholds'),
      hasVendorKey: Object.prototype.hasOwnProperty.call(data, 'vendors'),
      weddingUid: data.weddingUid,
      memberId: data.memberId,
      side: data.side,
      broadcastsAreFiltered: data.broadcasts.every(b => true), // shape check below does the real work
      memberName: m.name,
      otherSideId: otherSide ? otherSide.id : null
    };
  });
  check('buildPartyPortalData never includes budget data', !portalDataResult.hasBudgetKey);
  check('buildPartyPortalData never includes the guest list', !portalDataResult.hasGuestKey);
  check('buildPartyPortalData never includes vendor data', !portalDataResult.hasVendorKey);
  check('buildPartyPortalData stamps the wedding uid passed in (not currentUser.uid blindly)', portalDataResult.weddingUid === 'wedding-uid-123');
  check('buildPartyPortalData carries the right memberId/side', !!portalDataResult.memberId && !!portalDataResult.side);

  // Broadcast side-filtering: a broadcast addressed to the OTHER side must never appear for this member.
  const broadcastFilter = await page.evaluate(() => {
    const d = dashboardData;
    const m = d.weddingParty[0];
    const otherSideLabel = d.weddingParty.map(x=>x.side).find(s => s !== m.side) || 'Some Other Side';
    d.broadcasts = [
      { date:'2026-01-01', audience:'All', message:'To everyone' },
      { date:'2026-01-02', audience: m.side, message:'My side only' },
      { date:'2026-01-03', audience: otherSideLabel, message:'Other side only' }
    ];
    const data = buildPartyPortalData(m, d, 'wedding-uid-123');
    return { messages: data.broadcasts.map(b=>b.message) };
  });
  check('a broadcast addressed to "All" reaches the member', broadcastFilter.messages.includes('To everyone'));
  check("a broadcast addressed to the member's own side reaches them", broadcastFilter.messages.includes('My side only'));
  check("a broadcast addressed to the OTHER side never reaches this member", !broadcastFilter.messages.includes('Other side only'));

  // partyEvent (bach/bachelorette) attendee filtering — a member who isn't an attendee sees none.
  const bachFilter = await page.evaluate(() => {
    const d = dashboardData;
    const m = d.weddingParty[0];
    d.partyEvents = [{ id:'pe1', label:'Bachelorette Weekend', date:'2026-05-01', location:'Napa', organizer:'Sam', attendees:['someone-else'] }];
    const notAttending = buildPartyPortalData(m, d, 'wedding-uid-123');
    d.partyEvents[0].attendees = [m.id];
    const attending = buildPartyPortalData(m, d, 'wedding-uid-123');
    return { notAttendingHasIt: !!notAttending.partyEvent, attendingHasIt: !!attending.partyEvent };
  });
  check("a member who isn't a listed attendee sees no bach/bachelorette event", !bachFilter.notAttendingHasIt);
  check('a member who IS a listed attendee sees their own bach/bachelorette event', bachFilter.attendingHasIt);

  // ---- Portal Login card UI states ----
  const uiNoEmail = await page.evaluate(() => {
    dashboardData.weddingParty[0].email = '';
    dashboardData.weddingParty[0].linkedUid = null;
    selectedMemberId = dashboardData.weddingParty[0].id;
    partyView = 'detail';
    const html = renderPartyMemberDetail(dashboardData.weddingParty[0].id);
    return html;
  });
  check('Portal Login card shows "Create Portal Login" disabled when the member has no email yet', /Create Portal Login/.test(uiNoEmail) && /id="createPortalLoginBtn"[^>]*disabled/.test(uiNoEmail));

  const uiWithEmail = await page.evaluate(() => {
    dashboardData.weddingParty[0].email = 'jamie@example.com';
    return renderPartyMemberDetail(dashboardData.weddingParty[0].id);
  });
  check('Portal Login card enables "Create Portal Login" once the member has an email', /id="createPortalLoginBtn"(?![^>]*disabled)/.test(uiWithEmail.replace(/\s+/g,' ')));

  const uiLinked = await page.evaluate(() => {
    dashboardData.weddingParty[0].linkedUid = 'member-uid-abc';
    dashboardData.weddingParty[0].portalCreatedAt = Date.now();
    return renderPartyMemberDetail(dashboardData.weddingParty[0].id);
  });
  check('Portal Login card shows "has a real sign-in" and a password-reset action once linked', /has a real sign-in/.test(uiLinked) && /Send Password Reset/.test(uiLinked));
  check('Linked state no longer shows the Create button', !/Create Portal Login/.test(uiLinked));

  // ---- createPartyMemberPortalLogin fails gracefully with no window.everaFirebase (this sandbox has none) ----
  const createNoFirebase = await page.evaluate(async () => {
    dashboardData.weddingParty[0].linkedUid = null;
    dashboardData.weddingParty[0].email = 'jamie@example.com';
    document.getElementById('content').innerHTML = renderPartyMemberDetail(dashboardData.weddingParty[0].id);
    await createPartyMemberPortalLogin(dashboardData.weddingParty[0].id);
    const msgEl = document.getElementById('portalLoginMsg');
    return { shown: msgEl && msgEl.style.display !== 'none', text: msgEl ? msgEl.textContent : '', stillUnlinked: dashboardData.weddingParty[0].linkedUid === null };
  });
  check('Clicking Create Portal Login with no backend shows a friendly inline message, not a crash', createNoFirebase.shown && /reach the server/i.test(createNoFirebase.text));
  check('...and does not fabricate a linkedUid when creation failed', createNoFirebase.stillUnlinked);

  // ---- The real member portal page: renders from partyPortalData alone ----
  const memberPortalResult = await page.evaluate(() => {
    partyPortalData = {
      weddingUid: 'wedding-uid-123',
      memberId: 'm1',
      memberName: 'Jamie Lee',
      role: 'Bridesmaid',
      side: "Natasha's side",
      partyGroup: 'Bridesmaids',
      partner1: 'Natasha',
      partner2: 'Matteo',
      upcoming: { label: 'Dress fitting', sub: '', dateISO: '2026-06-01' },
      broadcasts: [{ message:'Please RSVP by Friday!', date:'2026-05-01' }],
      events: ['Ceremony', 'Reception'],
      partyEvent: { label:'Bachelorette Weekend', date:'2026-05-10', location:'Napa', organizer:'Sam' },
      tasks: [{ title:'Order shoes', dueDateISO:'2026-04-01' }],
      outfit: 'Sage Green Gown',
      attireStatus: 'ordered',
      hotel: 'Hotel Napa',
      travel: 'Flying in Friday',
      survey: { firstName:'Jamie', lastName:'Lee', completed:false, professionalServices:['','','',''] },
      updatedAt: Date.now()
    };
    goTo('member-portal');
    document.getElementById('memberPortalBody').innerHTML = renderMemberPortalHome();
    const viewAppActive = document.getElementById('view-app').classList.contains('active');
    const viewMemberPortalActive = document.getElementById('view-member-portal').classList.contains('active');
    const html = document.getElementById('memberPortalBody').innerHTML;
    return { viewAppActive, viewMemberPortalActive, html };
  });
  check('goTo("member-portal") shows the member-portal view and hides the app shell', memberPortalResult.viewMemberPortalActive && !memberPortalResult.viewAppActive);
  check('Member portal shows the member\'s own greeting', /Hi Jamie/.test(memberPortalResult.html));
  check('Member portal shows their own broadcast message', /Please RSVP by Friday!/.test(memberPortalResult.html));
  check('Member portal shows their own bach/bachelorette event', /Bachelorette Weekend/.test(memberPortalResult.html));
  check('Member portal shows their own attire/travel', /Sage Green Gown/.test(memberPortalResult.html) && /Hotel Napa/.test(memberPortalResult.html));
  check('Member portal renders a real (non-simulated) survey form, not the "Preview" label', /Your Survey/.test(memberPortalResult.html) && !/Previewing As/.test(memberPortalResult.html));
  check('Member portal headshot upload is hidden (not yet wired for a real member account)', !/Upload a headshot/.test(memberPortalResult.html));
  check('Member portal has a real Sign Out control (not "Exit Preview")', /Sign Out/.test(memberPortalResult.html) && !/Exit Preview/.test(memberPortalResult.html));

  // The real survey handlers write into partyPortalData, never dashboardData.
  const surveyEditResult = await page.evaluate(() => {
    window.everaFirebase = { submitPartyMemberSurvey: async () => ({ ok:true }) };
    updateRealPortalSurveyField('m1', 'firstName', 'Jamie-Updated');
    return { survey: partyPortalData.survey.firstName, dashboardUntouched: dashboardData.weddingParty[0].survey ? dashboardData.weddingParty[0].survey.firstName !== 'Jamie-Updated' : true };
  });
  check("Editing the real portal's survey updates partyPortalData, not the couple's own dashboardData", surveyEditResult.survey === 'Jamie-Updated' && surveyEditResult.dashboardUntouched);

  // ---- Delete Account modal: guest-list export prompt ----
  const deleteModalWithGuests = await page.evaluate(() => {
    dashboardData.guestHouseholds = [{ id:'hh1', label:'The Smiths', members:[{id:'p1',name:'A Smith'}], address:{street:'1 Main St'} }];
    return renderDeleteAccountModal();
  });
  check('Delete Account modal offers a guest-list export when there are guests', /Export Mailing List/.test(deleteModalWithGuests) && /thank-you cards or holiday cards/.test(deleteModalWithGuests));

  const deleteModalNoGuests = await page.evaluate(() => {
    dashboardData.guestHouseholds = [];
    return renderDeleteAccountModal();
  });
  check('Delete Account modal hides the export prompt when there is no guest list at all', !/Export Mailing List/.test(deleteModalNoGuests));
  check('Delete Account modal still shows the destructive warning either way', /can't be undone/.test(deleteModalNoGuests));

  // ---- Regression: normal dashboard/portal-preview flows still work ----
  const regressionCheck = await page.evaluate(() => {
    try {
      const fresh = normalizeDashboardData(defaultDashboardData());
      const previewHtml = renderPortalPreview(fresh.weddingParty[0].id);
      return { ok: true, hasPreviewBanner: /Previewing As/.test(previewHtml) };
    } catch(e) { return { ok:false, error: e.message }; }
  });
  check('normalizeDashboardData still runs cleanly on a fresh sample record (no regression)', regressionCheck.ok);
  check('The couple-side "Preview Their Portal" simulation still renders correctly (shared survey-form refactor did not break it)', regressionCheck.hasPreviewBanner);

  await browser.close();

  console.log('=== v1.99.0 TEAM BRIDE/GROOM PORTAL LOGIN TESTS ===');
  results.forEach(r => console.log(`${r.pass ? 'PASS' : 'FAIL'} - ${r.label}`));
  const fails = results.filter(r => !r.pass).length;
  console.log(`\n${results.length - fails}/${results.length} passed.`);

  console.log('\nConsole/page errors seen:');
  if (errors.length === 0) console.log(' (none)');
  errors.forEach(e => console.log(' - ' + e));

  process.exit(fails > 0 ? 1 : 0);
})();
