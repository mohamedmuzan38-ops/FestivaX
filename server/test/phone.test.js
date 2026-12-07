import test from 'node:test';
import assert from 'node:assert/strict';
import { validateGuineaPhone } from '../src/utils/phone.js';

test('validateGuineaPhone rejette les numéros incomplets comme 612 et accepte 9 chiffres commençant par 6', () => {
  for (const bad of ['612', '+224 612', '+224612', '520123456', '62012345', '6201234567', '0620123456', '+33 6 12 34 56 78']) {
    const res = validateGuineaPhone(bad, { required: true });
    assert.equal(res.valid, false, `Attendu invalide pour "${bad}"`);
  }

  assert.equal(validateGuineaPhone('', { required: true }).valid, false);
  assert.equal(validateGuineaPhone('+224', { required: true }).valid, false);
  assert.equal(validateGuineaPhone('', { required: false }).valid, true);

  for (const good of ['620123456', '620 12 34 56', '+224 620 12 34 56', '+224620123456', '224620123456', '00224 620 12 34 56']) {
    const res = validateGuineaPhone(good, { required: true });
    assert.equal(res.valid, true, `Attendu valide pour "${good}"`);
    assert.equal(res.normalized, '+224 620 12 34 56');
    assert.equal(res.digits, '620123456');
  }

  // Conserve uniquement un numéro non-guinéen historique inchangé si facultatif
  const legacyUnchanged = validateGuineaPhone('+33 6 99 88 77 66', {
    required: false,
    existingPhone: '+33 6 99 88 77 66',
  });
  assert.equal(legacyUnchanged.valid, true);
});
