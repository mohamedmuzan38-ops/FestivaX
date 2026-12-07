export const GUINEA_DIAL_CODE = '+224';
export const GUINEA_PHONE_ERROR =
  'Numéro guinéen invalide : saisissez 9 chiffres commençant par 6 (ex. 620 00 00 00).';
export const GUINEA_PHONE_REQUIRED_ERROR =
  'Le numéro de téléphone guinéen est obligatoire (9 chiffres commençant par 6).';

export function formatGuineaLocalDigits(digits) {
  const clean = String(digits || '').replace(/\D/g, '').slice(0, 9);
  if (clean.length <= 3) return clean;
  if (clean.length <= 5) return `${clean.slice(0, 3)} ${clean.slice(3)}`;
  if (clean.length <= 7) return `${clean.slice(0, 3)} ${clean.slice(3, 5)} ${clean.slice(5)}`;
  return `${clean.slice(0, 3)} ${clean.slice(3, 5)} ${clean.slice(5, 7)} ${clean.slice(7, 9)}`;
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

export function isLegacyForeignPhone(raw) {
  const str = String(raw || '').trim();
  return Boolean(str && str.startsWith('+') && !str.startsWith(GUINEA_DIAL_CODE));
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
        error: requiredMessage || GUINEA_PHONE_REQUIRED_ERROR,
      };
    }
    return { valid: true, normalized: '', digits: '', error: null };
  }

  if (!required && existingPhone && str === existingPhone && isLegacyForeignPhone(str)) {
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
