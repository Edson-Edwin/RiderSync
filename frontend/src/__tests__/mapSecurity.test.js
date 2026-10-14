import { describe, expect, it } from 'vitest';
import { escapeHtml, safeImageUrl } from '../lib/safeHtml';

describe('map data security', () => {
  it('renders attacker-controlled names as text instead of active markup', () => {
    const payload = '<img src=x onerror="alert(1)"><script>alert(2)</script>&';
    const node = document.createElement('div');
    node.innerHTML = `<strong>${escapeHtml(payload)}</strong>`;
    expect(node.querySelector('img')).toBeNull();
    expect(node.querySelector('script')).toBeNull();
    expect(node.textContent).toBe(payload);
  });
  it('rejects executable URLs and preserves ordinary image URLs', () => {
    expect(safeImageUrl('javascript:alert(1)')).toBeNull();
    expect(safeImageUrl('data:image/svg+xml,<svg onload="alert(1)"/>')).toBeNull();
    expect(safeImageUrl('https://example.com/photo.png')).toBe('https://example.com/photo.png');
    expect(safeImageUrl('/api/v1/media/files/photo.png')).toContain('/api/v1/media/files/photo.png');
  });
});
