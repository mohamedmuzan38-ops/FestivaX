import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, Wifi, WifiOff, RefreshCw, Search, CheckCircle, AlertTriangle, XCircle, Store } from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';
import { apiRequest, formatDate } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';

function playTone(type) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (type === 'valid') {
      osc.frequency.value = 880;
      gain.gain.value = 0.15;
      osc.start();
      osc.stop(ctx.currentTime + 0.16);
    } else {
      osc.frequency.value = 240;
      gain.gain.value = 0.2;
      osc.start();
      osc.stop(ctx.currentTime + 0.3);
    }
  } catch {
    // ignore audio restrictions
  }
}

export default function ScannerPage() {
  const [events, setEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [entryPoint, setEntryPoint] = useState('Entrée Principale');
  const [manualToken, setManualToken] = useState('');
  const [scanFeedback, setScanFeedback] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [cameraActive, setCameraActive] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const [syncMessage, setSyncMessage] = useState('');

  const qrRef = useRef(null);
  const lastScanRef = useRef({ token: '', at: 0 });

  useEffect(() => {
    apiRequest('/api/events/mine')
      .then((d) => {
        const list = d.events || [];
        setEvents(list);
        if (list.length > 0) setSelectedEventId(list[0].id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedEventId) return;
    const queue = JSON.parse(localStorage.getItem(`evt_offline_scans_${selectedEventId}`) || '[]');
    setOfflineQueueCount(queue.length);
  }, [selectedEventId]);

  useEffect(() => {
    return () => {
      if (qrRef.current) {
        qrRef.current.stop().catch(() => {});
      }
    };
  }, []);

  async function processQrToken(token) {
    if (!selectedEventId || !token) return;
    const now = Date.now();
    if (lastScanRef.current.token === token && now - lastScanRef.current.at < 2500) {
      return;
    }
    lastScanRef.current = { token, at: now };

    if (offlineMode) {
      const bundle = JSON.parse(localStorage.getItem(`evt_offline_bundle_${selectedEventId}`) || 'null');
      if (!bundle) {
        setScanFeedback({ result: 'invalid', message: 'Aucun pack hors ligne téléchargé pour cet événement.' });
        playTone('error');
        return;
      }
      const ticket = bundle.tickets.find((t) => t.qr_token === token.trim());
      if (!ticket) {
        setScanFeedback({ result: 'invalid', message: 'Hors ligne : QR code inconnu pour cet événement.' });
        playTone('error');
        return;
      }
      if (ticket.status !== 'valid') {
        setScanFeedback({
          result: ticket.status === 'used' ? 'already_used' : 'cancelled',
          message: `Hors ligne : billet ${ticket.status === 'used' ? 'déjà utilisé' : 'annulé'}.`,
          ticket,
        });
        playTone('error');
        return;
      }
      ticket.status = 'used';
      ticket.scanned_at = new Date().toISOString();
      localStorage.setItem(`evt_offline_bundle_${selectedEventId}`, JSON.stringify(bundle));

      const queue = JSON.parse(localStorage.getItem(`evt_offline_scans_${selectedEventId}`) || '[]');
      queue.push({
        clientScanId: `off_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        qrToken: token.trim(),
        entryPoint,
        scannedAt: ticket.scanned_at,
      });
      localStorage.setItem(`evt_offline_scans_${selectedEventId}`, JSON.stringify(queue));
      setOfflineQueueCount(queue.length);
      setScanFeedback({ result: 'valid', message: 'Hors ligne : Billet valide ! Enregistré localement.', ticket });
      playTone('valid');
      return;
    }

    try {
      const res = await apiRequest('/api/scan', {
        method: 'POST',
        body: { eventId: selectedEventId, qrToken: token.trim(), entryPoint },
      });
      setScanFeedback(res);
      playTone(res.result === 'valid' ? 'valid' : 'error');
    } catch (err) {
      setScanFeedback({ result: 'invalid', message: err.message });
      playTone('error');
    }
  }

  async function toggleCamera() {
    if (cameraActive) {
      if (qrRef.current) {
        await qrRef.current.stop().catch(() => {});
        qrRef.current = null;
      }
      setCameraActive(false);
      return;
    }
    try {
      const scanner = new Html5Qrcode('qr-reader-region');
      qrRef.current = scanner;
      setCameraActive(true);
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 230, height: 230 } },
        (decodedText) => {
          processQrToken(decodedText);
        },
        () => {}
      );
    } catch (err) {
      setCameraActive(false);
      setScanFeedback({
        result: 'invalid',
        message: `Caméra indisponible (${err?.message || 'permission refusée'}). Utilisez la saisie manuelle ou la recherche.`,
      });
    }
  }

  async function handleDownloadOfflineBundle() {
    if (!selectedEventId) return;
    const bundle = await apiRequest(`/api/scan/events/${selectedEventId}/offline-bundle`);
    localStorage.setItem(`evt_offline_bundle_${selectedEventId}`, JSON.stringify(bundle));
    setSyncMessage(`Pack hors ligne prêt (${bundle.tickets.length} billet(s) en cache local).`);
  }

  async function handleSyncOffline() {
    if (!selectedEventId) return;
    const queue = JSON.parse(localStorage.getItem(`evt_offline_scans_${selectedEventId}`) || '[]');
    if (queue.length === 0) {
      setSyncMessage('Aucun scan hors ligne en attente.');
      return;
    }
    const res = await apiRequest(`/api/scan/events/${selectedEventId}/offline-sync`, {
      method: 'POST',
      body: { scans: queue },
    });
    localStorage.setItem(`evt_offline_scans_${selectedEventId}`, '[]');
    setOfflineQueueCount(0);
    setSyncMessage(`Synchronisé : ${res.syncedCount} validé(s), ${res.conflictCount} conflit(s).`);
  }

  async function handleSearch(e) {
    e.preventDefault();
    if (!selectedEventId) return;
    const data = await apiRequest(
      `/api/scan/events/${selectedEventId}/search?q=${encodeURIComponent(searchQuery)}`
    );
    setSearchResults(data.tickets || []);
  }

  async function handleManualCheckin(ticketId) {
    const res = await apiRequest(`/api/scan/events/${selectedEventId}/manual-checkin`, {
      method: 'POST',
      body: { ticketId, entryPoint },
    });
    setScanFeedback(res);
    playTone(res.result === 'valid' ? 'valid' : 'error');
    if (searchQuery !== undefined) {
      const data = await apiRequest(
        `/api/scan/events/${selectedEventId}/search?q=${encodeURIComponent(searchQuery)}`
      );
      setSearchResults(data.tickets || []);
    }
  }

  return (
    <div className="grid" style={{ maxWidth: 680, margin: '0 auto', gap: '1rem' }}>
      <div className="card">
        <div className="between responsive-stack-xs" style={{ marginBottom: '0.75rem' }}>
          <h1 style={{ margin: 0, fontSize: '1.35rem' }}>Contrôle d’accès &amp; Scan QR</h1>
          <div className="row responsive-stack-xs">
            <Link to="/cashier" className="btn btn-sm btn-primary">
              <Store size={15} /> Caisse sur place
            </Link>
            <button
              type="button"
              className={`btn btn-sm ${offlineMode ? 'btn-coral' : 'btn-secondary'}`}
              onClick={() => setOfflineMode(!offlineMode)}
            >
              {offlineMode ? <WifiOff size={15} /> : <Wifi size={15} />}
              {offlineMode ? 'Mode Hors-ligne' : 'Mode En ligne'}
            </button>
          </div>
        </div>

        <div className="grid grid-2">
          <div className="field">
            <label className="label">Événement contrôlé</label>
            <select
              className="select"
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>{ev.title}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label">Point d’entrée</label>
            <input className="input" value={entryPoint} onChange={(e) => setEntryPoint(e.target.value)} />
          </div>
        </div>

        <div className="row responsive-stack-xs">
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadOfflineBundle}>
            Télécharger pack hors-ligne
          </button>
          <button type="button" className="btn btn-blue btn-sm" onClick={handleSyncOffline}>
            <RefreshCw size={14} /> Synchroniser ({offlineQueueCount})
          </button>
        </div>
        {syncMessage && <div className="alert alert-info" style={{ marginTop: '0.75rem', marginBottom: 0 }}>{syncMessage}</div>}
      </div>

      {scanFeedback && (
        <div className={`scan-feedback ${scanFeedback.result}`} role="alert">
          <div className="row" style={{ justifyContent: 'center', marginBottom: '0.4rem' }}>
            {scanFeedback.result === 'valid' ? (
              <CheckCircle size={32} />
            ) : scanFeedback.result === 'already_used' ? (
              <AlertTriangle size={32} />
            ) : (
              <XCircle size={32} />
            )}
          </div>
          <div style={{ fontSize: '1.2rem', fontWeight: 800 }}>
            {scanFeedback.result === 'valid'
              ? 'ENTRÉE AUTORISÉE'
              : scanFeedback.result === 'already_used'
                ? 'DÉJÀ UTILISÉ'
                : 'ENTRÉE REFUSÉE'}
          </div>
          <p style={{ margin: '0.3rem 0' }}>{scanFeedback.message}</p>
          {scanFeedback.ticket && (
            <div style={{ marginTop: '0.5rem', background: 'rgba(0,0,0,0.18)', padding: '0.6rem', borderRadius: 8 }}>
              <strong>{scanFeedback.ticket.attendee_name}</strong> — {scanFeedback.ticket.ticket_type_name}
              <div style={{ fontSize: '0.85rem' }}>{scanFeedback.ticket.ticket_number}</div>
            </div>
          )}
        </div>
      )}

      <div className="card">
        <button type="button" className="btn btn-primary btn-lg" onClick={toggleCamera}>
          <Camera size={20} />
          {cameraActive ? 'Arrêter la caméra' : 'Scanner avec l’appareil photo'}
        </button>
        <div id="qr-reader-region" className="qr-reader-region" style={{ marginTop: cameraActive ? '0.85rem' : 0 }} />

        <form
          style={{ marginTop: '1rem' }}
          onSubmit={(e) => {
            e.preventDefault();
            processQrToken(manualToken);
            setManualToken('');
          }}
        >
          <label className="label">Ou saisir / coller un jeton QR</label>
          <div className="row responsive-stack-xs">
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="EVT1...."
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
            />
            <button type="submit" className="btn btn-success">Valider</button>
          </div>
        </form>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Recherche manuelle (QR illisible)</h2>
        <form className="row responsive-stack-xs" onSubmit={handleSearch}>
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="Nom, e-mail ou numéro EVT-..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary">
            <Search size={16} /> Chercher
          </button>
        </form>

        {searchResults.length > 0 && (
          <div className="grid" style={{ marginTop: '0.85rem' }}>
            {searchResults.map((t) => (
              <div
                key={t.id}
                className="between responsive-stack-xs"
                style={{ padding: '0.65rem', border: '1px solid var(--border)', borderRadius: 8 }}
              >
                <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                  <strong>{t.attendee_name}</strong> <StatusBadge status={t.status} />
                  <div className="muted" style={{ fontSize: '0.82rem' }}>
                    {t.ticket_number} · {t.ticket_type_name} · {t.attendee_email}
                  </div>
                  {t.scanned_at && (
                    <div className="muted" style={{ fontSize: '0.78rem' }}>
                      Scanné le {formatDate(t.scanned_at)}
                    </div>
                  )}
                </div>
                {t.status === 'valid' && (
                  <button
                    type="button"
                    className="btn btn-success btn-sm"
                    onClick={() => handleManualCheckin(t.id)}
                  >
                    Check-in
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
