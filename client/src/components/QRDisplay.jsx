import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export default function QRDisplay({ value, size = 160, label }) {
  const [dataUrl, setDataUrl] = useState('');

  useEffect(() => {
    let mounted = true;
    if (!value) return;
    QRCode.toDataURL(value, { width: size, margin: 1, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (mounted) setDataUrl(url);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [value, size]);

  if (!dataUrl) return null;
  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
      <img
        src={dataUrl}
        alt={label || 'QR Code du billet'}
        width={size}
        height={size}
        style={{ borderRadius: 8, border: '1px solid var(--border)', background: '#fff', padding: 4, maxWidth: '100%', height: 'auto' }}
      />
      {label && <span className="muted" style={{ fontSize: '0.78rem', fontFamily: 'monospace' }}>{label}</span>}
    </div>
  );
}
