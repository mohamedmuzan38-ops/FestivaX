import React, { useMemo } from 'react';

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
  if (str.startsWith(GUINEA.dial)) {
    return str.slice(GUINEA.dial.length).trim();
  }
  return str;
}

export default function PhoneInput({
  value = '',
  onChange,
  required = false,
  id,
  variant = 'default',
  placeholder,
}) {
  const localNumber = useMemo(() => extractLocalNumber(value), [value]);

  function handleLocalChange(e) {
    const cleaned = e.target.value;
    if (!cleaned.trim()) {
      onChange?.('');
    } else {
      onChange?.(`${GUINEA.dial} ${cleaned.trimStart()}`);
    }
  }

  return (
    <div className={`phone-field ${variant === 'auth' ? 'phone-field--auth' : ''}`}>
      <div className="phone-country-wrap" title={`${GUINEA.name} (${GUINEA.dial})`}>
        <GuineaFlag />
        <span className="phone-dial">{GUINEA.dial}</span>
      </div>
      <input
        id={id}
        type="tel"
        className="phone-number-input"
        required={required}
        placeholder={placeholder || GUINEA.placeholder}
        value={localNumber}
        onChange={handleLocalChange}
      />
    </div>
  );
}
