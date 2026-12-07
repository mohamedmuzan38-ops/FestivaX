/**
 * Validation et normalisation des numéros de téléphone guinéens (+224).
 * Format national attendu : 9 chiffres commençant par 6 (ex. 620 00 00 00).
 */

export const GUINEA_DIAL_CODE = '+224';
export const GUINEA_PHONE_ERROR =
  'Numéro de téléphone guinéen invalide : saisissez 9 chiffres commençant par 6 (ex. 620 00 00 00).';

export function formatGuineaLocalDigits(digits) {
  return `${digits.slice(0, 3)} ${digits.slice(3, 5)} ${digits.slice(5, 7)} ${digits.slice(7, 9)}`;
}

export function extractGuineaLocalDigits(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;

  if (str.startsWith('+') && !str.startsWith('+224')) {
    return null;
  }
  if (str.startsWith('00') && !str.startsWith('00224')) {
    return null;
  }

  let digits = str.replace(/\D/g, '');
  if (str.startsWith('+224') || str.startsWith('00224') || (digits.startsWith('224') && digits.length > 9)) {
    if (digits.startsWith('00224')) {
      digits = digits.slice(5);
    } else if (digits.startsWith('224')) {
      digits = digits.slice(3);
    }
  }

  if (!/^6\d{8}$/.test(digits)) {
    return null;
  }
  return digits;
}

export function validateGuineaPhone(
  raw,
  { required = false, requiredMessage, existingPhone = '' } = {}
) {
  const str = String(raw || '').trim();
  if (!str || str === GUINEA_DIAL_CODE) {
    if (required) {
      return {
        valid: false,
        normalized: '',
        digits: '',
        error: requiredMessage || 'Le numéro de téléphone guinéen est obligatoire (9 chiffres commençant par 6).',
      };
    }
    return { valid: true, normalized: '', digits: '', error: null };
  }

  // Conserve uniquement un éventuel numéro historique non-guinéen inchangé (comptes de démo)
  if (!required && existingPhone && str === existingPhone && !str.startsWith(GUINEA_DIAL_CODE)) {
    return { valid: true, normalized: str, digits: '', error: null };
  }

  const localDigits = extractGuineaLocalDigits(str);
  if (!localDigits) {
    return {
      valid: false,
      normalized: '',
      digits: '',
      error: GUINEA_PHONE_ERROR,
    };
  }

  return {
    valid: true,
    normalized: `${GUINEA_DIAL_CODE} ${formatGuineaLocalDigits(localDigits)}`,
    digits: localDigits,
    error: null,
  };
}
