import { useEffect } from 'react';

// Let fixed sheets fit the space above a mobile keyboard without React renders.
export default function useVisualViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    let frame;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        document.documentElement.style.setProperty('--app-viewport-height', `${viewport?.height || window.innerHeight}px`);
        document.documentElement.toggleAttribute('data-keyboard-open', Boolean(viewport && viewport.scale === 1 && viewport.height < window.innerHeight * 0.75));
      });
    };
    update();
    viewport?.addEventListener('resize', update);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', update);
      window.removeEventListener('resize', update);
      document.documentElement.style.removeProperty('--app-viewport-height');
      document.documentElement.removeAttribute('data-keyboard-open');
    };
  }, []);
}
