/* Plain-Node test for the Team Bride/Groom portal survey write-back validator in functions/index.js
 * (submitPartyMemberSurvey) — no Firebase Functions Framework, no emulator, no real Firestore.
 * Exercises validateMemberSurveySubmission directly via exports._internal, mirroring the pattern
 * already used in rsvp_writeback.test.js and send.test.js. The onCall handler itself (which needs
 * a real Firestore transaction and a real partyMemberAccess lookup) is intentionally not exercised
 * here — same convention as submitGuestRsvp: covered by this project's manual end-to-end testing
 * for anything that needs real Firebase infrastructure.
 * Run with: node functions/test/party_member_survey.test.js */
const assert = require('assert');
const { validateMemberSurveySubmission } = require('../index.js')._internal;

let passed = 0, failed = 0;
function check(label, fn) {
  try { fn(); console.log('PASS -', label); passed++; }
  catch (e) { console.log('FAIL -', label, '-', e.message); failed++; }
}

check('rejects missing weddingUid', () => {
  assert.throws(() => validateMemberSurveySubmission({ memberId: 'm1', survey: { firstName: 'A' } }));
});
check('rejects missing memberId', () => {
  assert.throws(() => validateMemberSurveySubmission({ weddingUid: 'w1', survey: { firstName: 'A' } }));
});
check('rejects missing survey', () => {
  assert.throws(() => validateMemberSurveySubmission({ weddingUid: 'w1', memberId: 'm1' }));
});
check('rejects a survey that is an array, not an object', () => {
  assert.throws(() => validateMemberSurveySubmission({ weddingUid: 'w1', memberId: 'm1', survey: [] }));
});
check('accepts a valid minimal submission', () => {
  const r = validateMemberSurveySubmission({ weddingUid: 'w1', memberId: 'm1', survey: { firstName: 'Alex', team: 'Team Bride' } });
  assert.strictEqual(r.weddingUid, 'w1');
  assert.strictEqual(r.memberId, 'm1');
  assert.deepStrictEqual(r.survey, { firstName: 'Alex', team: 'Team Bride' });
});
check('strips functions/undefined via the JSON round-trip rather than throwing', () => {
  const r = validateMemberSurveySubmission({ weddingUid: 'w1', memberId: 'm1', survey: { firstName: 'Alex', bad: undefined } });
  assert.deepStrictEqual(r.survey, { firstName: 'Alex' });
});
check('rejects a survey over the size ceiling', () => {
  const huge = { notes: 'x'.repeat(25000) };
  assert.throws(() => validateMemberSurveySubmission({ weddingUid: 'w1', memberId: 'm1', survey: huge }));
});
check('accepts a survey with nested customAnswers/professionalServices (real shape)', () => {
  const survey = {
    firstName: 'Jordan', lastName: 'Lee', team: 'Team Groom',
    professionalServices: ['Hair', 'Makeup', '', ''],
    customAnswers: { q1: 'Blue' },
    completed: true
  };
  const r = validateMemberSurveySubmission({ weddingUid: 'w1', memberId: 'm1', survey });
  assert.deepStrictEqual(r.survey, survey);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
