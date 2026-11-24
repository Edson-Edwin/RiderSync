import { StopPlanFields } from '../rides/RideBriefing';
import { stopSummary } from '../../lib/rideBriefing';
import RideVisibilityField from '../rides/RideVisibilityField';
import useReducedMotion from '../../hooks/useReducedMotion';
import { motorcycleRoutingNote, routeEstimateLabel, routeProfileLabel, straightLineOnly } from '../../lib/routeGuidance';
import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { motionTransition } from '../../lib/motion';
import { Compass, Sparkles, Target, Trash2, Plus, Route, Play, ChevronDown, ChevronUp, ChevronDown as DownIcon, ChevronUp as UpIcon, Fuel, Wrench, Utensils, Hospital, CreditCard, ShoppingBag, GraduationCap, Hotel, Palmtree, Train, Plane, Building2, Mountain } from 'lucide-react';

const getCategoryIcon = (cat) => {
  switch (cat) {
    case 'fuel': return <Fuel size={16} color="#ef4444" />;
    case 'mechanic': return <Wrench size={16} color="#3b82f6" />;
    case 'food': return <Utensils size={16} color="#f59e0b" />;
    case 'hospital': return <Hospital size={16} color="#ec4899" />;
    case 'atm': return <CreditCard size={16} color="#10b981" />;
    case 'shop': return <ShoppingBag size={16} color="#8b5cf6" />;
    case 'college': return <GraduationCap size={16} color="#0284c7" />;
    case 'hostel': return <Hotel size={16} color="#d97706" />;
    case 'beach': return <Palmtree size={16} color="#059669" />;
    case 'mountain': return <Mountain size={16} color="#7c3aed" />;
    case 'station': return <Train size={16} color="#dc2626" />;
    case 'airport': return <Plane size={16} color="#2563eb" />;
    default: return <Building2 size={16} color="#0a5c53" />;
  }
};

const RoutePanel = React.memo(({
  handoff, editable = true, isLeader, canChangeVisibility, hasRide, editing, visibility, visibilityChanged, onChangeVisibility, onEdit, onCancelEdit, onSave, saving, notice,
  isPanelCollapsed,
  setIsPanelCollapsed,
  routeResult,
  waypoints, onStopPlan,
  onChangeWaypointName,
  activeWaypointId,
  searchWaypoint,
  previousPins,
  restorePreviousPin,
  searchEmpty,
  searchResults,
  handleSelectSearchResult,
  handleUseCurrentLocationAsStart,
  handleMoveWaypoint,
  handleRemoveStopover,
  handleAddStopover,
  handleCalculateRoute,
  calculating,
  error,
  searching,
  handleStartNavigation
}) => {
  const reduced = useReducedMotion();
  const contentId = React.useId();
  return (
    <div className={`mobile-bottom-sheet route-panel${isPanelCollapsed ? " is-collapsed" : ""}`} style={{ position: 'absolute', top: '4.8rem', left: '1.2rem', zIndex: 1100, width: '390px', maxWidth: 'calc(100vw - 2.4rem)', background: 'rgba(255, 255, 255, 0.98)', borderRadius: '24px', border: '1px solid rgba(255, 255, 255, 0.6)', boxShadow: '0 12px 32px rgba(15, 23, 42, 0.16)', padding: '1.2rem' }}>

      <button type="button" aria-label={isPanelCollapsed ? 'Expand route planner' : 'Collapse route planner'} aria-expanded={!isPanelCollapsed} aria-controls={contentId} className="sheet-drag-handle" onClick={() => setIsPanelCollapsed(!isPanelCollapsed)} />

      <div className="route-panel-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '0.8rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Compass size={20} color="var(--accent-teal)" />
          <span style={{ fontSize: '0.95rem', fontWeight: '800', color: 'var(--text-main)' }}>
            Route Planner
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          {routeResult && (
            <span style={{ fontSize: '0.75rem', fontWeight: '800', background: '#e6f2f0', color: 'var(--accent-teal)', padding: '0.2rem 0.6rem', borderRadius: '12px' }}>
              {routeEstimateLabel(routeResult)}
            </span>
          )}
          <button aria-label={isPanelCollapsed ? 'Expand route planner' : 'Collapse route planner'} aria-expanded={!isPanelCollapsed} aria-controls={contentId} onClick={() => setIsPanelCollapsed(!isPanelCollapsed)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-sub)', padding: 8 }}>
            {isPanelCollapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
      {!isPanelCollapsed && (
        <motion.div id={contentId} className="route-panel-content" initial={{ opacity: 0, height: reduced ? 'auto' : 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: reduced ? 'auto' : 0 }} transition={reduced ? { duration: 0 } : motionTransition}>
          <p>{routeResult && <strong>{routeProfileLabel(routeResult)}. </strong>}{motorcycleRoutingNote}</p>
          {straightLineOnly(routeResult) && <p>Road directions are unavailable. Open an agreed stop in Google Maps to request directions.</p>}
          {handoff}
          {notice && <p role="status">{notice}</p>}
          {hasRide && <div className="route-publish-controls">
            <p>Navigation starts at your GPS location, then follows the ride start, checkpoints and destination.</p>
            {isLeader && !editing && <button type="button" onClick={onEdit}>Edit shared ride route</button>}
            {isLeader && editing && <>
              {canChangeVisibility && <RideVisibilityField value={visibility} onChange={onChangeVisibility} disabled={saving} />}
              <button type="button" onClick={onSave} disabled={saving}>{saving ? 'Saving…' : visibilityChanged ? 'Save visibility and route' : 'Publish route to all riders'}</button>
              <button type="button" onClick={onCancelEdit} disabled={saving}>Cancel edits</button>
            </>}
            {!isLeader && <small>The owner and co-leaders manage these shared stops.</small>}
          </div>}
          {error && <p role="alert" style={{ color: '#b91c1c', fontSize: 13 }}>{error}</p>}
          {searching && <p role="status" style={{ fontSize: 13 }}>Searching locations…</p>}


          <div style={{ background: 'rgba(10, 92, 83, 0.08)', borderRadius: '10px', padding: '0.5rem 0.8rem', marginBottom: '0.8rem', fontSize: '0.75rem', color: 'var(--accent-teal)', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '0.4rem', border: '1px dashed var(--accent-teal)' }}>
            <Sparkles size={14} /> {editable ? 'Search and select a place, or choose a pin on the map' : 'Shared ride route'}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginBottom: '1rem', position: 'relative' }}>
            {waypoints.map((wp, idx) => {
              const isStart = idx === 0;
              const isEnd = idx === waypoints.length - 1;
              const isFocused = activeWaypointId === wp.id;
              const previousPin = editable && previousPins.get(wp.id);

              return (
                <div key={wp.id || idx} style={{ position: 'relative' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', background: 'rgba(255, 255, 255, 0.95)', padding: '0.5rem 0.8rem', borderRadius: '14px', border: isFocused ? '2px solid var(--accent-teal)' : '1px solid rgba(10, 92, 83, 0.15)' }}>

                    <div style={{ background: isStart ? '#0a5c53' : isEnd ? '#d97706' : '#0284c7', color: '#ffffff', width: '24px', height: '24px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: '800', flexShrink: 0 }}>
                      {isStart ? 'S' : isEnd ? 'E' : idx}
                    </div>

                    <input
                      readOnly={!editable}
                      aria-label={isStart ? 'Ride starting point' : isEnd ? 'Ride destination' : `Checkpoint ${idx}`}
                      type="text"
                      value={wp.name}
                      onFocus={() => { if (editable) searchWaypoint(wp.id, wp.name); }}
                      onChange={(e) => onChangeWaypointName(wp.id, e.target.value)}
                      placeholder={isStart ? 'Choose starting point...' : isEnd ? 'Choose destination...' : `Stopover ${idx}...`}
                      style={{ flex: 1, minWidth: 0, border: 'none', background: 'transparent', fontWeight: '700', fontSize: '0.85rem', color: '#0f172a', outline: 'none' }}
                    />

                    {isStart && editable && (
                      <button
                        onClick={handleUseCurrentLocationAsStart}
                        title="Use My GPS Location"
                        style={{ background: 'rgba(10, 92, 83, 0.12)', color: 'var(--accent-teal)', border: 'none', padding: '0.3rem 0.6rem', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                      >
                        <Target size={14} /> My GPS
                      </button>
                    )}

                    {!isStart && !isEnd && editable && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
                        <button type="button" disabled={idx === 1} aria-label={`Move checkpoint ${idx} earlier`} onClick={() => handleMoveWaypoint(idx, -1)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-sub)' }}>
                          <UpIcon size={14} />
                        </button>
                        <button type="button" disabled={idx === waypoints.length - 2} aria-label={`Move checkpoint ${idx} later`} onClick={() => handleMoveWaypoint(idx, 1)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-sub)' }}>
                          <DownIcon size={14} />
                        </button>
                        <button aria-label={`Remove checkpoint ${idx}`} onClick={() => handleRemoveStopover(idx)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#ef4444' }}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    )}
                  </div>

                    {previousPin && <button type="button" onClick={() => restorePreviousPin(wp.id)}>
                      Use previous pin · {previousPin.name}
                    </button>}
                    {isFocused && searchEmpty && <p role="status">No matching places. Try a different search or choose a pin on the map.</p>}
                    {!isStart && !isEnd && editable && onStopPlan && <StopPlanFields index={idx} value={wp.stop_plan} onChange={plan => onStopPlan(idx, plan)} />}
                    {!editable && stopSummary(wp.stop_plan) && <p>{stopSummary(wp.stop_plan)}</p>}
                    {isFocused && searchResults.length > 0 && (
                      <div className="map-search-results" aria-label="Location search results"
                        style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, zIndex: 1300, background: '#ffffff', borderRadius: '14px', border: '1px solid rgba(10, 92, 83, 0.2)', boxShadow: '0 12px 32px rgba(15, 23, 42, 0.2)', padding: '0.5rem', maxHeight: '200px', overflowY: 'auto' }}
                      >
                        {searchResults.map((item, sIdx) => (
                          <button type="button"
                            key={sIdx}
                            onMouseDown={event => event.preventDefault()}
                            onClick={() => handleSelectSearchResult(item, wp.id)}
                            style={{ width: '100%', textAlign: 'left', border: 'none', background: 'transparent', padding: '0.5rem 0.7rem', borderRadius: '8px', cursor: 'pointer', fontSize: '0.82rem', fontWeight: '700', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '0.6rem' }}
                            onMouseEnter={(e) => (e.currentTarget.style.background = '#e6f2f0')}
                            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                          >
                            <div style={{ flexShrink: 0 }}>{getCategoryIcon(item.category)}</div>
                            <div style={{ flex: 1 }}>
                              <div>{item.name}</div>
                              <span style={{ display: 'block', fontSize: '0.7rem', color: '#64748b', fontWeight: 'normal' }}>{item.city || item.country || 'Landmark'}</span>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              );
            })}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <div className="route-panel-calculation" style={{ display: 'flex', gap: '0.6rem' }}>
              <button
                disabled={!editable || waypoints.length >= 25}
                onClick={handleAddStopover}
                style={{ background: 'rgba(10, 92, 83, 0.1)', color: 'var(--accent-teal)', border: '1px solid var(--accent-teal)', padding: '0.55rem 0.8rem', borderRadius: '12px', fontSize: '0.82rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
              >
                <Plus size={15} /> Add Stopover
              </button>

              <button
                onClick={handleCalculateRoute}
                disabled={calculating}
                aria-busy={calculating}
                className="btn-epic-pill"
                style={{ flex: 1, justifyContent: 'center', padding: '0.55rem 1rem', fontSize: '0.85rem' }}
              >
                <Route size={16} /> {calculating ? 'Calculating...' : 'Recalculate Route'}
              </button>
            </div>

            <button
              onClick={handleStartNavigation}
              disabled={!routeResult || straightLineOnly(routeResult) || calculating || editing}
              style={{ background: '#10b981', color: '#ffffff', border: 'none', padding: '0.8rem', borderRadius: '14px', fontWeight: '800', fontSize: '1rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', boxShadow: '0 6px 20px rgba(16, 185, 129, 0.4)' }}
            >
              <Play size={18} /> START RIDE NAVIGATION
            </button>
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
});

export default RoutePanel;
