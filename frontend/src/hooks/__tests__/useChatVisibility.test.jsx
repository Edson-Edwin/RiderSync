import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useChatVisibility from '../useChatVisibility';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); document.body.replaceChildren(); });
function setup() {
  vi.useFakeTimers();
  let intersect;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) { intersect = callback; }
    observe() {} disconnect() {}
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const root = document.createElement('div');
  const nodes = ['old', 'latest'].map(id => { const node = document.createElement('article'); node.dataset.messageId = id; root.append(node); return node; });
  document.body.append(root);
  const rect = top => ({ top, bottom: top + 40, left: 20, right: 200, width: 180, height: 40 });
  root.getBoundingClientRect = () => ({ top: 100, bottom: 500, left: 0, right: 300 });
  nodes[0].getBoundingClientRect = () => rect(-300);
  nodes[1].getBoundingClientRect = () => rect(400);
  const acknowledgeRead = vi.fn(), setVisibleOwn = vi.fn();
  const hook = renderHook(() => useChatVisibility({ logRef: { current: root },
    messages: nodes.map(node => ({ id: node.dataset.messageId, sender_id: 'friend' })), userId: 'me', canRead: true, acknowledgeRead, setVisibleOwn }));
  const report = () => act(() => intersect(nodes.map(target => ({ target, isIntersecting: true }))));
  return { hook, root, nodes, rect, report, acknowledgeRead };
}

it('rejects stale intersection reports for messages outside the actual scroll viewport', () => {
  const { hook, report, acknowledgeRead } = setup();
  report();
  act(() => vi.advanceTimersByTime(150));
  expect(acknowledgeRead).toHaveBeenCalledWith(['latest']);
  hook.unmount();
});

it('rechecks visibility after the initial scroll instead of reading briefly exposed history', () => {
  const { hook, root, nodes, rect, report, acknowledgeRead } = setup();
  nodes[0].getBoundingClientRect = () => rect(150);
  nodes[1].getBoundingClientRect = () => rect(3000);
  report();
  act(() => vi.advanceTimersByTime(100));
  expect(acknowledgeRead).not.toHaveBeenCalled();
  nodes[0].getBoundingClientRect = () => rect(-300);
  nodes[1].getBoundingClientRect = () => rect(400);
  act(() => root.dispatchEvent(new Event('scroll')));
  act(() => vi.advanceTimersByTime(150));
  expect(acknowledgeRead).toHaveBeenCalledTimes(1);
  expect(acknowledgeRead).toHaveBeenCalledWith(['latest']);
  hook.unmount();
});

it('does not acknowledge messages after unmount or when the tab loses focus', () => {
  const { hook, report, acknowledgeRead } = setup();
  report();
  vi.mocked(document.hasFocus).mockReturnValue(false);
  act(() => vi.advanceTimersByTime(150));
  expect(acknowledgeRead).not.toHaveBeenCalled();
  report(); hook.unmount();
  vi.mocked(document.hasFocus).mockReturnValue(true);
  report(); // A queued native callback may arrive even after disconnect.
  act(() => vi.advanceTimersByTime(200));
  expect(acknowledgeRead).not.toHaveBeenCalled();
});
