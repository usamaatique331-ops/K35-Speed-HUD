# Swift Sport OBD

Two builds from one codebase: **Phone** (`SwiftSportOBD-Phone.apk`) and **Tablet / car head unit** (`SwiftSportOBD-Tablet.apk`: landscape, side navigation, large gauges; installs alongside the phone app). Needs Android 5.0+ and a WebView of Chrome 55 or newer.

Dark-mode OBD-II dashboard for Android. Talks to any ELM327-compatible adapter over **classic Bluetooth (SPP)** or **Wi-Fi (TCP, default 192.168.0.10:35000)**.

## Get the APK

**Option A – GitHub (no tools to install):** create a new GitHub repo, upload this folder's contents, open *Actions > Build APK > Run workflow*. Download `SwiftSportOBD-apks` from the finished run, unzip, copy the APK you want to the phone and open it (allow "install unknown apps").

**Option B – Android Studio:** *File > Open* this folder, let Gradle sync, then *Build > Build APK(s)*. Pick the build variant (phoneDebug / tabletDebug) in *Build Variants*; outputs are under `app/build/outputs/apk/<flavor>/debug/`.

**Option C – command line** (JDK 17 + Android SDK 34 + Gradle 8.9): `gradle assembleDebug`.

## Using it
1. Plug the adapter in, ignition ON (engine running gives the most data).
2. Bluetooth: pair the adapter in Android settings first (PIN 1234 / 0000), then *Choose paired adapter*. Wi-Fi: join the adapter's Wi-Fi, then *Connect over Wi-Fi*.
3. *Try demo mode* runs a simulated car, no hardware needed.

## Tablet cockpit
The tablet build (or any screen wider than 900 px in landscape) opens on **Speed & RPM** (live RPM and speed dials). One top tab bar holds everything: Speed & RPM, Boost & Oil, G-Force, Fuel & Eco, Thermal, Chassis, Lap Timer, then the regular OBD-II screens Live Data, Fuel & Emissions, Diagnose, Vehicle Info and Settings. There is no side bar; you can also use the bottom arrows or swipe between the dial screens.
Oil pressure, transmission temp, brake pressure, steering and gear are not standard OBD-II: they show N/A until you add a custom PID with a *Cockpit slot* (Settings > Custom PIDs). Lateral G uses the tablet's motion sensor (tap ZERO when level); longitudinal G is calculated from OBD speed. Fuel economy is estimated from MAF + speed. Set your tank size in Settings for the range estimate.

## Dash views (phone)
Swipe (or use the arrows) on the Dash tab to switch between views: Cluster, Boost, Fuel & air, Driving. Tap *Edit* to choose up to 8 gauges per view, rename, add or delete views.

## What is covered
Live: RPM, load, throttle, coolant / intake / ambient / oil temp, MAF, MAP, barometric, boost (MAP - baro), timing advance, fuel trims, O2 voltages, AFR/lambda, fuel rail pressure, fuel level, catalyst temps, EGR, battery voltage, speed, distance since clear / with MIL.
Diagnostics: MIL state, stored / pending / permanent DTCs with descriptions, freeze frame, clear codes, readiness monitors, VIN / ECU name / calibration ID, share report.

**Not part of generic OBD-II** (shown as N/A): knock retard, ABS wheel speeds, brake pressure, SRS/airbag, transmission temp / gear / lock-up, TPMS, hybrid HV battery. These sit on other modules with Suzuki-specific requests. Add them in *Settings > Custom PIDs* (header, request, reply prefix, formula) once you know the request for your ECU. Sensors the ECU does not report are shown as N/A automatically.

## Layout
- `app/src/main/assets/www/` – the whole UI + protocol layer (HTML/CSS/JS)
- `app/src/main/java/.../ObdBridge.java` – Bluetooth/Wi-Fi socket bridge
- `tests/test_protocol.js` – `node tests/test_protocol.js` runs the ELM327/PID/DTC logic against a simulated ECU
- `app/src/main/assets/www/img/logo.svg` – the "Swift Sport" wordmark; replace with your own logo file if you like

Bluetooth Low Energy-only adapters (some OBDLink CX / Vgate iCar Pro BLE) are not supported; use a classic-Bluetooth or Wi-Fi ELM327.
