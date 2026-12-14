/* Transports: AndroidTransport (real adapter through the Java bridge) and DemoTransport (a simulated ELM327 + ECU). */
(function (root) {
  const OBD = (root.OBD = root.OBD || {});
  const hex2 = (n) => Math.round(n).toString(16).toUpperCase().padStart(2, '0');

  /* ------------------------------------------------------------------ Android bridge */
  class AndroidTransport {
    constructor() {
      this.seq = 1;
      this.pending = new Map();
      this.onClosed = null;
      this._connect = null;
      root.__onNative = (m) => this._on(m);
    }
    _on(m) {
      if (m.t === 'resp') {
        const p = this.pending.get(m.id);
        if (p) {
          this.pending.delete(m.id);
          if (m.ok || m.data) p.resolve(m.data || ''); else p.reject(new Error(m.error || 'adapter error'));
        }
      } else if (m.t === 'connect' && this._connect) {
        const c = this._connect; this._connect = null;
        m.ok ? c.resolve() : c.reject(new Error(m.error || 'connect failed'));
      } else if (m.t === 'closed') {
        this.pending.forEach((p) => p.reject(new Error('connection closed')));
        this.pending.clear();
        if (this.onClosed) this.onClosed();
      } else if (m.t === 'perm' && this.onPerm) {
        this.onPerm(m.granted);
      }
    }
    _wait() { return new Promise((resolve, reject) => { this._connect = { resolve, reject }; }); }
    connectBt(address) { const p = this._wait(); root.Android.connectBt(address); return p; }
    connectWifi(host, port) { const p = this._wait(); root.Android.connectWifi(host, port); return p; }
    request(cmd, timeoutMs) {
      return new Promise((resolve, reject) => {
        const id = this.seq++;
        this.pending.set(id, { resolve, reject });
        root.Android.request(id, cmd, timeoutMs || 3000);
      });
    }
    close() { try { root.Android.disconnect(); } catch (e) { /* ignore */ } }
  }

  /* ------------------------------------------------------------------ Demo ECU */
  function simulate(t) {
    const speed = OBD.clamp(52 + 58 * Math.sin((2 * Math.PI * t) / 70 - 1.3), 0, 140);
    const prev = OBD.clamp(52 + 58 * Math.sin((2 * Math.PI * (t - 0.5)) / 70 - 1.3), 0, 140);
    const acc = (speed - prev) / 0.5;                          // km/h per s
    const ratios = [0, 118, 68, 47, 36, 29, 24];                // rpm per km/h by gear (6-speed)
    const gear = speed < 1 ? 0 : speed < 22 ? 1 : speed < 40 ? 2 : speed < 62 ? 3 : speed < 85 ? 4 : speed < 110 ? 5 : 6;
    const rpm = Math.max(840 + 25 * Math.sin(t * 2), speed * (ratios[gear] || 0) + 20 * Math.sin(t * 5));
    const throttle = OBD.clamp(7 + acc * 14 + speed * 0.1, 0, 100);
    const load = OBD.clamp(18 + throttle * 0.75 + (rpm > 2500 ? 8 : 0), 0, 100);
    const map = OBD.clamp(32 + load * 1.25, 20, 255);
    const ect = Math.min(91, 42 + t * 0.45) + Math.sin(t * 0.3);
    const lambda = 1 + 0.025 * Math.sin(t * 4.1);
    return {
      rpm, speed, load, throttle, map, ect,
      baro: 101, iat: 31 + Math.min(14, t * 0.05) + load * 0.05, amb: 24, oil: Math.min(98, 40 + t * 0.35),
      maf: 1.6 + (rpm * load) / 12500, timing: 12 + (100 - load) * 0.18 - acc * 0.4,
      stft1: 2.6 * Math.sin(t * 0.9), ltft1: 1.6, stft2: 0, ltft2: 0,
      o2_b1s1: 0.45 + 0.4 * Math.sin(t * 4.1), o2_b1s2: 0.66 + 0.04 * Math.sin(t * 0.7),
      lambda, eqratio: 1 / lambda,
      cat_b1s1: 410 + speed * 2.2 + load * 1.5, cat_b1s2: 380 + speed * 1.9 + load, egr_cmd: 6 + load * 0.08, egr_err: 0.8 * Math.sin(t),
      fuelrail_gauge: 3800 + load * 65, fuellevel: 61 - t * 0.003, vbat: rpm > 400 ? 14.1 + 0.15 * Math.sin(t * 0.5) : 12.4,
      dist_mil: 0, dist_clr: 148, runtime: t, warmups: 14, fuelrate: 0.8 + (rpm * load) / 52000, absload: load * 1.05, pedal: throttle,
    };
  }

  class DemoTransport {
    constructor() {
      this.t0 = Date.now();
      this.dtcs = ['P0420', 'P0171'];
      this.pending = ['P0300'];
      this.perm = [];
      this.mil = true;
      this.frame = 'P0420';
      this.headers = false;
      this.supportedPids = Object.keys(OBD.PIDS).filter((p) => !['22', '0A', '3D', '3F', '08', '09', '18', '19'].includes(p));
    }
    async connect() { await sleep(400); }
    close() {}
    _dtcBytes(code) {
      const L = 'PCBU'.indexOf(code[0]);
      return [(L << 6) | (parseInt(code[1], 10) << 4) | parseInt(code[2], 16), (parseInt(code[3], 16) << 4) | parseInt(code[4], 16)];
    }
    _bitmask(base) {
      const out = [0, 0, 0, 0];
      const set = new Set(this.supportedPids.map((p) => parseInt(p, 16)));
      for (let i = 1; i <= 32; i++) if (set.has(base + i)) out[(i - 1) >> 3] |= 0x80 >> ((i - 1) & 7);
      const hasNext = [...set].some((p) => p > base + 32);
      if (hasNext) out[3] |= 1;
      return out;
    }
    _asciiResp(pid, text) {
      const bytes = [0x49, pid, 1].concat([...text].map((c) => c.charCodeAt(0)));
      const hex = bytes.map(hex2).join('');
      // emulate ISO-TP multi-frame formatting
      const len = bytes.length.toString(16).toUpperCase().padStart(3, '0');
      const frames = [len];
      let idx = 0, pos = 0;
      while (pos < hex.length) { const take = pos === 0 ? 12 : 14; frames.push(idx + ':' + hex.substr(pos, take)); pos += take; idx = (idx + 1) & 15; }
      return frames.join('\r');
    }
    async request(cmd, timeoutMs) {
      await sleep(18 + Math.random() * 14);
      const c = cmd.toUpperCase().replace(/\s+/g, '');
      const t = (Date.now() - this.t0) / 1000;
      if (c === 'ATZ') return '\r\rELM327 v2.1 (demo)\r';
      if (c === 'ATDPN') return 'A6\r';
      if (c.startsWith('AT')) return 'OK\r';
      if (c.length < 2) return '?\r';
      const mode = parseInt(c.substr(0, 2), 16);
      const arg = c.length >= 4 ? parseInt(c.substr(2, 2), 16) : 0;
      if (mode === 1) {
        if (arg % 0x20 === 0 && arg <= 0xa0) return '41' + hex2(arg) + this._bitmask(arg).map(hex2).join('') + '\r';
        if (arg === 1) return '4101' + hex2((this.mil ? 0x80 : 0) | this.dtcs.length) + '07E5' + (this.mil ? '04' : '00').padStart(2, '0') + '\r';
        const def = OBD.PIDS[hex2(arg)];
        if (!def || !this.supportedPids.includes(hex2(arg))) return 'NO DATA\r';
        const vals = simulate(t);
        let v = vals[def.key];
        if (def.key === 'lambda') v = vals.lambda;
        if (v === undefined) return 'NO DATA\r';
        return '41' + hex2(arg) + def.enc(v).map(hex2).join('') + '\r';
      }
      if (mode === 3 || mode === 7 || mode === 0x0a) {
        const list = mode === 3 ? this.dtcs : mode === 7 ? this.pending : this.perm;
        const body = [list.length].concat(...list.map((d) => this._dtcBytes(d)));
        return hex2(mode + 0x40) + body.map(hex2).join('') + '\r';
      }
      if (mode === 4) { this.dtcs = []; this.pending = []; this.mil = false; this.frame = null; return '44\r'; }
      if (mode === 2) {
        if (!this.frame) return 'NO DATA\r';
        if (arg === 2) return '420200' + this._dtcBytes(this.frame).map(hex2).join('') + '\r';
        const def = OBD.PIDS[hex2(arg)];
        if (!def) return 'NO DATA\r';
        const vals = simulate(412);
        return '42' + hex2(arg) + '00' + def.enc(vals[def.key]).map(hex2).join('') + '\r';
      }
      if (mode === 9) {
        if (arg === 2) return this._asciiResp(2, 'DEMOVIN0000000001');
        if (arg === 4) return this._asciiResp(4, 'DEMO-CAL-0001');
        if (arg === 0x0a) return this._asciiResp(0x0a, 'ECM-DEMO');
      }
      return 'NO DATA\r';
    }
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  OBD.AndroidTransport = AndroidTransport;
  OBD.DemoTransport = DemoTransport;
  OBD.simulate = simulate;
  OBD.sleep = sleep;
  if (typeof module !== 'undefined') module.exports = OBD;
})(typeof window !== 'undefined' ? window : globalThis);
