/* Diagnostic trouble code decoding + a compact table of common generic (SAE) P-codes. */
(function (root) {
  const OBD = (root.OBD = root.OBD || {});

  function decodeDtc(a, b) {
    const L = ['P', 'C', 'B', 'U'][(a >> 6) & 3];
    const d1 = (a >> 4) & 3;
    const hex = (n) => n.toString(16).toUpperCase();
    return L + d1 + hex(a & 15) + hex((b >> 4) & 15) + hex(b & 15);
  }

  const DESC = {
    P0011: 'Intake cam timing over-advanced (bank 1)', P0012: 'Intake cam timing over-retarded (bank 1)',
    P0014: 'Exhaust cam timing over-advanced (bank 1)', P0016: 'Crankshaft / camshaft position correlation',
    P0030: 'O2 sensor heater control circuit B1S1', P0036: 'O2 sensor heater control circuit B1S2',
    P0087: 'Fuel rail pressure too low', P0088: 'Fuel rail pressure too high', P0089: 'Fuel pressure regulator performance',
    P0100: 'Mass air flow circuit', P0101: 'Mass air flow range/performance', P0102: 'Mass air flow circuit low',
    P0103: 'Mass air flow circuit high', P0106: 'MAP sensor range/performance', P0107: 'MAP sensor circuit low',
    P0108: 'MAP sensor circuit high', P0110: 'Intake air temp circuit', P0112: 'Intake air temp circuit low',
    P0113: 'Intake air temp circuit high', P0115: 'Coolant temp circuit', P0116: 'Coolant temp range/performance',
    P0117: 'Coolant temp circuit low', P0118: 'Coolant temp circuit high', P0119: 'Coolant temp circuit intermittent',
    P0120: 'Throttle/pedal position sensor A circuit', P0121: 'Throttle position range/performance',
    P0122: 'Throttle position circuit low', P0123: 'Throttle position circuit high',
    P0125: 'Insufficient coolant temp for closed-loop fuel control', P0128: 'Coolant thermostat below regulating temp',
    P0130: 'O2 sensor circuit B1S1', P0131: 'O2 sensor circuit low voltage B1S1', P0132: 'O2 sensor circuit high voltage B1S1',
    P0133: 'O2 sensor slow response B1S1', P0134: 'O2 sensor no activity B1S1', P0135: 'O2 sensor heater circuit B1S1',
    P0136: 'O2 sensor circuit B1S2', P0137: 'O2 sensor circuit low voltage B1S2', P0138: 'O2 sensor circuit high voltage B1S2',
    P0139: 'O2 sensor slow response B1S2', P0141: 'O2 sensor heater circuit B1S2',
    P0171: 'System too lean (bank 1)', P0172: 'System too rich (bank 1)', P0174: 'System too lean (bank 2)', P0175: 'System too rich (bank 2)',
    P0191: 'Fuel rail pressure sensor range/performance', P0192: 'Fuel rail pressure sensor circuit low', P0193: 'Fuel rail pressure sensor circuit high',
    P0200: 'Injector circuit', P0201: 'Injector circuit cylinder 1', P0202: 'Injector circuit cylinder 2',
    P0203: 'Injector circuit cylinder 3', P0204: 'Injector circuit cylinder 4',
    P0217: 'Engine over-temperature condition', P0219: 'Engine over-speed condition',
    P0221: 'Throttle/pedal position sensor B range/performance',
    P0234: 'Turbo/supercharger overboost condition', P0235: 'Turbo boost sensor A circuit', P0236: 'Turbo boost sensor A range/performance',
    P0237: 'Turbo boost sensor A circuit low', P0238: 'Turbo boost sensor A circuit high', P0243: 'Wastegate solenoid A',
    P0299: 'Turbo/supercharger underboost',
    P0300: 'Random / multiple cylinder misfire', P0301: 'Cylinder 1 misfire', P0302: 'Cylinder 2 misfire',
    P0303: 'Cylinder 3 misfire', P0304: 'Cylinder 4 misfire',
    P0325: 'Knock sensor 1 circuit (bank 1)', P0327: 'Knock sensor 1 circuit low', P0328: 'Knock sensor 1 circuit high',
    P0335: 'Crankshaft position sensor A circuit', P0336: 'Crankshaft position sensor range/performance',
    P0340: 'Camshaft position sensor circuit (bank 1)', P0341: 'Camshaft position sensor range/performance',
    P0351: 'Ignition coil A circuit', P0352: 'Ignition coil B circuit', P0353: 'Ignition coil C circuit', P0354: 'Ignition coil D circuit',
    P0400: 'EGR flow', P0401: 'EGR flow insufficient', P0402: 'EGR flow excessive', P0403: 'EGR circuit',
    P0420: 'Catalyst efficiency below threshold (bank 1)', P0430: 'Catalyst efficiency below threshold (bank 2)',
    P0440: 'Evaporative emission system', P0441: 'EVAP incorrect purge flow', P0442: 'EVAP small leak detected',
    P0443: 'EVAP purge control valve circuit', P0446: 'EVAP vent control circuit', P0455: 'EVAP large leak detected',
    P0456: 'EVAP very small leak detected',
    P0500: 'Vehicle speed sensor', P0501: 'Vehicle speed sensor range/performance',
    P0505: 'Idle control system', P0506: 'Idle speed lower than expected', P0507: 'Idle speed higher than expected',
    P0562: 'System voltage low', P0563: 'System voltage high', P0571: 'Brake switch circuit',
    P0600: 'Serial communication link', P0601: 'ECM memory checksum error', P0606: 'ECM processor fault',
    P0607: 'Control module performance', P0620: 'Generator control circuit', P0630: 'VIN not programmed / mismatch',
    P0700: 'Transmission control system', P0705: 'Transmission range sensor circuit',
    P2096: 'Post-catalyst fuel trim too lean (bank 1)', P2097: 'Post-catalyst fuel trim too rich (bank 1)',
    P2101: 'Throttle actuator control motor circuit', P2106: 'Throttle actuator control system forced limited power',
    P2135: 'Throttle/pedal position sensor A/B correlation', P2138: 'Pedal position sensor D/E correlation',
    P2187: 'System too lean at idle (bank 1)', P2188: 'System too rich at idle (bank 1)',
    P2196: 'O2 sensor signal biased/stuck rich B1S1', P2195: 'O2 sensor signal biased/stuck lean B1S1',
    P2270: 'O2 sensor signal stuck lean B1S2', P2271: 'O2 sensor signal stuck rich B1S2',
    U0001: 'High-speed CAN communication bus', U0100: 'Lost communication with ECM/PCM',
    U0121: 'Lost communication with ABS control module', U0155: 'Lost communication with instrument cluster',
    C0035: 'Left front wheel speed sensor circuit', C0040: 'Right front wheel speed sensor circuit',
    C0045: 'Left rear wheel speed sensor circuit', C0050: 'Right rear wheel speed sensor circuit',
  };

  OBD.decodeDtc = decodeDtc;
  OBD.dtcDescription = function (code) {
    if (DESC[code]) return DESC[code];
    if (code[0] === 'P' && (code[1] === '1' || code[1] === '3')) return 'Manufacturer-specific code - look up in the Suzuki service manual';
    if (code[0] === 'P') return 'Generic powertrain code (see SAE J2012)';
    if (code[0] === 'C') return 'Chassis code (ABS / brakes / suspension)';
    if (code[0] === 'B') return 'Body code (airbag / SRS / comfort)';
    return 'Network / communication code';
  };

  if (typeof module !== 'undefined') module.exports = OBD;
})(typeof window !== 'undefined' ? window : globalThis);
