const base = process.env.API_BASE || 'http://localhost:5000/api';

const parseArgs = () => {
  const args = process.argv.slice(2);
  const get = (flag) => args[args.indexOf(flag) + 1];
  return {
    orderId: get('--order'),
    customerToken: get('--customer-token'),
    riderId: get('--rider'),
    riderToken: get('--rider-token'),
    seconds: Number(get('--seconds') || 15),
  };
};

const main = async () => {
  const { orderId, customerToken, riderId, riderToken, seconds } = parseArgs();
  if (!orderId || !customerToken || !riderId || !riderToken) {
    console.error('Usage: node scripts/stage11-track-test.mjs --order <id> --customer-token <jwt> --rider <id> --rider-token <jwt> [--seconds 15]');
    process.exit(1);
  }

  const controller = new AbortController();
  const res = await fetch(`${base}/orders/${orderId}/track`, {
    headers: { Authorization: `Bearer ${customerToken}`, Accept: 'text/event-stream' },
    signal: controller.signal,
  });

  if (!res.ok || !res.body) {
    console.error('SSE failed:', res.status, await res.text());
    process.exit(1);
  }

  let eventCount = 0;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const readLoop = (async () => {
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() ?? '';
      for (const chunk of chunks) {
        const lines = chunk.split('\n');
        const event = lines.find((l) => l.startsWith('event: '))?.slice(7);
        const dataLine = lines.find((l) => l.startsWith('data: '));
        if (event && dataLine) {
          eventCount += 1;
          console.log(`EVENT ${event}: ${dataLine.slice(6)}`);
        }
      }
    }
  })();

  let step = 0;
  const pinger = setInterval(async () => {
    step += 1;
    const lat = 22.3072 + step * 0.005;
    const lng = 73.1812 + step * 0.005;
    try {
      await fetch(`${base}/riders/${riderId}/location`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${riderToken}` },
        body: JSON.stringify({ lat, lng }),
      });
    } catch (err) {
      console.error('ping failed:', err.message);
    }
  }, 2500);

  await new Promise((r) => setTimeout(r, seconds * 1000));
  clearInterval(pinger);
  controller.abort();
  await readLoop.catch(() => undefined);
  console.log(`DONE: received ${eventCount} events`);
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
