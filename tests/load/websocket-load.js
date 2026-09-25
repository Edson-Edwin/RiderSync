import ws from 'k6/ws';
import { check } from 'k6';
import { sleep } from 'k6';

export const options = {
  // Simulate 100 concurrent riders over 1 minute
  stages: [
    { duration: '20s', target: 50 },
    { duration: '20s', target: 100 },
    { duration: '20s', target: 0 },
  ],
};

export default function () {
  const url = 'ws://localhost:8080/api/ws/gps';
  const params = { tags: { my_tag: 'gps_tracking' } };

  const res = ws.connect(url, params, function (socket) {
    socket.on('open', () => {
      // Send mock GPS data every 2 seconds
      socket.setInterval(function timeout() {
        socket.send(JSON.stringify({
          type: 'location_update',
          lat: 40.7128 + (Math.random() * 0.01),
          lng: -74.0060 + (Math.random() * 0.01)
        }));
      }, 2000);
    });

    socket.on('message', (data) => {
      // Validate incoming broadcasts
      check(data, { 'received message': (msg) => msg.includes('location_update') });
    });

    socket.setTimeout(function () {
      socket.close();
    }, 15000); // Close after 15 seconds
  });

  check(res, { 'status is 101': (r) => r && r.status === 101 });
}
