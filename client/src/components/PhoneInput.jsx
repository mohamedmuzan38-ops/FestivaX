import React, { useEffect, useMemo, useRef } from 'react';
import {
  GUINEA_DIAL_CODE,
  GUINEA_PHONE_ERROR,
  GUINEA_PHONE_REQUIRED_ERROR,
  formatGuineaLocalDigits,
  isLegacyForeignPhone,
} from '../utils/phone.js';

const GUINEA = {
  code: 'GN',
  name: 'Guinée',
  dial: '+224',
  placeholder: '620 00 00 00',
};

export function GuineaFlag() {
  return (
    <svg
      width="20"
      height="14"
      viewBox="0 0 21 15"
      style={{ borderRadius: 2, flexShrink: 0, boxShadow: '0 0 0 1px rgba(15,23,42,0.12)' }}
      aria-hidden="true"
    >
      <rect x="0" y="0" width="7" height="15" fill="#CE1126" />
      <rect x="7" y="0" width="7" height="15" fill="#FCD116" />
      <rect x="14" y="0" width="7" height="15" fill="#009460" />
    </svg>
  );
}

function extractLocalNumber(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  if (str.startsWith(GUINEA_DIAL_CODE)) {
    const rest = str.slice(GUINEA_DIAL_CODE.length).trim();
    const digits = rest.replace(/\D/g, '').slice(0, 9);
    return digits ? formatGuineaLocalDigits(digits) : '';
  }
  if (isLegacyForeignPhone(str)) {
    return str;
  }
  const digits = str.replace(/\D/g, '').slice(0, 9);
  return digits ? formatGuineaLocalDigits(digits) : '';
}

export default function PhoneInput({
  value = '',
  onChange,
  required = false,
  id,
  name,
  autoComplete,
  variant = 'default',
  placeholder,
}) {
  const inputRef = useRef(null);
  const localNumber = useMemo(() => extractLocalNumber(value), [value]);
  const legacyForeign = useMemo(() => isLegacyForeignPhone(value), [value]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    if (legacyForeign && !required) {
      el.setCustomValidity('');
      return;
    }
    const digits = localNumber.replace(/\D/g, '');
    if (!digits) {
      el.setCustomValidity(required ? GUINEA_PHONE_REQUIRED_ERROR : '');
      return;
    }
    if (!/^6\d{8}$/.test(digits)) {
      el.setCustomValidity(GUINEA_PHONE_ERROR);
      return;
    }
    el.setCustomValidity('');
  }, [localNumber, legacyForeign, required]);

  function handleLocalChange(e) {
    let raw = e.target.value;
    const trimmed = raw.trim();
    if (trimmed.startsWith(GUINEA_DIAL_CODE)) {
      raw = trimmed.slice(GUINEA_DIAL_CODE.length);
    } else if (trimmed.startsWith('00224')) {
      raw = trimmed.slice(5);
    }

    let digits = raw.replace(/\D/g, '');
    if (digits.startsWith('224') && digits.length > 9) {
      digits = digits.slice(3);
    }
    digits = digits.slice(0, 9);

    if (!digits) {
      onChange?.('');
    } else {
      onChange?.(`${GUINEA_DIAL_CODE} ${formatGuineaLocalDigits(digits)}`);
    }
  }

  return (
    <div className={`phone-field ${variant === 'auth' ? 'phone-field--auth' : ''}`}>
      <div className="phone-country-wrap" title={`${GUINEA.name} (${GUINEA.dial})`}>
        <GuineaFlag />
        <span className="phone-dial">{GUINEA.dial}</span>
      </div>
      <input
        ref={inputRef}
        id={id}
        name={name}
        type="tel"
        inputMode="numeric"
        maxLength={12}
        autoComplete={autoComplete}
        className="phone-number-input"
        required={required}
        placeholder={placeholder || GUINEA.placeholder}
        value={localNumber}
        onChange={handleLocalChange}
      />
    </div>
  );
}
