# Daily Milk Record & Bill

A mobile-first web app & Progressive Web App (PWA) for tracking a 15-day or full-month milk notebook, built according to [daily-milk-record-app-flow-web-to-apk-guide.md](./daily-milk-record-app-flow-web-to-apk-guide.md).

## Features

- **Live `Rate/L` Calculation:** Editing the rate per liter (default `₹30.00`) immediately updates every row's Amount, Running Total, and Grand Total.
- **Ledger Table:** Tracks `Day`, `Morning (L)`, `Evening (L)`, `Total (L)`, `Amount (₹)`, and cumulative `Running Total (₹)`. Tap any row to edit or delete.
- **Photo Scan & Review:** Capture from camera or pick from gallery, run on-device OCR row extraction, visually compare against a zoomable photo preview, tap-edit any digits, and merge or replace into the ledger.
- **WhatsApp Bill Share:** Formats a clean summary with daily breakdown and grand totals, ready for WhatsApp (`wa.me`) or clipboard copy.
- **Offline Storage & Multiple Notebooks:** Persists all notebooks and rates in `localStorage`, supports 15-day and 30-day sheets, and includes a Web App Manifest + Service Worker.

## Commands

```bash
npm install
npm run dev      # Start local dev server
npm test         # Run unit tests
npm run build    # Build production static bundle into dist/
```

## Phase 2: Android APK Conversion

The Capacitor Android project is already initialized under `android/` and synced with `dist/`:

- **Option A (Android Studio — Local APK):**
  ```bash
  npm run cap:sync   # Rebuilds dist/ and syncs into android/
  npm run cap:open   # Opens android/ in Android Studio
  ```
  Then in Android Studio: **Build → Build Bundle(s) / APK(s) → Build APK(s)** (or run `npm run apk:debug` once the Android SDK / `ANDROID_HOME` is installed).
- **Option B (GitHub Actions Cloud APK):** Push to GitHub and run the **Build Android APK** workflow (`.github/workflows/build-apk.yml`) to download `app-debug.apk` without installing Android Studio locally.
- **Option C (PWABuilder):** Deploy `dist/` to an HTTPS host (Vercel, Netlify, GitHub Pages) and pass the live URL into PWABuilder to generate an Android APK.
