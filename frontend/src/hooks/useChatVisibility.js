import { useEffect } from 'react';

export default function useChatVisibility({ logRef, messages, userId, canRead, acknowledgeRead, setVisibleOwn }) {
  useEffect(() => {
    const root = logRef.current;
    if (!root) return;
    const visible = new Set();
    const nodes = new Map([...root.querySelectorAll('[data-message-id]')].map(node => [node.dataset.messageId, node]));
    let readTimer, active = true;
    const collect = () => {
      const frame = root.getBoundingClientRect();
      const bounds = { top: Math.max(0, frame.top), left: Math.max(0, frame.left),
        bottom: Math.min(window.innerHeight, frame.bottom), right: Math.min(window.innerWidth, frame.right) };
      const own = [], read = [];
      for (const message of messages) {
        if (!visible.has(message.id)) continue;
        const box = nodes.get(message.id)?.getBoundingClientRect();
        // WebKit can deliver an intersection from before the initial scroll-to-bottom.
        // Check current clipping geometry before acknowledging anything.
        if (!box || Math.min(box.bottom, bounds.bottom) <= Math.max(box.top, bounds.top) ||
            Math.min(box.right, bounds.right) <= Math.max(box.left, bounds.left)) continue;
        if (message.sender_id === userId) own.push(message.id);
        else if (!message.read_by_me) read.push(message.id);
      }
      return { own, read };
    };
    const report = () => {
      if (!active) return;
      clearTimeout(readTimer);
      setVisibleOwn(collect().own);
      // Wait for scrolling/layout to settle, then measure again. Message rendering,
      // delivery acknowledgements and incoming updates never wait on this timer.
      if (canRead) readTimer = setTimeout(() => {
        if (active && document.visibilityState !== 'hidden' && document.hasFocus()) {
          const read = collect().read;
          if (read.length) acknowledgeRead(read);
        }
      }, 150);
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target.dataset.messageId);
        else visible.delete(entry.target.dataset.messageId);
      }
      report();
    }, { root, threshold: 0.01 });
    nodes.forEach(node => observer.observe(node));
    const resize = new ResizeObserver(report);
    resize.observe(root);
    root.addEventListener('scroll', report, { passive: true });
    window.addEventListener('resize', report);
    window.addEventListener('focus', report);
    document.addEventListener('visibilitychange', report);
    return () => {
      active = false;
      clearTimeout(readTimer); observer.disconnect(); resize.disconnect();
      root.removeEventListener('scroll', report); window.removeEventListener('resize', report);
      window.removeEventListener('focus', report); document.removeEventListener('visibilitychange', report);
    };
  }, [logRef, messages, userId, canRead, acknowledgeRead, setVisibleOwn]);
}
