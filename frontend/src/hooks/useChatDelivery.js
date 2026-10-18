import { useEffect } from 'react';
import { ChatAPI } from '../chatApi';

// A delivered tick acknowledges actual receipt by the signed-in app, even if
// the rider is looking at another page. It never implies the message was read.
export default function useChatDelivery(userId) {
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    let busy = false, page = 0;
    const receive = async () => {
      if (busy || document.visibilityState === 'hidden') return;
      busy = true;
      try {
        const inbox = await ChatAPI.inbox(page, controller.signal);
        if (controller.signal.aborted || !Array.isArray(inbox.messages)) return;
        const rides = new Map();
        for (const message of inbox.messages) {
          if (message.sender_id === userId) continue;
          if (!rides.has(message.ride_id)) rides.set(message.ride_id, []);
          rides.get(message.ride_id).push(message.id);
        }
        for (const [ride, ids] of rides) await ChatAPI.receipts(ride, ids, 'delivered', controller.signal);
        page = inbox.next_page || 0;
      } catch (_) { /* Pending deliveries remain on the server for the next attempt. */ }
      finally { busy = false; }
    };
    void receive();
    const timer = setInterval(receive, 5000);
    document.addEventListener('visibilitychange', receive);
    window.addEventListener('online', receive);
    return () => { clearInterval(timer); controller.abort(); document.removeEventListener('visibilitychange', receive); window.removeEventListener('online', receive); };
  }, [userId]);
}
