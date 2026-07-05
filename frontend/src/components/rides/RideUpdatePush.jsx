import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cancelPendingPush, disableDevicePush, enableDevicePush, pushBinding, pushConfiguration, pushSupported } from '../../lib/rideUpdatePush';

export function RideUpdatePushSession({ userId, loading }) {
  useEffect(() => {
    const off = () => {
      cancelPendingPush();
      if (pushBinding()?.userId === userId) void disableDevicePush().catch(() => {});
    };
    window.addEventListener('ridersync:logout', off);
    return () => window.removeEventListener('ridersync:logout', off);
  }, [userId]);
  useEffect(() => {
    if (loading || !pushSupported()) return;
    const binding = pushBinding();
    if (!binding) return;
    if (binding.userId !== userId || !binding.enabled || Notification.permission !== 'granted') {
      void disableDevicePush(undefined, binding.userId === userId).catch(() => {}); return;
    }
    const controller = new AbortController();
    let refreshing = false;
    const renew = async () => {
      if (refreshing || controller.signal.aborted || document.hidden || pushBinding()?.userId !== userId) return;
      refreshing = true;
      try {
        if (Notification.permission !== 'granted') { await disableDevicePush(); return; }
        const config = await pushConfiguration(controller.signal);
        if (controller.signal.aborted || pushBinding()?.userId !== userId) return;
        if (config?.available) await enableDevicePush(userId, config, false);
      } catch { /* In-app updates remain available. Recheck on the next reconnect. */ }
      finally { refreshing = false; }
    };
    void renew();
    window.addEventListener('online', renew); document.addEventListener('visibilitychange', renew);
    return () => { controller.abort(); window.removeEventListener('online', renew); document.removeEventListener('visibilitychange', renew); };
  }, [userId, loading]);
  return null;
}

export default function RideUpdatePush({ userId }) {
  const [binding, setBinding] = useState(pushBinding);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const supported = pushSupported();
  const config = useQuery({ queryKey: ['ride-push-config',userId], queryFn: ({ signal }) => pushConfiguration(signal),
    enabled: supported && Boolean(userId), retry: false, staleTime: 300000 });
  useEffect(() => {
    const refresh = () => setBinding(pushBinding());
    window.addEventListener('storage', refresh); window.addEventListener('ridersync:push-binding',refresh);
    return () => { window.removeEventListener('storage',refresh); window.removeEventListener('ridersync:push-binding',refresh); };
  }, []);
  const enabled = binding?.userId === userId && binding?.enabled;
  const removing = binding?.userId === userId && binding?.removing;
  return <section aria-label="Device notifications"><h4>Device notifications</h4>
    <p>{enabled ? 'This browser is subscribed to ride plan alerts.' : 'Receive a generic alert on this device when a ride plan changes.'}</p>
    {enabled || removing || (supported && config.data?.available && config.data.firebase && config.data.vapid_key) ? <button disabled={working} type="button" onClick={async () => {
      setWorking(true); setMessage('');
      try { if (enabled || removing) await disableDevicePush(); else await enableDevicePush(userId, config.data, true); }
      catch (error) { setMessage(error.message); } finally { setWorking(false); }
    }}>{removing ? 'Retry turning off alerts' : enabled ? 'Turn off device alerts' : 'Enable device alerts'}</button> :
      <p>{config.isLoading ? 'Checking availability…' : 'Device push is unavailable. You can read updates here.'}</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
