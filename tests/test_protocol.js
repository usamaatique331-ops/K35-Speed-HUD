// Protocol-layer tests: run with `node tests/test_protocol.js`
const assert = require('assert');
const W = 'app/src/main/assets/www/js/';
require('../' + W + 'pids.js'); require('../' + W + 'dtc.js'); require('../' + W + 'elm.js'); require('../' + W + 'transport.js');
const OBD = globalThis.OBD;

(async () => {
  // --- parsing
  const P = OBD._parse;
  assert.deepStrictEqual(P.toFrames(['410C1AF8']), [[0x41, 0x0c, 0x1a, 0xf8]]);
  assert.deepStrictEqual(P.toFrames(['41 0C 1A F8']), [[0x41, 0x0c, 0x1a, 0xf8]]);
  const vin = P.toFrames(['014', '0:490201574630', '1:4C58584752', '2:4D4C4D31323334']);
  assert.strictEqual(vin.length, 1); assert.strictEqual(vin[0][0], 0x49);
  assert.strictEqual(OBD.decodeDtc(0x01, 0x33), 'P0133'); assert.strictEqual(OBD.decodeDtc(0x42, 0x20), 'C0220');
  assert.strictEqual(OBD.decodeDtc(0xc1, 0x00), 'U0100'); assert.strictEqual(OBD.decodeDtc(0x81, 0x23), 'B0123');
  assert.strictEqual(OBD.PIDS['0C'].dec([0x1a, 0xf8]), 1726);
  assert.strictEqual(OBD.PIDS['05'].dec([0x7b]), 83);
  assert.ok(Math.abs(OBD.PIDS['11'].dec([0xff]) - 100) < 1e-9);
  assert.ok(Math.abs(OBD.PIDS['42'].dec([0x39, 0xd6]) - 14.806) < 1e-9);
  // round trip every PID's enc/dec
  for (const p of Object.values(OBD.PIDS)) {
    const probe = p.dec(p.len === 1 ? [100] : p.len === 2 ? [10, 20] : [10, 20, 30, 40]);
    const back = p.dec(p.enc(probe).concat([0, 0]).slice(0, p.len));
    assert.ok(Math.abs(back - probe) <= Math.abs(probe) * 0.01 + 0.5, p.pid + ' round trip ' + probe + ' vs ' + back);
  }

  // --- full session against the simulated ECU
  const demo = new OBD.DemoTransport();
  const elm = new OBD.ElmClient(demo);
  const steps = [];
  const info = await elm.init((m) => steps.push(m));
  assert.ok(info.can && elm.supported.has('0C') && elm.supported.has('5C') && !elm.supported.has('08'), 'supported set');
  assert.ok(elm.supported.size > 25, 'size ' + elm.supported.size);
  const rpm = await elm.readPid('0C'); assert.ok(rpm > 500 && rpm < 8000, 'rpm ' + rpm);
  const ect = await elm.readPid('05'); assert.ok(ect > 30 && ect < 130);
  assert.strictEqual(await elm.readPid('08'), null);
  const st = await elm.readStatus();
  assert.ok(st.mil && st.count === 2 && st.monitors.length === 11, JSON.stringify(st));
  assert.ok(st.monitors.find((m) => m.name === 'Evaporative system' && !m.ready), 'evap incomplete');
  assert.ok(st.monitors.find((m) => m.name === 'Catalyst' && m.ready));
  assert.deepStrictEqual(await elm.readDtcs('03'), ['P0420', 'P0171']);
  assert.deepStrictEqual(await elm.readDtcs('07'), ['P0300']);
  assert.deepStrictEqual(await elm.readDtcs('0A'), []);
  const ff = await elm.readFreezeFrame(); assert.strictEqual(ff.dtc, 'P0420'); assert.ok(ff.values.rpm > 0);
  const vi = await elm.readVehicleInfo();
  assert.strictEqual(vi.vin, 'DEMOVIN0000000001'); assert.strictEqual(vi.calId, 'DEMO-CAL-0001'); assert.strictEqual(vi.ecuName, 'ECM-DEMO');
  assert.ok(await elm.clearDtcs());
  assert.deepStrictEqual(await elm.readDtcs('03'), []);
  assert.strictEqual((await elm.readStatus()).mil, false);

  // J1850-style (no count byte, several frames) DTC parse
  const fake = { request: async (c) => (c === '03' ? '43 01 33 00 00 00 00\r43 01 71 02 00 00 00\r' : 'NO DATA\r') };
  const e2 = new OBD.ElmClient(fake); e2.isCan = false;
  assert.deepStrictEqual(await e2.readDtcs('03'), ['P0133', 'P0171', 'P0200']);
  // adapter error handling
  const e3 = new OBD.ElmClient({ request: async () => 'UNABLE TO CONNECT\r' });
  await assert.rejects(() => e3.init(), /ECU did not answer/);
  // custom PID with formula
  const e4 = new OBD.ElmClient({ request: async (c) => (c.startsWith('AT') ? 'OK\r' : '6101 0A 64\r') });
  assert.strictEqual(await e4.readCustom({ header: '7E0', cmd: '2101', prefix: '6101', formula: 'A*256/10+B' }), 356);
  console.log('all protocol tests passed (' + steps.length + ' init steps)');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
