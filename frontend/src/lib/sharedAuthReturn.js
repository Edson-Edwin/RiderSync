import { validJoinCode } from './landingEntry';

const resource = /^[A-Za-z0-9_-]{1,128}$/;
const resourceRoutes = [
  { pattern: /^\/events\/([^/]+)\/?$/, title: 'View shared event' },
  { pattern: /^\/rides\/([^/]+)\/?$/, title: 'View shared ride' },
  { pattern: /^\/rent\/bikes\/([^/]+)\/?$/, title: 'View shared motorcycle listing' },
  { pattern: /^\/join\/([^/]+)\/?$/, title: 'Open a ride invite', invitation: true },
];

export function sharedAuthReturn(value) {
  if (typeof value !== 'string' || value.length > 1536 || !value.startsWith('/') ||
      value.startsWith('//') || /[\x00-\x20\x7f\\]/u.test(value)) return null;
  const pathname = value.split(/[?#]/, 1)[0];
  for (const route of resourceRoutes) {
    const match = route.pattern.exec(pathname);
    if (!match) continue;
    const id = match[1];
    if ((pathname.startsWith('/events/') && id.toLowerCase() === 'create') || !(route.invitation ? validJoinCode(id) : resource.test(id))) return null;
    return { path: value, title: route.title };
  }
  return null;
}
