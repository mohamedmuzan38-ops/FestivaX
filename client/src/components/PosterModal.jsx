import React, { useEffect, useState } from 'react';
import { X, ZoomIn } from 'lucide-react';

/**
 * Affiche une modale plein écran centrée pour consulter l'affiche complète d'un événement.
 */
export default function PosterModal({ src, title, onClose }) {
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
  }, [src]);

  useEffect(() => {
    if (!src) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [src, onClose]);

  if (!src) return null;

  return (
    <div
      className="poster-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title ? `Affiche : ${title}` : 'Affiche de l’événement'}
      onClick={() => onClose?.()}
    >
      <div className="poster-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="poster-modal-header">
          <div className="poster-modal-title">{title || 'Affiche de l’événement'}</div>
          <button
            type="button"
            className="poster-modal-close"
            aria-label="Fermer l’affiche"
            onClick={() => onClose?.()}
          >
            <X size={18} />
          </button>
        </div>
        <div className="poster-modal-body">
          {!loaded && <span className="muted">Chargement de l’affiche...</span>}
          <img
            src={src}
            alt={title || 'Affiche de l’événement'}
            className="poster-modal-img"
            style={loaded ? undefined : { position: 'absolute', opacity: 0, pointerEvents: 'none' }}
            onLoad={() => setLoaded(true)}
            onError={() => setLoaded(true)}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Bouton déclencheur accessible enveloppant une affiche d'événement cliquable.
 */
export function ClickablePoster({ src, alt, className = '', imgStyle, showHint = true, onOpen }) {
  if (!src) return null;

  return (
    <button
      type="button"
      className={`poster-trigger ${className}`.trim()}
      aria-label={`Agrandir l’affiche${alt ? ` : ${alt}` : ''}`}
      title="Cliquer pour voir l’affiche en grand"
      onClick={() => onOpen?.({ src, title: alt })}
    >
      <img src={src} alt={alt || 'Affiche de l’événement'} className="poster-trigger-img" style={imgStyle} />
      {showHint && (
        <span className="poster-zoom-pill" aria-hidden="true">
          <ZoomIn size={13} />
          <span>Voir l’affiche</span>
        </span>
      )}
    </button>
  );
}
