export const HOSTED_EVENTS_PATH = '/my-hosted-events';
export const HOSTED_EVENT_PAGE_SIZE = 30;

export function isHostedEventsOffset(offset) {
  return Number.isInteger(offset) && offset >= 0 && offset <= 2147483647 && offset % HOSTED_EVENT_PAGE_SIZE === 0;
}

export function hostedEventsPath(offset) {
  return offset ? `${HOSTED_EVENTS_PATH}?offset=${offset}` : HOSTED_EVENTS_PATH;
}
