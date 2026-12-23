const base = process.env.API_BASE || 'http://localhost:5000/api';

const parseArgs = () => {
  const args = process.argv.slice(2);
  const get = (flag) => args[args.indexOf(flag) + 1];
  return {
    riderId: get('--rider'),
    token: get('--token'),
    offerId: get('--offer'),
    concurrency: Number(get('--n') || 10),
  };
};

const post = async (path, body, token) => {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });
  let json;
  try {
    json = await res.json();
  } catch {
    json = {};
  }
  return { status: res.status, json };
};

const main = async () => {
  const { riderId, token, offerId, concurrency } = parseArgs();
  if (!riderId || !token || !offerId) {
    console.error('Usage: node scripts/stage10-race-test.mjs --rider <id> --token <jwt> --offer <id> [--n 10]');
    process.exit(1);
  }

  const path = `/riders/${riderId}/offers/${offerId}/accept`;
  const results = await Promise.all(
    Array.from({ length: concurrency }, () => post(path, {}, token)),
  );

  const ok = results.filter((r) => r.status >= 200 && r.status < 300);
  const rejected = results.filter((r) => r.status >= 400);
  const codes = rejected.reduce((acc, r) => {
    const code = r.json?.error?.code || `HTTP_${r.status}`;
    acc[code] = (acc[code] || 0) + 1;
    return acc;
  }, {});

  console.log(JSON.stringify({
    offerId,
    requests: concurrency,
    accepted: ok.length,
    rejected: rejected.length,
    rejectionCodes: codes,
    assignmentIds: ok.map((r) => r.json?.data?.assignmentId),
    verdict: ok.length === 1 ? 'PASS: exactly one acceptance succeeded' : `FAIL: expected 1 acceptance, got ${ok.length}`,
  }, null, 2));

  if (ok.length !== 1) process.exitCode = 1;
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
