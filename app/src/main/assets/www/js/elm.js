/* ELM327 client: init, response parsing, supported-PID discovery, live data, DTCs, freeze frame, readiness, VIN/ECU info.
 * Works over any transport exposing:  request(cmd, timeoutMs) -> Promise<string>  (raw reply up to the '>' prompt). */
(function (root) {
  const OBD = (root.OBD = root.OBD || {});

  const ERR_WORDS = ['UNABLE TO CONNECT', 'CAN ERROR', 'BUS ERROR', 'BUS BUSY', 'DATA ERROR', 'BUFFER FULL', 'FB ERROR', 'LV RESET', 'ACT ALERT'];
  const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');

  /** raw adapter text -> clean lines (no echo, no SEARCHING..., no blanks) */
  function cleanLines(raw, cmd) {
    return String(raw || '')
      .split(/[\r\n]+/)
      .map((s) => s.trim())
      .filter((s) => s && s !== '>' && !/^SEARCHING/i.test(s) && !/^BUS INIT/i.test(s) && !(cmd && s.toUpperCase() === cmd.toUpperCase()));
  }
  const isNoData = (lines) => lines.some((l) => /NO DATA/i.test(l));
  const findError = (lines) => {
    const j = lines.join(' ').toUpperCase();
    for (const w of ERR_WORDS) if (j.includes(w)) return w;
    if (lines.some((l) => l === '?')) return 'UNKNOWN COMMAND';
    if (j.includes('STOPPED')) return 'STOPPED';
    return null;
  };
  const toBytes = (s) => {
    const h = s.replace(/[^0-9A-Fa-f]/g, '');
    const out = [];
    for (let i = 0; i + 1 < h.length; i += 2) out.push(parseInt(h.substr(i, 2), 16));
    return out;
  };
  /** lines -> array of byte-array frames. Joins ISO-TP multi-frame output ("014" / "0: .." / "1: .."). */
  function toFrames(lines) {
    const frames = [];
    let multi = null;
    const flush = () => { if (multi) { frames.push(toBytes(multi)); multi = null; } };
    for (const raw of lines) {
      const l = raw.replace(/\s+/g, '');
      if (/^[0-9A-F]{3}$/i.test(l)) { flush(); multi = ''; continue; }            // total-length header
      const m = /^([0-9A-F]):(.*)$/i.exec(l);
      if (m) { if (multi === null) multi = ''; multi += m[2]; continue; }
      flush();
      if (/^[0-9A-F]+$/i.test(l) && l.length >= 4) frames.push(toBytes(l));
      else if (/^[0-9A-F ]+$/i.test(raw) ) { const b = toBytes(raw); if (b.length) frames.push(b); }
    }
    flush();
    return frames;
  }

  class ElmClient {
    constructor(transport) {
      this.t = transport;
      this.isCan = false;
      this.protocol = '';
      this.version = '';
      this.supported = new Set();
      this.supported02 = new Set();
      this.failures = 0;
    }

    async raw(cmd, timeout = 3500) {
      const r = await this.t.request(cmd, timeout);
      return cleanLines(r, cmd);
    }

    /** Send a request, return {frames, noData, error}. Throws only on transport failure. */
    async query(cmd, timeout = 3500) {
      const lines = await this.raw(cmd, timeout);
      const error = findError(lines);
      return { lines, frames: error ? [] : toFrames(lines), noData: isNoData(lines), error };
    }

    async init(progress) {
      const step = (m) => progress && progress(m);
      step('Resetting adapter');
      let lines = await this.raw('ATZ', 6000);
      this.version = lines.find((l) => /ELM|OBD|V\d/i.test(l)) || lines.join(' ');
      for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1']) await this.raw(c, 2500);
      step('Detecting vehicle protocol');
      await this.raw('ATSP0', 2500);
      const probe = await this.query('0100', 12000);
      if (probe.error || (probe.noData && !probe.frames.length)) {
        throw new Error('Adapter connected, but the ECU did not answer. Turn the ignition ON (engine running is best) and retry.');
      }
      const dp = await this.raw('ATDPN', 2500);
      this.protocol = (dp[0] || '').replace(/^A/, '');
      this.isCan = ['6', '7', '8', '9'].includes(this.protocol);
      step('Reading supported sensors');
      await this.readSupported();
      return { version: this.version, protocol: this.protocol, can: this.isCan, supported: [...this.supported] };
    }

    async readSupported() {
      this.supported.clear();
      for (let base = 0x00; base <= 0xa0; base += 0x20) {
        const pid = hex2(base);
        const q = await this.query('01' + pid, 5000);
        const f = q.frames.map((fr) => this._payload(fr, 0x41, base)).filter(Boolean);
        if (!f.length) break;
        let next = false;
        for (const bytes of f) {
          for (let i = 0; i < 32; i++) {
            const byte = bytes[Math.floor(i / 8)];
            if (byte === undefined) continue;
            if (byte & (0x80 >> (i % 8))) {
              const p = base + i + 1;
              if (i === 31) next = true; else this.supported.add(hex2(p));
            }
          }
        }
        if (!next) break;
      }
      return this.supported;
    }

    /** find a frame answering (mode+0x40, pid) and return the bytes after the pid */
    _payload(frame, modeResp, pid) {
      for (let i = 0; i + 1 < frame.length; i++) {
        if (frame[i] === modeResp && frame[i + 1] === pid) return frame.slice(i + 2);
        if (i > 1) break; // only look at the start (tolerates a stray leading byte)
      }
      return null;
    }

    /** read one Mode 01 PID, returns the decoded number or null (not available) */
    async readPid(pid) {
      const def = OBD.PIDS[pid];
      if (!def) return null;
      const q = await this.query('01' + pid + (this.isCan ? '1' : ''), 2500);
      const num = parseInt(pid, 16);
      for (const fr of q.frames) {
        const b = this._payload(fr, 0x41, num);
        if (b && b.length >= def.len) return def.dec(b);
      }
      return null;
    }

    async readStatus() {
      const q = await this.query('0101', 3000);
      for (const fr of q.frames) {
        const b = this._payload(fr, 0x41, 0x01);
        if (b && b.length >= 4) return OBD.parseStatus(b);
      }
      return null;
    }

    /** mode: '03' stored, '07' pending, '0A' permanent. returns array of codes */
    async readDtcs(mode) {
      const q = await this.query(mode, 6000);
      if (q.error) throw new Error(q.error);
      const resp = parseInt(mode, 16) + 0x40;
      const codes = [];
      for (const fr of q.frames) {
        const at = fr.indexOf(resp);
        if (at < 0) continue;
        let body = fr.slice(at + 1);
        if (this.isCan) body = body.slice(1);              // ISO 15765-4: first byte = number of DTCs
        for (let i = 0; i + 1 < body.length; i += 2) {
          if (body[i] === 0 && body[i + 1] === 0) continue;
          const c = OBD.decodeDtc(body[i], body[i + 1]);
          if (!codes.includes(c)) codes.push(c);
        }
      }
      return codes;
    }

    async clearDtcs() {
      const q = await this.query('04', 6000);
      if (q.error) throw new Error(q.error);
      return q.frames.some((f) => f.includes(0x44));
    }

    /** Mode 02 freeze frame: returns {dtc, values:{key:value}} or null */
    async readFreezeFrame() {
      const out = { dtc: null, values: {} };
      const q = await this.query('020200', 4000);
      for (const fr of q.frames) {
        const i = fr.indexOf(0x42);
        if (i >= 0 && fr[i + 1] === 0x02 && fr.length >= i + 5) {
          const code = OBD.decodeDtc(fr[i + 3], fr[i + 4]);
          if (code !== 'P0000') out.dtc = code;
        }
      }
      for (const pid of ['04', '05', '06', '07', '0B', '0C', '0D', '0E', '0F', '11', '42']) {
        const def = OBD.PIDS[pid];
        const r = await this.query('02' + pid + '00', 3000);
        for (const fr of r.frames) {
          const i = fr.indexOf(0x42);
          if (i >= 0 && fr[i + 1] === parseInt(pid, 16) && fr.length >= i + 3 + def.len) {
            out.values[def.key] = def.dec(fr.slice(i + 3));
            break;
          }
        }
      }
      return out.dtc || Object.keys(out.values).length ? out : null;
    }

    async readVehicleInfo() {
      const info = { vin: '', calId: '', ecuName: '' };
      const ascii = (frames, pid) => {
        let chars = [];
        for (const fr of frames) {
          const i = fr.indexOf(0x49);
          if (i < 0 || fr[i + 1] !== pid) continue;
          chars = chars.concat(fr.slice(i + 3));          // skip 49 PID NN(count)
        }
        return chars.filter((c) => c >= 32 && c < 127).map((c) => String.fromCharCode(c)).join('').trim();
      };
      let q = await this.query('0902', 6000);
      info.vin = ascii(q.frames, 0x02);
      if (info.vin.length > 17) info.vin = info.vin.slice(-17);
      q = await this.query('0904', 5000); info.calId = ascii(q.frames, 0x04);
      q = await this.query('090A', 5000); info.ecuName = ascii(q.frames, 0x0a);
      return info;
    }

    /** custom (manufacturer) PID: {header, cmd, prefix, formula} */
    async readCustom(c) {
      if (c.header) await this.raw('ATSH' + c.header, 1500);
      try {
        const q = await this.query(c.cmd, 3000);
        const pre = toBytes(c.prefix || '');
        for (const fr of q.frames) {
          let ok = pre.length > 0 && pre.every((v, i) => fr[i] === v);
          if (!pre.length) ok = true;
          if (ok) {
            const d = fr.slice(pre.length);
            const f = new Function('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'return (' + c.formula + ');');
            return f(d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7]);
          }
        }
        return null;
      } finally {
        if (c.header && this.isCan) {
          const fn = this.protocol === '7' || this.protocol === '9' ? 'ATSH18DB33F1' : 'ATSH7DF'; // default functional address
          await this.raw(fn, 1500).catch(() => {});
        }
      }
    }
  }

  /** Mode 01 PID 01 -> MIL, DTC count, readiness monitors */
  OBD.parseStatus = function (b) {
    const mil = !!(b[0] & 0x80);
    const count = b[0] & 0x7f;
    const diesel = !!(b[1] & 0x08);
    const mon = [];
    const add = (name, avail, incomplete) => mon.push({ name, avail: !!avail, ready: !!avail && !incomplete });
    add('Misfire', b[1] & 1, b[1] & 0x10);
    add('Fuel system', b[1] & 2, b[1] & 0x20);
    add('Components', b[1] & 4, b[1] & 0x40);
    const spark = [['Catalyst', 0], ['Heated catalyst', 1], ['Evaporative system', 2], ['Secondary air', 3], ['A/C refrigerant', 4], ['Oxygen sensor', 5], ['Oxygen sensor heater', 6], ['EGR / VVT system', 7]];
    const comp = [['NMHC catalyst', 0], ['NOx / SCR', 1], null, ['Boost pressure', 3], null, ['Exhaust gas sensor', 5], ['PM filter', 6], ['EGR / VVT system', 7]];
    (diesel ? comp : spark).forEach((e, i) => { if (e) add(e[0], b[2] & (1 << e[1]), b[3] & (1 << e[1])); });
    return { mil, count, diesel, monitors: mon };
  };

  OBD.ElmClient = ElmClient;
  OBD._parse = { cleanLines, toFrames, toBytes, findError };
  if (typeof module !== 'undefined') module.exports = OBD;
})(typeof window !== 'undefined' ? window : globalThis);
