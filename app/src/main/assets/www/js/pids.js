/* Standard SAE J1979 Mode 01 PID table: decode (bytes -> value) and encode (value -> bytes, used by the demo ECU). */
(function (root) {
  const OBD = (root.OBD = root.OBD || {});
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const u8 = (s, o = 0) => ({ len: 1, dec: (b) => b[0] * s + o, enc: (v) => [clamp(Math.round((v - o) / s), 0, 255)] });
  const u16 = (s, o = 0) => ({
    len: 2,
    dec: (b) => (b[0] * 256 + b[1]) * s + o,
    enc: (v) => { const x = clamp(Math.round((v - o) / s), 0, 65535); return [x >> 8, x & 255]; },
  });
  // narrow-band O2 sensor: A = volts*200, B = short-term trim (unused -> 0xFF)
  const o2 = { len: 2, dec: (b) => b[0] / 200, enc: (v) => [clamp(Math.round(v * 200), 0, 255), 0xff] };
  // wide-band O2 (PID 24..2B): AB = lambda*32768, CD = volts*8192
  const wide = {
    len: 4,
    dec: (b) => (b[0] * 256 + b[1]) / 32768,
    enc: (v) => { const x = clamp(Math.round(v * 32768), 0, 65535); return [x >> 8, x & 255, 0x7f, 0xff]; },
  };

  const PIDS = {};
  function def(pid, key, name, unit, spec) {
    PIDS[pid] = Object.assign({ pid, key, name, unit }, spec);
  }

  def('04', 'load', 'Calculated engine load', '%', u8(100 / 255));
  def('05', 'ect', 'Engine coolant temperature', 'C', u8(1, -40));
  def('06', 'stft1', 'Short-term fuel trim B1', '%', u8(100 / 128, -100));
  def('07', 'ltft1', 'Long-term fuel trim B1', '%', u8(100 / 128, -100));
  def('08', 'stft2', 'Short-term fuel trim B2', '%', u8(100 / 128, -100));
  def('09', 'ltft2', 'Long-term fuel trim B2', '%', u8(100 / 128, -100));
  def('0A', 'fuelpress', 'Fuel pressure (gauge)', 'kPa', u8(3));
  def('0B', 'map', 'Intake manifold pressure (MAP)', 'kPa', u8(1));
  def('0C', 'rpm', 'Engine speed', 'rpm', u16(0.25));
  def('0D', 'speed', 'Vehicle speed', 'kmh', u8(1));
  def('0E', 'timing', 'Ignition timing advance', 'deg', u8(0.5, -64));
  def('0F', 'iat', 'Intake air temperature', 'C', u8(1, -40));
  def('10', 'maf', 'Mass air flow', 'gs', u16(0.01));
  def('11', 'throttle', 'Throttle position', '%', u8(100 / 255));
  def('14', 'o2_b1s1', 'O2 sensor B1S1', 'V', o2);
  def('15', 'o2_b1s2', 'O2 sensor B1S2', 'V', o2);
  def('18', 'o2_b2s1', 'O2 sensor B2S1', 'V', o2);
  def('19', 'o2_b2s2', 'O2 sensor B2S2', 'V', o2);
  def('1F', 'runtime', 'Run time since engine start', 's', u16(1));
  def('21', 'dist_mil', 'Distance with MIL on', 'km', u16(1));
  def('22', 'fuelrail', 'Fuel rail pressure (rel. to manifold)', 'kPa', u16(0.079));
  def('23', 'fuelrail_gauge', 'Fuel rail pressure (direct inj.)', 'kPa', u16(10));
  def('24', 'lambda', 'Air-fuel equivalence ratio (lambda) B1S1', 'lambda', wide);
  def('2C', 'egr_cmd', 'Commanded EGR', '%', u8(100 / 255));
  def('2D', 'egr_err', 'EGR error', '%', u8(100 / 128, -100));
  def('2F', 'fuellevel', 'Fuel level', '%', u8(100 / 255));
  def('30', 'warmups', 'Warm-ups since codes cleared', 'count', u8(1));
  def('31', 'dist_clr', 'Distance since codes cleared', 'km', u16(1));
  def('33', 'baro', 'Barometric pressure', 'kPa', u8(1));
  def('3C', 'cat_b1s1', 'Catalyst temp B1S1', 'C', u16(0.1, -40));
  def('3D', 'cat_b2s1', 'Catalyst temp B2S1', 'C', u16(0.1, -40));
  def('3E', 'cat_b1s2', 'Catalyst temp B1S2', 'C', u16(0.1, -40));
  def('3F', 'cat_b2s2', 'Catalyst temp B2S2', 'C', u16(0.1, -40));
  def('42', 'vbat', 'Control module (battery) voltage', 'V', u16(0.001));
  def('43', 'absload', 'Absolute load value', '%', u16(100 / 255));
  def('44', 'eqratio', 'Commanded equivalence ratio', 'ratio', u16(2 / 65536));
  def('46', 'amb', 'Ambient air temperature', 'C', u8(1, -40));
  def('49', 'pedal', 'Accelerator pedal position D', '%', u8(100 / 255));
  def('5C', 'oil', 'Engine oil temperature', 'C', u8(1, -40));
  def('5E', 'fuelrate', 'Engine fuel rate', 'Lh', u16(0.05));

  const BY_KEY = {};
  Object.keys(PIDS).forEach((p) => { BY_KEY[PIDS[p].key] = PIDS[p]; });

  /* ---- what each UI metric needs. pids = any of these satisfies it (first supported wins) ---- */
  const AFR_STOICH = 14.7; // petrol
  const METRICS = {
    rpm:      { label: 'Engine RPM', pids: ['0C'], unit: 'rpm', min: 0, max: 7500, dp: 0 },
    speed:    { label: 'Vehicle speed', pids: ['0D'], unit: 'kmh', min: 0, max: 220, dp: 0 },
    load:     { label: 'Calculated load', pids: ['04'], unit: '%', min: 0, max: 100, dp: 0 },
    throttle: { label: 'Throttle position', pids: ['11'], unit: '%', min: 0, max: 100, dp: 0 },
    ect:      { label: 'Coolant temp', pids: ['05'], unit: 'C', min: -20, max: 130, dp: 0, warnHi: 108 },
    iat:      { label: 'Intake air temp', pids: ['0F'], unit: 'C', min: -20, max: 80, dp: 0 },
    amb:      { label: 'Ambient air temp', pids: ['46'], unit: 'C', min: -20, max: 50, dp: 0 },
    oil:      { label: 'Oil temperature', pids: ['5C'], unit: 'C', min: 0, max: 150, dp: 0, warnHi: 130 },
    maf:      { label: 'Mass air flow', pids: ['10'], unit: 'gs', min: 0, max: 200, dp: 1 },
    map:      { label: 'Manifold pressure (MAP)', pids: ['0B'], unit: 'kPa', min: 0, max: 255, dp: 0 },
    baro:     { label: 'Barometric pressure', pids: ['33'], unit: 'kPa', min: 80, max: 110, dp: 0 },
    boost:    { label: 'Turbo boost', pids: ['0B', '33'], derived: true, unit: 'kPaG', min: -100, max: 150, dp: 2, note: 'MAP minus barometric. Reads negative (vacuum) off-boost.' },
    timing:   { label: 'Ignition timing advance', pids: ['0E'], unit: 'deg', min: -10, max: 50, dp: 1 },
    knock:    { label: 'Knock sensor retard', pids: [], unsupported: true, unit: 'deg', note: 'No generic OBD-II PID exists. Add a Suzuki-specific PID under Settings > Custom PIDs.' },
    runtime:  { label: 'Engine run time', pids: ['1F'], unit: 's', min: 0, max: 3600, dp: 0 },
    vbat:     { label: 'Battery / alternator voltage', pids: ['42'], unit: 'V', min: 9, max: 16, dp: 2, warnLo: 11.8 },
    stft1:    { label: 'Short-term fuel trim B1', pids: ['06'], unit: '%', min: -25, max: 25, dp: 1, center: true },
    ltft1:    { label: 'Long-term fuel trim B1', pids: ['07'], unit: '%', min: -25, max: 25, dp: 1, center: true },
    stft2:    { label: 'Short-term fuel trim B2', pids: ['08'], unit: '%', min: -25, max: 25, dp: 1, center: true },
    ltft2:    { label: 'Long-term fuel trim B2', pids: ['09'], unit: '%', min: -25, max: 25, dp: 1, center: true },
    afr:      { label: 'Air-fuel ratio', pids: ['24', '44'], derived: true, unit: 'afr', min: 10, max: 20, dp: 1, note: 'Petrol, stoichiometric 14.7:1, derived from lambda.' },
    lambda:   { label: 'Lambda', pids: ['24', '44'], derived: true, unit: 'lambda', min: 0.7, max: 1.3, dp: 3 },
    o2_b1s1:  { label: 'O2 sensor B1S1 (upstream)', pids: ['14'], unit: 'V', min: 0, max: 1.1, dp: 2 },
    o2_b1s2:  { label: 'O2 sensor B1S2 (downstream)', pids: ['15'], unit: 'V', min: 0, max: 1.1, dp: 2 },
    o2_b2s1:  { label: 'O2 sensor B2S1', pids: ['18'], unit: 'V', min: 0, max: 1.1, dp: 2 },
    o2_b2s2:  { label: 'O2 sensor B2S2', pids: ['19'], unit: 'V', min: 0, max: 1.1, dp: 2 },
    cat_b1s1: { label: 'Catalyst temp B1S1', pids: ['3C'], unit: 'C', min: 0, max: 1000, dp: 0, warnHi: 950 },
    cat_b1s2: { label: 'Catalyst temp B1S2', pids: ['3E'], unit: 'C', min: 0, max: 1000, dp: 0, warnHi: 950 },
    cat_b2s1: { label: 'Catalyst temp B2S1', pids: ['3D'], unit: 'C', min: 0, max: 1000, dp: 0 },
    cat_b2s2: { label: 'Catalyst temp B2S2', pids: ['3F'], unit: 'C', min: 0, max: 1000, dp: 0 },
    egr_cmd:  { label: 'EGR commanded', pids: ['2C'], unit: '%', min: 0, max: 100, dp: 0 },
    egr_err:  { label: 'EGR error', pids: ['2D'], unit: '%', min: -25, max: 25, dp: 1, center: true },
    fuelrail: { label: 'Fuel rail pressure', pids: ['23', '22', '0A'], unit: 'kPa', min: 0, max: 25000, dp: 0 },
    fuellevel:{ label: 'Fuel level', pids: ['2F'], unit: '%', min: 0, max: 100, dp: 0, warnLo: 10 },
    fuelrate: { label: 'Fuel rate', pids: ['5E'], unit: 'Lh', min: 0, max: 40, dp: 1 },
    dist_clr: { label: 'Distance since codes cleared', pids: ['31'], unit: 'km', dp: 0 },
    dist_mil: { label: 'Distance with check-engine light on', pids: ['21'], unit: 'km', dp: 0 },
    warmups:  { label: 'Warm-ups since cleared', pids: ['30'], unit: 'count', dp: 0 },
    // not exposed by generic OBD-II -> shown as N/A unless the user defines a custom PID
    wheel_fl: { label: 'Wheel speed FL (ABS)', pids: [], unsupported: true, unit: 'kmh' },
    wheel_fr: { label: 'Wheel speed FR (ABS)', pids: [], unsupported: true, unit: 'kmh' },
    wheel_rl: { label: 'Wheel speed RL (ABS)', pids: [], unsupported: true, unit: 'kmh' },
    wheel_rr: { label: 'Wheel speed RR (ABS)', pids: [], unsupported: true, unit: 'kmh' },
    brakep:   { label: 'Brake fluid pressure', pids: [], unsupported: true, unit: 'kPaG' },
    oilpres:  { label: 'Engine oil pressure', pids: [], unsupported: true, unit: 'kPaG' },
    steer:    { label: 'Steering angle', pids: [], unsupported: true, unit: 'deg' },
    srs:      { label: 'Airbag / SRS status', pids: [], unsupported: true, unit: '' },
    transtemp:{ label: 'Transmission fluid temp', pids: [], unsupported: true, unit: 'C' },
    gear:     { label: 'Current gear', pids: [], unsupported: true, unit: '' },
    tcc:      { label: 'Torque converter lock-up', pids: [], unsupported: true, unit: '' },
    hvsoc:    { label: 'HV battery state of charge', pids: [], unsupported: true, unit: '%' },
    hvcells:  { label: 'HV battery cell voltages', pids: [], unsupported: true, unit: 'V' },
    tpms:     { label: 'Tyre pressure (TPMS)', pids: [], unsupported: true, unit: 'kPa' },
  };

  /* ---- unit conversion for display ---- */
  function convert(unit, v, imperial) {
    if (imperial) {
      switch (unit) {
        case 'C': return { v: v * 9 / 5 + 32, u: '°F' };
        case 'kmh': return { v: v * 0.621371, u: 'mph' };
        case 'kPa': return { v: v * 0.145038, u: 'psi' };
        case 'kPaG': return { v: v * 0.145038, u: 'psi' };
        case 'km': return { v: v * 0.621371, u: 'mi' };
        case 'gs': return { v: v * 0.132277, u: 'lb/min' };
        case 'Lh': return { v: v * 0.264172, u: 'gal/h' };
      }
    }
    switch (unit) {
      case 'C': return { v, u: '°C' };
      case 'kmh': return { v, u: 'km/h' };
      case 'kPa': return { v, u: 'kPa' };
      case 'kPaG': return { v: v / 100, u: 'bar' };
      case 'km': return { v, u: 'km' };
      case 'gs': return { v, u: 'g/s' };
      case 'Lh': return { v, u: 'L/h' };
      case 'deg': return { v, u: '°' };
      case 'afr': return { v, u: ': 1' };
      case 'lambda': return { v, u: 'λ' };
      case 's': return { v, u: 's' };
      case 'count': return { v, u: '' };
      default: return { v, u: unit };
    }
  }
  const unitFix = (u) => (u === 'deg' ? { u: '°' } : null);

  OBD.PIDS = PIDS;
  OBD.PID_BY_KEY = BY_KEY;
  OBD.METRICS = METRICS;
  OBD.AFR_STOICH = AFR_STOICH;
  OBD.convert = function (unit, v, imperial) {
    const r = convert(unit, v, imperial);
    const f = unitFix(r.u);
    return f ? { v: r.v, u: f.u } : r;
  };
  OBD.clamp = clamp;

  if (typeof module !== 'undefined') module.exports = OBD;
})(typeof window !== 'undefined' ? window : globalThis);
