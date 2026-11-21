import { savedDistanceLabel } from '../../lib/routeGuidance';
import React, { useState, useEffect, useRef } from 'react';
import { normalizeWaypoints } from '../../lib/navigation';
import { RidesAPI } from '../../api';
import { Scanner } from '@yudiel/react-qr-scanner';
import MapCanvas from '../maps/MapCanvas';
import { CurrentRideBriefing } from './RidePlanUpdates';
import { admissionMessage, joinLabel, pendingAdmission, stopSummary } from '../../lib/rideBriefing';
import DecisionDialog from '../core/DecisionDialog';
import { QrCode, X } from 'lucide-react';

export default function JoinRideInput({ 
  initialJoinCode, viewerId, onAdmissionChanged,
  onJoinSuccess, 
  onError 
}) {
  const admissionVersion = useRef(0);
  const [admission, setAdmission] = useState(null);
  const [joinCodeInput, setJoinCodeInput] = useState(initialJoinCode || '');
  const [previewRide, setPreviewRide] = useState(null);
  const [loading, setLoading] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [isScanning, setIsScanning] = useState(false);

  const mapWaypoints = normalizeWaypoints(previewRide);

  useEffect(() => {
    if (initialJoinCode) {
      handlePreviewJoinCode(initialJoinCode);
    }
  }, [initialJoinCode]);

  const previewId = previewRide?.id;
  useEffect(() => {
    if (!previewId || !viewerId) return;
    const controller = new AbortController();
    const refresh = async () => {
      const version = admissionVersion.current;
      try { const result = await RidesAPI.membership(previewId, { signal: controller.signal }); if (!controller.signal.aborted && version === admissionVersion.current) setAdmission(result); }
      catch { /* The code preview remains available when membership lookup fails. */ }
    };
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [previewId, viewerId]);

  const handlePreviewJoinCode = async (codeToPreview) => {
    const code = codeToPreview || joinCodeInput;
    if (!code.trim()) return;
    setLoading(true);
    try {
      const data = await RidesAPI.getByJoinCode(code);
      setJoinError(''); setAdmission(null);
      setPreviewRide({ ...data, code });
    } catch (err) {
      if (onError) onError(err.message || 'Invalid or expired join code');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmJoin = async () => {
    if (!previewRide) return;
    setJoining(true);
    setJoinError('');
    try {
      if (pendingAdmission(admission?.status)) { setPreviewRide(null); return; }
      if (admission?.status !== 'ACCEPTED') {
        const fresh = await RidesAPI.getByJoinCode(previewRide.code);
        const planKey = r => JSON.stringify([r.id, r.status, r.title, r.start_location_name, r.end_location_name, r.departure_mode, r.scheduled_at, r.briefing, r.waypoints]);
        if (planKey(fresh) !== planKey(previewRide)) {
          setPreviewRide({ ...fresh, code: previewRide.code });
          setJoinError('The ride plan changed. Review the updated briefing and confirm again.');
          return;
        }
        const joined = await RidesAPI.joinByCode(previewRide.code);
        if (pendingAdmission(joined?.status)) { admissionVersion.current++; setAdmission(joined); onAdmissionChanged?.(); return; }
      }
      setPreviewRide(null);
      setJoinCodeInput('');
      if (onJoinSuccess) onJoinSuccess(previewRide);
    } catch (err) {
      setJoinError(err.message || 'Failed to join ride');
    } finally {
      setJoining(false);
    }
  };

  const handleScan = (detectedCodes) => {
    if (detectedCodes && detectedCodes.length > 0) {
      const raw = detectedCodes[0].rawValue;
      const parts = raw.split('/join/');
      const code = parts.length > 1 ? parts[1] : raw;
      const cleanCode = code.trim();
      setJoinCodeInput(cleanCode);
      setIsScanning(false);
      handlePreviewJoinCode(cleanCode);
    }
  };

  return (
    <>
      <div className="bg-gray-50 rounded-2xl p-6 flex flex-col gap-4">
        <div className="flex gap-4 items-center">
          <input 
            type="text" 
            placeholder="ENTER JOIN CODE"
            value={joinCodeInput}
            onChange={(e) => setJoinCodeInput(e.target.value.trim())}
            className="flex-1 bg-white border border-gray-300 text-gray-900 px-4 py-3 rounded-xl outline-none tracking-widest font-mono text-lg focus:ring-2 focus:ring-[var(--accent-teal)] transition-all"
            maxLength={15}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <button 
            onClick={() => setIsScanning(!isScanning)}
            className="bg-gray-200 text-gray-700 hover:bg-gray-300 border-none p-3 rounded-xl cursor-pointer transition-colors"
            title="Scan QR Code"
          >
            <QrCode size={24} />
          </button>
          <button 
            onClick={() => handlePreviewJoinCode()}
            disabled={!joinCodeInput || joinCodeInput.length < 5 || loading}
            className={`bg-black text-white border-none py-3 px-6 rounded-xl font-bold cursor-pointer transition-opacity ${(!joinCodeInput || joinCodeInput.length < 5 || loading) ? 'opacity-50 cursor-not-allowed' : 'hover:bg-gray-800'}`}
          >
            {loading ? 'Searching...' : 'Preview & Join'}
          </button>
        </div>

        {isScanning && (
          <div className="relative w-full max-w-sm mx-auto overflow-hidden rounded-xl border-2 border-[var(--accent-teal)] mt-2">
            <button 
              onClick={() => setIsScanning(false)}
              className="absolute top-2 right-2 z-10 bg-black/50 text-white rounded-full p-1 hover:bg-black/80 border-none cursor-pointer"
            >
              <X size={20} />
            </button>
            <Scanner onScan={handleScan} />
            <div className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-center text-xs py-2 font-bold uppercase tracking-wider">
              Position QR Code in frame
            </div>
          </div>
        )}
      </div>

      {previewRide && (
        <DecisionDialog open onOpenChange={open => { if (!open) setPreviewRide(null); }}
          title={previewRide.title} description={previewRide.description || 'Private ride invitation'}
          confirmLabel={joining ? 'Please wait…' : pendingAdmission(admission?.status) ? 'Done' : admission?.status === 'ACCEPTED' ? 'Open ride' : joinLabel(previewRide, 'Confirm & Join')} onConfirm={handleConfirmJoin}
          busy={joining} error={joinError} confirmDisabled={['CANCELLED','COMPLETED'].includes(previewRide.status) && admission?.status !== 'ACCEPTED'}>
            <div className="bg-gray-50 rounded-2xl p-5 mb-6 border border-gray-100 flex flex-col gap-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-gray-500 font-medium">From</span>
                <span className="font-bold text-gray-900 text-right">{previewRide.start_location_name || mapWaypoints[0]?.name || 'TBD'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500 font-medium">To</span>
                <span className="font-bold text-gray-900 text-right">{previewRide.end_location_name || mapWaypoints.at(-1)?.name || 'TBD'}</span>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-gray-200">
                <span className="text-gray-500 font-medium">Distance</span>
                <span className="font-black text-[var(--accent-teal)] text-base">{savedDistanceLabel(previewRide)}</span>
              </div>
            </div>
            
            <CurrentRideBriefing ride={previewRide} />
            {mapWaypoints.some(w => stopSummary(w.stop_plan)) && <ol aria-label="Planned stops">{mapWaypoints.filter(w => stopSummary(w.stop_plan)).map(w => <li key={w.id}>{w.name} · {stopSummary(w.stop_plan)}</li>)}</ol>}
            {pendingAdmission(admission?.status) && <div><p role="status">{admissionMessage(admission.status)}{admission.queue_position ? ' Your position is ' + admission.queue_position + '.' : ''}</p>
              <button type="button" disabled={joining} onClick={async () => {
                setJoining(true); setJoinError('');
                try { await RidesAPI.leave(previewRide.id); admissionVersion.current++; setAdmission(null); onAdmissionChanged?.(); }
                catch (error) { setJoinError(error.message || 'Unable to cancel your request.'); }
                finally { setJoining(false); }
              }}>Cancel join request</button></div>}
            {mapWaypoints.length > 0 && (
              <div className="w-full h-56 rounded-2xl overflow-hidden mb-6 border border-gray-200 shadow-sm relative z-0">
                <MapCanvas 
                  mapStyle="streets"
                  is3D={false}
                  waypoints={mapWaypoints}
                  setWaypoints={() => {}}
                  updateWaypointMarkers={() => {}}
                  handleCalculateRoute={() => {}}
                  onMapInit={() => {}}
                  readOnly={true}
                />
              </div>
            )}

        </DecisionDialog>
      )}
    </>
  );
}
