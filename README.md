# Daily Milk Record & Bill

A lightweight single-user web app for tracking daily morning and evening milk deliveries, live `Rate/L` bill calculations, handwritten photo scanning, and WhatsApp bill sharing.

## Features

- **Live `Rate/L` Calculation:** Editing the rate per liter (default `₹30.00`) immediately updates every row's Amount, Running Total, and Grand Total.
- **Ledger Table:** Tracks `Day`, `Morning (L)`, `Evening (L)`, `Total (L)`, `Amount (₹)`, and cumulative `Running Total (₹)`. Tap any row to edit or delete.
- **Photo Scan & Review:**
  - **AI Handwriting Scan (Gemini Vision):** Reads cursive milk notebooks (including dash-decimals like `9 - 2`) with **Full / Left Page (1–15) / Right Page (16–30)** cropping and **Rotate 90°**.
  - **Photo + Fast Manual Entry:** Pins the notebook photo above an editable Days `1–15` grid with `Enter`-key auto-advance.
- **WhatsApp Bill Share:** Formats a clean summary with daily breakdown and grand totals, ready for WhatsApp (`wa.me`) or clipboard copy.
- **Local Storage & Multiple Notebooks:** Persists all notebooks and rates in `localStorage`, supports 15-day and 30-day sheets, and includes JSON backup export.

## Commands

```bash
npm install
npm run dev      # Start local web server
npm test         # Run unit tests
npm run build    # Build static web bundle into dist/
```

## Optional `.env.local` for Single-User Local Setup

Copy `.env.example` to `.env.local` and set `VITE_GEMINI_API_KEY=AIza...` if running locally without entering your key in the browser UI.
