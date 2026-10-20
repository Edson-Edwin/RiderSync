import { afterEach, expect, it, vi } from 'vitest';
import { importWithAssetRecovery } from '../lib/importWithAssetRecovery';

afterEach(() => { document.head.querySelectorAll('link[data-css-test]').forEach(link => link.remove()); vi.useRealTimers(); vi.restoreAllMocks(); });
const failedStyle = () => {
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = `${window.location.origin}/assets/ride.css`; link.dataset.cssTest = '';
  document.head.appendChild(link); return link;
};
// Drive asset load events explicitly instead of letting Happy DOM attempt HTTP.
const captureStyles = () => {
  const links = [];
  vi.spyOn(document.head, 'appendChild').mockImplementation(link => { links.push(link); return link; });
  return links;
};

it('restores failed styles before retrying the lazy import, without reloading the page', async () => {
  const failed = failedStyle(), module = { default: 'Ride component' };
  const links = captureStyles();
  const load = vi.fn().mockRejectedValueOnce(new Error(`Unable to preload CSS for ${failed.href}`)).mockResolvedValueOnce(module);
  const pending = importWithAssetRecovery(load);
  await vi.waitFor(() => expect(links).toHaveLength(1));
  expect(links[0].href).toContain('css-retry=1');
  expect(load).toHaveBeenCalledOnce();
  links[0].dispatchEvent(new Event('load'));
  expect(await pending).toBe(module); expect(failed.isConnected).toBe(false); expect(load).toHaveBeenCalledTimes(2);
});

it('bounds retries and propagates persistent failures instead of silently dropping CSS', async () => {
  const failed = failedStyle(), error = new Error(`Unable to preload CSS for ${failed.href}`);
  const links = captureStyles();
  const load = vi.fn().mockRejectedValue(error);
  const pending = importWithAssetRecovery(load).catch(failure => failure);
  await vi.waitFor(() => expect(links).toHaveLength(1));
  links[0].dispatchEvent(new Event('error'));
  await vi.waitFor(() => expect(links).toHaveLength(2));
  expect(links[1].href).toContain('css-retry=2');
  links[1].dispatchEvent(new Event('error'));
  expect(await pending).toBe(error); expect(load).toHaveBeenCalledOnce();
  expect(links).toHaveLength(2);
});

it('does not retry application errors or fetch a stylesheet from an untrusted origin', async () => {
  for (const error of [new Error('Application render error'), new Error('Unable to preload CSS for https://outside.example/ride.css')]) {
    const load = vi.fn().mockRejectedValue(error);
    await expect(importWithAssetRecovery(load)).rejects.toBe(error); expect(load).toHaveBeenCalledOnce();
  }
});
