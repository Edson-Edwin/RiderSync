import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { eventsApi } from '../../api';
import { v4 as uuidv4 } from 'uuid';

export default function CreateEvent() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  
  const [formData, setFormData] = useState({
    title: '',
    description: '',
    category_id: '', 
    event_type: 'GROUP_RIDE', // Fallback type
    visibility: 'PUBLIC',
    start_at: '',
    capacity: '',
    location: {
      latitude: 0,
      longitude: 0,
      location_name: ''
    }
  });

  const handleNext = () => setStep(s => Math.min(s + 1, 4));
  const handlePrev = () => setStep(s => Math.max(s - 1, 1));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    
    try {
      // 1. Generate Idempotency Key to prevent duplicate submissions on network retry
      const idempotencyKey = uuidv4();
      
      // 2. Format payload
      const payload = {
        ...formData,
        start_at: new Date(formData.start_at).toISOString(),
        capacity: formData.capacity ? parseInt(formData.capacity) : null,
      };

      // 3. Submit
      const event = await eventsApi.createEvent(payload, idempotencyKey);
      
      // 4. Redirect to new event
      navigate(`/events/${event.id}`);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create event. Please check your inputs.');
      setLoading(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto p-4 py-8">
      <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden">
        
        {/* Progress Bar */}
        <div className="bg-gray-50 px-6 py-4 border-b border-gray-100">
          <div className="flex justify-between items-center mb-2">
            <h2 className="text-sm font-bold text-gray-400 uppercase tracking-wider">Step {step} of 4</h2>
            <span className="text-sm font-medium text-blue-600">
              {step === 1 ? 'Basics' : step === 2 ? 'Schedule' : step === 3 ? 'Location' : 'Review'}
            </span>
          </div>
          <div className="w-full bg-gray-200 rounded-full h-1.5">
            <div className="bg-blue-600 h-1.5 rounded-full transition-all duration-300" style={{ width: `${(step/4)*100}%` }}></div>
          </div>
        </div>

        {/* Form Content */}
        <form onSubmit={step === 4 ? handleSubmit : (e) => { e.preventDefault(); handleNext(); }} className="p-6 md:p-8 space-y-6">
          
          {error && (
            <div className="bg-red-50 text-red-600 p-4 rounded-xl text-sm font-medium border border-red-100">
              {error}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5 animate-fadeIn">
              <h1 className="text-3xl font-bold text-gray-900 tracking-tight">What's your event about?</h1>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Event Title</label>
                <input 
                  type="text" 
                  required
                  placeholder="e.g., Sunday Breakfast Ride to Nandi Hills"
                  className="w-full bg-gray-50 border border-gray-200 text-gray-900 text-lg rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent block p-4 outline-none transition-all"
                  value={formData.title}
                  onChange={e => setFormData({...formData, title: e.target.value})}
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Description</label>
                <textarea 
                  rows="4"
                  placeholder="Tell people what to expect, what to bring, and any rules for the ride..."
                  className="w-full bg-gray-50 border border-gray-200 text-gray-900 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent block p-4 outline-none transition-all resize-none"
                  value={formData.description}
                  onChange={e => setFormData({...formData, description: e.target.value})}
                />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5 animate-fadeIn">
              <h1 className="text-3xl font-bold text-gray-900 tracking-tight">When is it happening?</h1>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Start Date & Time</label>
                <input 
                  type="datetime-local" 
                  required
                  className="w-full bg-gray-50 border border-gray-200 text-gray-900 text-lg rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent block p-4 outline-none"
                  value={formData.start_at}
                  onChange={e => setFormData({...formData, start_at: e.target.value})}
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Maximum Riders (Capacity)</label>
                <input 
                  type="number" 
                  min="1"
                  placeholder="Leave empty for unlimited"
                  className="w-full bg-gray-50 border border-gray-200 text-gray-900 text-lg rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent block p-4 outline-none"
                  value={formData.capacity}
                  onChange={e => setFormData({...formData, capacity: e.target.value})}
                />
                <p className="text-xs text-gray-500 mt-2">If you set a limit, extra riders will automatically be added to a Waitlist.</p>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5 animate-fadeIn">
              <h1 className="text-3xl font-bold text-gray-900 tracking-tight">Where are you meeting?</h1>
              <div className="p-8 bg-gray-50 border-2 border-dashed border-gray-200 rounded-2xl text-center">
                <svg className="mx-auto h-12 w-12 text-gray-400 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
                </svg>
                <p className="text-gray-500 font-medium mb-4">MapLibre integration required for pin dropping.</p>
                
                {/* Fallback manual entry for this prototype */}
                <div className="grid grid-cols-2 gap-4 text-left">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">Latitude</label>
                    <input type="number" step="any" value={formData.location.latitude} onChange={e => setFormData({...formData, location: {...formData.location, latitude: parseFloat(e.target.value)}})} className="w-full bg-white border border-gray-200 rounded-lg p-2" required />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">Longitude</label>
                    <input type="number" step="any" value={formData.location.longitude} onChange={e => setFormData({...formData, location: {...formData.location, longitude: parseFloat(e.target.value)}})} className="w-full bg-white border border-gray-200 rounded-lg p-2" required />
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-6 animate-fadeIn">
              <h1 className="text-3xl font-bold text-gray-900 tracking-tight">Ready to publish?</h1>
              <div className="bg-blue-50 rounded-2xl p-6 border border-blue-100">
                <h3 className="font-bold text-xl text-blue-900 mb-2">{formData.title || 'Untitled Event'}</h3>
                <div className="space-y-2 text-sm text-blue-800">
                  <p><strong>Date:</strong> {formData.start_at ? new Date(formData.start_at).toLocaleString() : 'Not set'}</p>
                  <p><strong>Capacity:</strong> {formData.capacity ? `${formData.capacity} riders maximum` : 'Unlimited'}</p>
                  <p><strong>Location:</strong> {formData.location.latitude}, {formData.location.longitude}</p>
                </div>
              </div>
            </div>
          )}

          {/* Navigation Buttons */}
          <div className="pt-6 border-t border-gray-100 flex justify-between">
            {step > 1 ? (
              <button type="button" onClick={handlePrev} className="px-6 py-3 text-gray-700 font-semibold hover:bg-gray-50 rounded-xl transition-colors">
                Back
              </button>
            ) : <div></div>}
            
            <button 
              type="submit" 
              disabled={loading}
              className={`px-8 py-3 font-bold rounded-xl transition-all shadow-sm flex items-center gap-2
                ${step === 4 
                  ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-200/50 hover:shadow-lg' 
                  : 'bg-gray-900 hover:bg-black text-white'}`}
            >
              {loading ? (
                <>
                  <svg className="animate-spin h-5 w-5 text-white" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                  Publishing...
                </>
              ) : step === 4 ? 'Publish Event' : 'Continue'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
