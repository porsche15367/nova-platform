// Fills a demo install with leads moving through the chain, through the public API.
// Usage: node scripts/demo-leads.mjs http://localhost:3000 nova-demo-2026
const base = (process.argv[2] ?? 'http://localhost:3000') + '/api';
const password = process.argv[3] ?? 'nova-demo-2026';

async function session(email) {
  const r = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-client': 'mobile' },
    body: JSON.stringify({ email, password }),
  });
  if (!r.ok) throw new Error(`login ${email}: ${r.status}`);
  const { token } = await r.json();
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
}

const ops = await session('ops@nova.test');
const me = await ops('GET', '/org/tree');
const id = (name) => me.people.find((p) => p.name === name).userId;
const chain = {
  omar: await session('omar@nova.test'),
  nadia: await session('nadia@nova.test'),
  mahmoud: await session('mahmoud@nova.test'),
  tarek: await session('tarek@nova.test'),
  youssef: await session('youssef@nova.test'),
  mona: await session('mona@nova.test'),
  ahmed: await session('ahmed.samir@nova.test'),
  sherif: await session('sherif@nova.test'),
};

const clients = [
  ['Mariam Adel', '0100 482 1937', 'FACEBOOK', 'APARTMENT', 3, 'Mountain View iCity', 4_000_000, 6_000_000],
  ['Hana Said', '0122 113 4456', 'INSTAGRAM', 'VILLA', 4, 'Palm Hills', 12_000_000, 16_000_000],
  ['Karim Nour', '0111 909 2231', 'WEBSITE', 'DUPLEX', 3, null, 7_000_000, 9_000_000],
  ['Salma Fathy', '0109 877 1200', 'HOTLINE', 'CHALET', 2, 'Marassi', 5_000_000, 8_000_000],
  ['Tamer Aziz', '0127 556 0098', 'REFERRAL', 'TOWNHOUSE', 3, 'SODIC East', 9_000_000, 11_000_000],
  ['Nour Hany', '0155 220 1144', 'FACEBOOK', 'APARTMENT', 2, 'Zed East', 3_500_000, 4_500_000],
  ['Omar Lotfy', '0100 777 5522', 'EVENT', 'OFFICE', null, 'Capital Business Park', 6_000_000, 10_000_000],
  ['Dalia Samy', '0128 340 7781', 'FACEBOOK', 'APARTMENT', 3, 'Mivida', 6_000_000, 8_000_000],
  ['Youssef Kamal', '0114 652 9900', 'INSTAGRAM', 'VILLA', 5, null, 18_000_000, 25_000_000],
  ['Rana Galal', '0101 238 4471', 'WEBSITE', 'APARTMENT', 2, 'Badya', 2_500_000, 3_500_000],
];
const made = [];
for (const [name, phone, source, type, rooms, project, bmin, bmax] of clients) {
  const r = await ops('POST', '/leads', {
    clientName: name, phone, source, propertyType: type, rooms, bathrooms: rooms ? Math.max(1, rooms - 1) : null,
    project, budgetMin: bmin, budgetMax: bmax,
  });
  made.push(r.id);
}
// Two stay with operations; the rest go down the chain.
const route = async (leadId, sm, smName, tl, tlName, salesman, salesmanName) => {
  await ops('POST', `/leads/${leadId}/assign`, { toUserId: id(smName) });
  if (!tl) return;
  await chain[sm]('POST', `/leads/${leadId}/assign`, { toUserId: id(tlName) });
  if (!salesman) return;
  await chain[tl]('POST', `/leads/${leadId}/assign`, { toUserId: id(salesmanName) });
};
await route(made[0], 'omar', 'Omar Hassan', 'mahmoud', 'Mahmoud Nabil', 'youssef', 'Youssef Magdy');
await route(made[1], 'omar', 'Omar Hassan', 'mahmoud', 'Mahmoud Nabil', 'youssef', 'Youssef Magdy');
await route(made[2], 'omar', 'Omar Hassan', 'mahmoud', 'Mahmoud Nabil', 'youssef', 'Youssef Magdy');
await route(made[3], 'omar', 'Omar Hassan', 'mahmoud', 'Mahmoud Nabil', 'mona', 'Mona Ashraf');
await route(made[4], 'omar', 'Omar Hassan', 'mahmoud', 'Mahmoud Nabil', 'ahmed', 'Ahmed Samir');
await route(made[5], 'omar', 'Omar Hassan', 'mahmoud', 'Mahmoud Nabil');
await route(made[6], 'nadia', 'Nadia Kamel', 'tarek', 'Tarek Fahmy', 'sherif', 'Sherif Lotfy');
await route(made[7], 'omar', 'Omar Hassan');

await chain.youssef('POST', `/leads/${made[1]}/actions`, { action: 'INTERESTED', note: 'Wants a garden villa, viewing next week' });
await chain.youssef('POST', `/leads/${made[2]}/actions`, {
  action: 'CALL_BACK', note: 'In a meeting, call after 4', callbackAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
});
await chain.mona('POST', `/leads/${made[3]}/actions`, { action: 'MEETING', note: 'Site visit Saturday' });
await chain.ahmed('POST', `/leads/${made[4]}/actions`, { action: 'NOT_REACHABLE' });
await chain.sherif('POST', `/leads/${made[6]}/actions`, { action: 'INTERESTED' });

// Cold calls for Youssef.
for (const [n, p] of [['Ali Hassan', '0100 100 2001'], ['Mostafa Reda', '0100 100 2002'], ['Heba Ezz', '0100 100 2003']]) {
  const r = await ops('POST', '/leads', { clientName: n, phone: p, source: 'OTHER', kind: 'COLD' });
  await ops('POST', `/leads/${r.id}/assign`, { toUserId: id('Omar Hassan') });
  await chain.omar('POST', `/leads/${r.id}/assign`, { toUserId: id('Mahmoud Nabil') });
  await chain.mahmoud('POST', `/leads/${r.id}/assign`, { toUserId: id('Youssef Magdy') });
}
console.log(`Added ${made.length + 3} demo leads`);
