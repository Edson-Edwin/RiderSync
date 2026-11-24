import useReducedMotion from '../../hooks/useReducedMotion';
import { Dialog, DialogContent } from '../arc/dialog/dialog';
import { routeProfileLabel } from '../../lib/routeGuidance';
import React from 'react';
import { formatDuration, formatDistance } from '../../lib/navigation';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { panelTransition, fadeTransition } from '../../lib/motion';
import useDialogAccessibility from '../../hooks/useDialogAccessibility';
import {
  Users, Radio, Box, Layers, X, Sun, Moon, Mountain, Globe, Bike,
  CheckCircle, ArrowLeft, Navigation, Volume2, VolumeX, List, Square
} from 'lucide-react';

const TelemetryOverlay = React.memo(({
  handoff, navigation,
  isNavigating,
  rideDraft,
  onCancelRideDraft,
  handlePublishDraftRideFromMap,
  onOpenReviewModal,
  publishingRide,
  onBackToHome,
  voiceEnabled,
  setVoiceEnabled,
  routeResult,
  showInstructionsList,
  setShowInstructionsList,
  handleStopNavigation,
  isLiveGpsTracking,
  hasRide,
  otherRiderCount = 0,
  offlineRiderCount = 0,
  connectionStatus,
  connectionError,
  sharingStatus,
  sharingError,
  sharingExpiresAt,
  lastSharedAt,
  canShareGps,
  fitAllRiders,
  follow,
  toggleLiveGpsTracking,
  is3D,
  toggle3D,
  showLayerModal,
  setShowLayerModal,
  mapStyle,
  changeMapStyle
}) => {
  const layerRef = React.useRef(null);
  const [statusExpanded, setStatusExpanded] = React.useState(false);
  const statusId = React.useId();
  const reduced = useReducedMotion();
  useDialogAccessibility(showLayerModal, () => setShowLayerModal(false), layerRef);
  return (
    <>
      {hasRide && (
        <div role="status" className={`map-live-status${isNavigating ? ' is-navigating' : ''}${statusExpanded ? ' is-expanded' : ''}`} style={{ position: 'absolute', bottom: isNavigating ? '8rem' : '1.25rem', left: '1rem', zIndex: 1150, maxWidth: 'min(360px, calc(100vw - 90px))', padding: '0.75rem 1rem', borderRadius: '14px', background: 'rgba(255,255,255,0.96)', color: '#0f172a', boxShadow: '0 4px 16px rgba(0,0,0,0.15)', fontSize: '0.8rem' }}>
          <div className="map-live-status-heading">
          <button onClick={fitAllRiders} style={{ border: 'none', background: 'none', padding: 0, color: '#0a5c53', cursor: 'pointer', fontWeight: 800 }}>
            {otherRiderCount ? `${otherRiderCount} other rider${otherRiderCount === 1 ? '' : 's'} live · Show riders` : offlineRiderCount ? `${offlineRiderCount} rider${offlineRiderCount === 1 ? '' : 's'} offline · Show last locations` : 'No other live riders yet'}
          </button>
          <button type="button" className={`map-live-details-toggle${sharingError || connectionError ? " has-error" : ""}`} aria-label="Live sharing details" aria-expanded={statusExpanded} aria-controls={statusId} onClick={() => setStatusExpanded(value => !value)}>{sharingError || connectionError ? "Issue" : "Details"}</button>
          </div>
          {isLiveGpsTracking && <p>
            Audience: Confirmed riders.
            {sharingExpiresAt && <> Ends at <time dateTime={new Date(sharingExpiresAt).toISOString()}>{new Date(sharingExpiresAt).toLocaleTimeString()}</time>.</>}
            {lastSharedAt && <> Last sent at <time dateTime={new Date(lastSharedAt).toISOString()}>{new Date(lastSharedAt).toLocaleTimeString()}</time>.</>}
            {isNavigating && <button type="button" onClick={toggleLiveGpsTracking}>Stop sharing</button>}
          </p>}
          <div id={statusId} className="map-live-details">
          {follow?.options.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '.35rem .6rem', marginTop: '.35rem', pointerEvents: 'auto' }}>
              <label>
                Follow rider{' '}
                <select value={follow.targetId} onChange={event => follow.choose(event.target.value)}
                  style={{ maxWidth: 'min(230px, 54vw)', minHeight: '36px', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '2px 4px', color: '#0f172a', background: '#fff' }}>
                  <option value="">Choose a confirmed rider</option>
                  {follow.options.map(rider => <option key={rider.id} value={rider.id}>{rider.name}</option>)}
                </select>
              </label>
              {follow.targetId && <button type="button" onClick={follow.stop}>Stop following</button>}
              {follow.status && <p style={{ flexBasis: '100%', margin: 0 }}>{follow.status}</p>}
            </div>
          )}
          <div style={{ marginTop: 4 }}>
            {connectionError || ({
              live: 'Receiving live rider updates',
              refreshing: 'Refreshing rider positions every 10 seconds',
              waiting: 'Rider locations become available after the ride starts.',
              unavailable: 'Confirmed ride membership is required to see live locations.',
              ended: 'Live sharing is closed for this ride.',
            }[connectionStatus] || 'Connecting to rider updates…')}
          </div>
          <div style={{ marginTop: 4, color: sharingError ? '#b45309' : '#475569' }}>
            {sharingError || (sharingStatus === 'sharing' ? 'Your location is shared with this ride' : sharingStatus === 'authorizing' ? 'Checking sharing permission…' :
              isLiveGpsTracking ? 'Waiting to share your GPS location…' : 'Ride-group sharing is off')}
          </div>
          </div>
        </div>
      )}
      {/* RIDE DRAFT BANNER */}
      {rideDraft && !isNavigating && (
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            position: 'absolute', top: '1.2rem', left: '50%', x: '-50%', zIndex: 1200,
            width: '90%', maxWidth: '650px', background: 'rgba(15, 23, 42, 0.92)', backdropFilter: 'blur(8px)',
            color: '#ffffff', borderRadius: '20px', padding: '1rem 1.4rem', border: '2px solid var(--accent-teal)',
            boxShadow: '0 16px 40px rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem'
          }}
        >
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: '800', color: 'var(--accent-teal)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Group Ride Map Selector
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: '800', marginTop: '0.1rem' }}>
              Draft: "{rideDraft.title}"
            </div>
            <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
              Search places or click map to choose Start, Stops & Destination
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.6rem' }}>
            {onCancelRideDraft && (
              <button
                onClick={onCancelRideDraft}
                style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', border: 'none', padding: '0.6rem 1rem', borderRadius: '10px', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer' }}
              >
                Back to form
              </button>
            )}
            <button
              onClick={onOpenReviewModal || handlePublishDraftRideFromMap}
              disabled={publishingRide}
              style={{ background: 'var(--accent-teal)', color: '#0f172a', border: 'none', padding: '0.66rem 1.3rem', borderRadius: '10px', fontSize: '0.95rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem', boxShadow: '0 4px 16px rgba(81, 163, 150, 0.4)' }}
            >
              <CheckCircle size={18} /> Review Ride
            </button>
          </div>
        </motion.div>
      )}

      {/* Back Button */}
      {!isNavigating && !rideDraft && (
        <div style={{ position: 'absolute', top: '1.2rem', left: '1.2rem', zIndex: 1100, display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
          <button
            onClick={onBackToHome}
            title="Back to Home"
            style={{
              width: '44px', height: '44px', borderRadius: '50%', background: 'rgba(255, 255, 255, 0.92)',
              backdropFilter: 'blur(8px)', border: '1px solid rgba(255, 255, 255, 0.5)',
              boxShadow: '0 8px 24px rgba(10, 92, 83, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'var(--accent-teal)', cursor: 'pointer'
            }}
          >
            <ArrowLeft size={22} />
          </button>
        </div>
      )}

      {/* NAVIGATION HEADER */}
      {isNavigating && (
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          style={{ position: 'absolute', top: '1.2rem', left: '50%', x: '-50%', zIndex: 1200, width: '90%', maxWidth: '520px', background: '#0a5c53', color: '#ffffff', borderRadius: '20px', padding: '1rem 1.4rem', boxShadow: '0 12px 32px rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', gap: '1rem' }}
        >
          <div style={{ background: '#ffffff', color: '#0a5c53', width: '46px', height: '46px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '800', flexShrink: 0 }}>
            <Navigation size={26} />
          </div>
          <div style={{ flex: 1 }}>
            <small>{routeProfileLabel(routeResult)} · Motorcycle access unverified</small>
            <div style={{ fontSize: '0.8rem', textTransform: 'uppercase', opacity: 0.8, fontWeight: '700' }}>Next Maneuver</div>
            <div style={{ fontSize: '1.1rem', fontWeight: '800', marginTop: '0.1rem' }}>
              {navigation?.error || (navigation?.arrived ? 'You have arrived' : navigation?.busy ? 'Updating your route…' : navigation?.progress?.instruction?.text || 'Follow the route to your next stop')}
            </div>
          </div>
          <button
            onClick={() => setVoiceEnabled(!voiceEnabled)}
            style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff', width: '38px', height: '38px', borderRadius: '50%', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            {voiceEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>
        </motion.div>
      )}

      {isNavigating && showInstructionsList && <Dialog open onOpenChange={setShowInstructionsList}>
        <DialogContent title="Route instructions" description={routeProfileLabel(routeResult) + '. Motorcycle access is unverified.'}>
          {navigation?.error || navigation?.busy
            ? <p>{navigation.error || 'Updating the route…'}</p>
            : routeResult?.instructions?.some(step => step.text)
              ? <ol>{routeResult.instructions.filter(step => step.text).map((step, index) => <li key={index}>{step.text}</li>)}</ol>
              : <p>The routing provider supplied no turn instructions.</p>}
        </DialogContent>
      </Dialog>}
      {/* NAVIGATION FOOTER */}
      {isNavigating && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          style={{ position: 'absolute', bottom: '1.5rem', left: '50%', x: '-50%', zIndex: 1200, width: '90%', maxWidth: '440px', background: 'rgba(15, 23, 42, 0.92)', backdropFilter: 'blur(8px)', color: '#ffffff', borderRadius: '24px', padding: '1.2rem 1.5rem', border: '1px solid rgba(255,255,255,0.15)', boxShadow: '0 16px 40px rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <div>
            <div style={{ fontSize: '1.6rem', fontWeight: '800', color: 'var(--accent-teal)' }}>
              {Number.isFinite(navigation?.progress?.remainingSeconds) ? 'Est. ' : ''}{formatDuration(navigation?.progress?.remainingSeconds)}
            </div>
            <div style={{ fontSize: '0.85rem', color: '#94a3b8', marginTop: '0.1rem' }}>
              {Number.isFinite(navigation?.progress?.remaining ?? routeResult?.distance_meters)
                ? formatDistance(navigation?.progress?.remaining ?? routeResult.distance_meters) + ' remaining' : 'Distance unavailable'}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {handoff}
            <button aria-label="Show route instructions"
              onClick={() => setShowInstructionsList(!showInstructionsList)}
              style={{ background: 'rgba(255,255,255,0.15)', color: '#fff', border: 'none', padding: '0.8rem', borderRadius: '14px', cursor: 'pointer' }}
            >
              <List size={18} />
            </button>
            <button
              onClick={handleStopNavigation}
              style={{ background: '#ef4444', color: '#ffffff', border: 'none', padding: '0.8rem 1.4rem', borderRadius: '14px', fontWeight: '800', fontSize: '0.95rem', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
            >
              <Square size={16} /> Exit Ride
            </button>
          </div>
        </motion.div>
      )}

      {/* Floating Action Dock */}
      {!isNavigating && (
        <div className="fab-dock">
          {(!hasRide || canShareGps || isLiveGpsTracking) && <button
            className={`fab-circle-btn ${isLiveGpsTracking && (!hasRide || sharingStatus === 'sharing') ? 'primary' : ''}`}
            onClick={toggleLiveGpsTracking}
            aria-label={isLiveGpsTracking ? 'Stop GPS' : hasRide ? 'Share GPS with ride members' : 'Use local GPS'}
            title={isLiveGpsTracking ? 'Stop GPS' : hasRide ? 'Share GPS with ride members' : 'Use local GPS'}
          >
            <Radio size={20} className={isLiveGpsTracking ? 'animate-pulse' : ''} />
          </button>}

          <button
            className="fab-circle-btn"
            onClick={fitAllRiders}
            aria-label="Fit all riders"
            title="View All Riders"
          >
            <Users size={20} />
          </button>


          <button
            className={`fab-circle-btn ${is3D ? 'primary' : ''}`}
            onClick={toggle3D}
            title="3D Camera View"
          >
            <Box size={20} />
          </button>

          <button
            className="fab-circle-btn"
            onClick={() => setShowLayerModal(!showLayerModal)}
            title="Map Layers"
          >
            <Layers size={20} />
          </button>
        </div>
      )}

      {/* Map Layer Switcher Modal */}
      {createPortal(<AnimatePresence>
        {showLayerModal && (
          <motion.div className="modal-overlay" style={{ zIndex: 2200 }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fadeTransition} onClick={() => setShowLayerModal(false)}>
            <motion.div
              ref={layerRef}
              role="dialog"
              aria-modal="true"
              aria-label="Map Layer Style"
              tabIndex={-1}
              initial={{ opacity: 0, y: reduced ? 0 : 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reduced ? 0 : 16 }}
              transition={reduced ? fadeTransition : panelTransition}
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: '440px',
                background: '#ffffff',
                borderRadius: '24px 24px 0 0',
                padding: '1.5rem',
                boxShadow: '0 -10px 30px rgba(0,0,0,0.3)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.2rem' }}>
                <h3 style={{ fontSize: '1.1rem', fontWeight: '800', color: 'var(--accent-teal)' }}>Map Layer Style</h3>
                <button aria-label="Close map layers" onClick={() => setShowLayerModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}>
                  <X size={20} />
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.8rem' }}>
                {[
                  { id: 'streets', name: 'Streets', icon: Sun },
                  { id: 'hybrid', name: 'Hybrid', icon: Layers },
                  { id: 'satellite', name: 'Satellite', icon: Globe },
                  { id: 'cyclosm', name: 'Biker Trails', icon: Bike },
                  { id: 'dark', name: 'Night Dark', icon: Moon },
                  { id: 'terrain', name: 'Terrain', icon: Mountain },
                ].map((item) => {
                  const IconComponent = item.icon;
                  const isSelected = mapStyle === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        changeMapStyle(item.id);
                        setShowLayerModal(false);
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.6rem',
                        padding: '0.8rem 1rem',
                        borderRadius: '16px',
                        border: isSelected ? '2px solid var(--accent-teal)' : '1px solid rgba(10,92,83,0.15)',
                        background: isSelected ? '#e6f2f0' : '#f7f8f3',
                        color: isSelected ? 'var(--accent-teal)' : 'var(--text-main)',
                        fontWeight: '700',
                        cursor: 'pointer',
                        fontSize: '0.88rem'
                      }}
                    >
                      <IconComponent size={18} />
                      <span>{item.name}</span>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>, document.body)}
    </>
  );
});

export default TelemetryOverlay;
