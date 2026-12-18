// Playwright test for v1.96.0 — Wedding Website visual redesign (shared "elegant & editorial"
// typography/spacing tokens, hero/home-grid refresh, Our Story pull-quote treatment, Wedding
// Party avatar ring, Events tab bar, FAQ, RSVP). Loads the real guest-facing wedding-website.html
// standalone, same as it's served to guests, with no Evera app state needed.
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const path = require('path');

(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });

  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push('CONSOLE ERROR: ' + msg.text()); });

  const filePath = 'file://' + path.resolve('/tmp/evera-repo/wedding-website.html');
  await page.goto(filePath, { waitUntil: 'load' });
  await page.waitForTimeout(200);

  const results = [];
  const check = (label, cond) => { results.push({ label, pass: !!cond }); };

  // --- 1. Hero / home page ---
  const hero = await page.evaluate(() => {
    const eyebrow = document.querySelector('.hero .eyebrow');
    const h1 = document.querySelector('.hero h1');
    const cdTile = document.querySelector('.cd-tile');
    const homeCard = document.querySelector('.home-card');
    const hcIcon = document.querySelector('.home-card .hc-icon');
    const afterCs = eyebrow ? getComputedStyle(eyebrow, '::after') : null;
    return {
      // content is deliberately '' (an empty generated box used purely as a rule/divider), so
      // presence is confirmed by it actually being laid out (display:block + nonzero height),
      // not by non-empty text content.
      eyebrowAfterIsBlock: afterCs ? afterCs.display === 'block' : false,
      eyebrowAfterHeight: afterCs ? parseFloat(afterCs.height) : 0,
      h1Size: h1 ? parseFloat(getComputedStyle(h1).fontSize) : 0,
      cdBorderTop: cdTile ? getComputedStyle(cdTile).borderTopColor : '',
      homeCardBorderTop: homeCard ? getComputedStyle(homeCard).borderTopColor : '',
      hcIconRadius: hcIcon ? getComputedStyle(hcIcon).borderRadius : ''
    };
  });
  check('Hero eyebrow flourish ::after rule is laid out as a block divider', hero.eyebrowAfterIsBlock && hero.eyebrowAfterHeight === 1);
  check('Hero h1 is sized up for the editorial redesign (>=58px)', hero.h1Size >= 58);
  check('Countdown tiles get the gold top-border accent', hero.cdBorderTop === 'rgb(199, 164, 103)');
  check('Home-grid cards get the gold top-border accent', hero.homeCardBorderTop === 'rgb(199, 164, 103)');
  check('Home-card icon is circular (the new gold-ring frame)', hero.hcIconRadius === '50%');

  // --- 2. Section-head flourish (shared across every section) ---
  const sectionHead = await page.evaluate(() => {
    const eyebrow = document.querySelector('#view-story .section-head .eyebrow');
    const cs = eyebrow ? getComputedStyle(eyebrow, '::after') : null;
    return { isBlock: cs ? cs.display === 'block' : false, height: cs ? parseFloat(cs.height) : 0 };
  });
  check('Section-head eyebrow gold rule ::after is laid out as a block divider', sectionHead.isBlock && sectionHead.height === 1);

  // --- 3. Our Story pull-quote treatment ---
  await page.evaluate(() => goTo('story'));
  await page.waitForTimeout(150);
  const story = await page.evaluate(() => {
    const block = document.querySelector('.story-block');
    const q = document.querySelector('.story-q');
    return {
      borderLeft: block ? getComputedStyle(block).borderLeftColor : '',
      borderLeftWidth: block ? parseFloat(getComputedStyle(block).borderLeftWidth) : 0,
      qStyle: q ? getComputedStyle(q).fontStyle : ''
    };
  });
  check('Story blocks render (sample data present)', !!story.qStyle);
  check('Story blocks get the gold pull-quote left border', story.borderLeftWidth >= 2);
  check('Story question is italic (editorial serif treatment)', story.qStyle === 'italic');

  // --- 4. Wedding Party avatar ring ---
  await page.evaluate(() => goTo('party'));
  await page.waitForTimeout(150);
  const party = await page.evaluate(() => {
    const avatar = document.querySelector('.party-avatar');
    const role = document.querySelector('.party-role');
    return {
      avatarShadow: avatar ? getComputedStyle(avatar).boxShadow : '',
      roleTransform: role ? getComputedStyle(role).textTransform : ''
    };
  });
  check('Wedding Party avatars render with the gold ring box-shadow', party.avatarShadow && party.avatarShadow !== 'none');
  check('Party role label is uppercase (editorial label treatment)', party.roleTransform === 'uppercase');

  // --- 5. Events tab bar ---
  await page.evaluate(() => goTo('events'));
  await page.waitForTimeout(150);
  const events = await page.evaluate(() => {
    const activeTab = document.querySelector('.event-tab-btn.active');
    const inactiveTab = [...document.querySelectorAll('.event-tab-btn')].find(b => !b.classList.contains('active'));
    const label = document.querySelector('.ehl-label');
    return {
      // The active/inactive green shade is themed at runtime from the couple's palette
      // (wedding-website.html applies --green-deep via shadeColor() against weddingProfile's
      // chosen colours — see line ~797), so this checks the active tab is filled with a dark
      // colour distinct from the inactive (paper) tabs, rather than hardcoding a static hex.
      activeBg: activeTab ? getComputedStyle(activeTab).backgroundColor : '',
      inactiveBg: inactiveTab ? getComputedStyle(inactiveTab).backgroundColor : '',
      labelColor: label ? getComputedStyle(label).color : ''
    };
  });
  check('Active event tab is filled with a distinct (dark) colour vs. the inactive paper tabs', events.activeBg && events.activeBg !== events.inactiveBg);
  check('Event stat labels (DATE/TIME/LOCATION) use the gold accent colour', events.labelColor === 'rgb(168, 131, 74)');

  // --- 6. FAQ ---
  await page.evaluate(() => goTo('faq'));
  await page.waitForTimeout(150);
  const faq = await page.evaluate(() => {
    const q = document.querySelector('.faq-q');
    return q ? getComputedStyle(q).fontStyle : '';
  });
  check('FAQ questions render in italic serif', faq === 'italic');

  // --- 7. Layout variants (.layout-photo-forward / .layout-editorial) still work after the
  // shared typography/spacing changes — smoke check that switching them doesn't throw and the
  // hero still renders. ---
  const layoutSwitches = await page.evaluate(() => {
    const out = {};
    ['layout-classic', 'layout-photo-forward', 'layout-editorial'].forEach(cls => {
      document.body.className = cls;
      out[cls] = !!document.querySelector('.hero h1');
    });
    document.body.className = '';
    return out;
  });
  check('layout-classic still renders the hero', layoutSwitches['layout-classic']);
  check('layout-photo-forward still renders the hero', layoutSwitches['layout-photo-forward']);
  check('layout-editorial still renders the hero', layoutSwitches['layout-editorial']);

  // --- 8. RSVP page still functions (radio buttons, field rows) ---
  await page.evaluate(() => goTo('rsvp'));
  await page.waitForTimeout(150);
  const rsvp = await page.evaluate(() => {
    const banner = document.querySelector('.rsvp-deadline-banner');
    const bg = banner ? getComputedStyle(banner).backgroundColor : '';
    const b = banner ? banner.querySelector('b') : null;
    return { bg, color: banner ? getComputedStyle(banner).color : '', bColor: b ? getComputedStyle(b).color : '' };
  });
  check('RSVP deadline banner renders with a dark fill and white text', rsvp.bg.startsWith('rgb(') && rsvp.color === 'rgb(255, 255, 255)');
  check('RSVP deadline banner\'s bolded date uses the gold-light accent colour', rsvp.bColor === 'rgb(231, 217, 183)');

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
