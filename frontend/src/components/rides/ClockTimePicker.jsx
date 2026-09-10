import React, { useState } from 'react';
import { Clock, Check, X } from 'lucide-react';

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];

export default function ClockTimePicker({ value, onChange, onClose }) {
  // Parse initial 24h time "08:30" or "14:15"
  const parseInitial = (val) => {
    if (!val) return { hour: 8, minute: '30', period: 'AM' };
    const [hStr, mStr] = val.split(':');
    let h = parseInt(hStr, 10);
    if (isNaN(h)) h = 8;
    const period = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) h = 12;
    let m = mStr || '30';
    return { hour: h, minute: m, period };
  };

  const initial = parseInitial(value);
  const [selectedHour, setSelectedHour] = useState(initial.hour);
  const [selectedMinute, setSelectedMinute] = useState(initial.minute);
  const [period, setPeriod] = useState(initial.period);
  const [pickerMode, setPickerMode] = useState('hours'); // 'hours' or 'minutes'

  const handleHourClick = (h) => {
    setSelectedHour(h);
    setPickerMode('minutes'); // Auto switch to minutes
  };

  const handleMinuteClick = (m) => {
    setSelectedMinute(m);
  };

  const handleConfirm = () => {
    let h24 = selectedHour;
    if (period === 'PM' && h24 < 12) h24 += 12;
    if (period === 'AM' && h24 === 12) h24 = 0;
    const formatted = `${String(h24).padStart(2, '0')}:${String(selectedMinute).padStart(2, '0')}`;
    onChange(formatted);
    if (onClose) onClose();
  };

  // Angles for clock hands
  const hourAngle = (selectedHour % 12) * 30; // 360 / 12 = 30 deg
  const minuteAngle = (parseInt(selectedMinute, 10) / 60) * 360;

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(0, 0, 0, 0.4)',
      backdropFilter: 'blur(3px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 2000,
      padding: '16px'
    }}>
      <div style={{
        background: '#ffffff',
        borderRadius: '20px',
        width: '100%',
        maxWidth: '340px',
        boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
        overflow: 'hidden',
        border: '1px solid #e5e7eb'
      }}>
        
        {/* Header Display */}
        <div style={{
          background: '#111827',
          color: '#ffffff',
          padding: '20px 24px',
          textAlign: 'center',
          position: 'relative'
        }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              position: 'absolute',
              right: '14px',
              top: '14px',
              background: 'none',
              border: 'none',
              color: '#9ca3af',
              cursor: 'pointer'
            }}
          >
            <X size={18} />
          </button>

          <span style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#9ca3af', display: 'block', marginBottom: '8px' }}>
            SELECT DEPARTURE TIME
          </span>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
            {/* Hour Display */}
            <button
              type="button"
              onClick={() => setPickerMode('hours')}
              style={{
                fontSize: '36px',
                fontWeight: 800,
                background: pickerMode === 'hours' ? '#374151' : 'transparent',
                border: 'none',
                color: '#ffffff',
                padding: '2px 10px',
                borderRadius: '8px',
                cursor: 'pointer',
                fontFamily: 'monospace'
              }}
            >
              {String(selectedHour).padStart(2, '0')}
            </button>
            <span style={{ fontSize: '30px', fontWeight: 800, color: '#9ca3af' }}>:</span>

            {/* Minute Display */}
            <button
              type="button"
              onClick={() => setPickerMode('minutes')}
              style={{
                fontSize: '36px',
                fontWeight: 800,
                background: pickerMode === 'minutes' ? '#374151' : 'transparent',
                border: 'none',
                color: '#ffffff',
                padding: '2px 10px',
                borderRadius: '8px',
                cursor: 'pointer',
                fontFamily: 'monospace'
              }}
            >
              {selectedMinute}
            </button>

            {/* AM / PM Toggle */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginLeft: '12px' }}>
              <button
                type="button"
                onClick={() => setPeriod('AM')}
                style={{
                  padding: '3px 8px',
                  borderRadius: '6px',
                  fontSize: '11px',
                  fontWeight: 800,
                  border: 'none',
                  background: period === 'AM' ? '#10b981' : '#374151',
                  color: '#ffffff',
                  cursor: 'pointer'
                }}
              >
                AM
              </button>
              <button
                type="button"
                onClick={() => setPeriod('PM')}
                style={{
                  padding: '3px 8px',
                  borderRadius: '6px',
                  fontSize: '11px',
                  fontWeight: 800,
                  border: 'none',
                  background: period === 'PM' ? '#10b981' : '#374151',
                  color: '#ffffff',
                  cursor: 'pointer'
                }}
              >
                PM
              </button>
            </div>
          </div>
        </div>

        {/* Mode Selector Tabs */}
        <div style={{ display: 'flex', borderBottom: '1px solid #f0f1f3', background: '#f9fafb' }}>
          <button
            type="button"
            onClick={() => setPickerMode('hours')}
            style={{
              flex: 1,
              padding: '10px',
              fontSize: '12px',
              fontWeight: 700,
              border: 'none',
              borderBottom: pickerMode === 'hours' ? '2px solid #111827' : 'none',
              background: 'transparent',
              color: pickerMode === 'hours' ? '#111827' : '#6b7280',
              cursor: 'pointer'
            }}
          >
            Pick Hour
          </button>
          <button
            type="button"
            onClick={() => setPickerMode('minutes')}
            style={{
              flex: 1,
              padding: '10px',
              fontSize: '12px',
              fontWeight: 700,
              border: 'none',
              borderBottom: pickerMode === 'minutes' ? '2px solid #111827' : 'none',
              background: 'transparent',
              color: pickerMode === 'minutes' ? '#111827' : '#6b7280',
              cursor: 'pointer'
            }}
          >
            Pick Minute
          </button>
        </div>

        {/* Circular Clock Dial */}
        <div style={{ padding: '24px', display: 'flex', justifyContent: 'center' }}>
          <div style={{
            position: 'relative',
            width: '220px',
            height: '220px',
            borderRadius: '50%',
            background: '#f9fafb',
            border: '2px solid #e5e7eb'
          }}>
            
            {/* Center Dot */}
            <div style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: '#111827',
              transform: 'translate(-50%, -50%)',
              zIndex: 10
            }} />

            {/* Clock Hand */}
            <div style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              width: '2px',
              height: pickerMode === 'hours' ? '65px' : '80px',
              background: '#111827',
              transformOrigin: 'top center',
              transform: `translate(-50%, 0) rotate(${pickerMode === 'hours' ? hourAngle + 180 : minuteAngle + 180}deg)`,
              transition: 'transform 200ms ease',
              zIndex: 5
            }}>
              <div style={{
                position: 'absolute',
                bottom: '-4px',
                left: '-11px',
                width: '24px',
                height: '24px',
                borderRadius: '50%',
                background: '#111827',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '10px',
                fontWeight: 800
              }} />
            </div>

            {/* Render Numbers around circle */}
            {pickerMode === 'hours'
              ? HOURS.map((h, i) => {
                  const angleDeg = i * 30 - 90;
                  const angleRad = (angleDeg * Math.PI) / 180;
                  const radius = 80; // pixels
                  const x = 110 + radius * Math.cos(angleRad);
                  const y = 110 + radius * Math.sin(angleRad);
                  const isSelected = selectedHour === h;

                  return (
                    <button
                      key={h}
                      type="button"
                      onClick={() => handleHourClick(h)}
                      style={{
                        position: 'absolute',
                        left: `${x}px`,
                        top: `${y}px`,
                        width: '32px',
                        height: '32px',
                        borderRadius: '50%',
                        transform: 'translate(-50%, -50%)',
                        border: 'none',
                        background: isSelected ? '#111827' : 'transparent',
                        color: isSelected ? '#ffffff' : '#374151',
                        fontSize: '13px',
                        fontWeight: isSelected ? 800 : 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 15,
                        transition: 'all 150ms ease'
                      }}
                    >
                      {h}
                    </button>
                  );
                })
              : MINUTES.map((m, i) => {
                  const angleDeg = i * 30 - 90;
                  const angleRad = (angleDeg * Math.PI) / 180;
                  const radius = 80;
                  const x = 110 + radius * Math.cos(angleRad);
                  const y = 110 + radius * Math.sin(angleRad);
                  const isSelected = selectedMinute === m;

                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => handleMinuteClick(m)}
                      style={{
                        position: 'absolute',
                        left: `${x}px`,
                        top: `${y}px`,
                        width: '32px',
                        height: '32px',
                        borderRadius: '50%',
                        transform: 'translate(-50%, -50%)',
                        border: 'none',
                        background: isSelected ? '#10b981' : 'transparent',
                        color: isSelected ? '#ffffff' : '#374151',
                        fontSize: '12px',
                        fontWeight: isSelected ? 800 : 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 15,
                        transition: 'all 150ms ease'
                      }}
                    >
                      {m}
                    </button>
                  );
                })}
          </div>
        </div>

        {/* Footer Confirm */}
        <div style={{ padding: '16px 20px', borderTop: '1px solid #f0f1f3', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '8px 16px',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: 700,
              border: 'none',
              background: '#f3f4f6',
              color: '#4b5563',
              cursor: 'pointer'
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            style={{
              padding: '8px 20px',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: 700,
              border: 'none',
              background: '#111827',
              color: '#ffffff',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Check size={14} /> Set Time
          </button>
        </div>
      </div>
    </div>
  );
}
