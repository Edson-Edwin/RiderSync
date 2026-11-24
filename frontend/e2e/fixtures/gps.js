export async function installMockGps(context, initial) {
  await context.addInitScript(coordinates => {
    const watches = new Map();
    let point = coordinates;
    let nextWatch = 0;
    const read = callback => callback({
      coords: { ...point, accuracy: 10, heading: null, speed: null },
      timestamp: Date.now() - 25,
    });
    Object.defineProperty(navigator, 'geolocation', { value: {
      getCurrentPosition(callback) { queueMicrotask(() => read(callback)); },
      watchPosition(callback) {
        const id = ++nextWatch;
        watches.set(id, callback);
        queueMicrotask(() => { if (watches.has(id)) read(callback); });
        return id;
      },
      clearWatch(id) { watches.delete(id); },
    } });
    window.setTestGpsPosition = value => {
      point = value;
      for (const callback of watches.values()) read(callback);
    };
  }, initial);
}
