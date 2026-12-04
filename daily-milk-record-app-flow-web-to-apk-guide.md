# Daily Milk Record & Bill — App Flow & Web-to-APK Guide

This guide outlines the app flow for tracking a 15-day (or full-month) milk notebook on a single phone—combining **camera photo scan**, **form entry**, **editable ledger table**, **money per liter (`Rate/L`)**, and **live calculations**—and explains how to build the **web app first** and convert it into an **Android APK**.

---

## 1. End-to-End App Flow

```text
[Daily Milk Record & Bill (Main Screen)]
  ├── Rate/L Input (e.g., ₹30.00) ──► Instantly updates every row's Amount, Running Total & Grand Total
  ├── "Scan Photo" Button ──► Camera / Gallery ──► Row Reader ──► Review & Fix Rows ──► Apply to Table
  ├── "Add / Edit Form" ──► Day/Date, Morning (L), Evening (L) ──► Save ──► Updates Table & Totals
  ├── Tap Any Table Row ──► Opens Edit Form for that Day ──► Fix / Delete ──► Recalculates Table
  └── "Share Bill via WhatsApp" ──► Formats Summary & Grand Total ──► Opens WhatsApp
```

---

## 2. Screen & Feature Breakdown

### A. Main Ledger & Bill Screen

* **Rate/L Control:** Editable rate per liter (defaulting to `₹30.00` or the last saved value). Changing it immediately recalculates the entire table.
* **Ledger Table Columns:**
  * **Day** (e.g., `1` to `15`)
  * **Morning (L)**
  * **Evening (L)**
  * **Total (L):** $\text{Morning (L)} + \text{Evening (L)}$
  * **Amount (₹):** $\text{Total (L)} \times \text{Rate/L}$
  * **Running Total (₹):** Cumulative sum of **Amount** from Day 1 down to the current row.
* **Grand Summary:** Displays **Grand Total Liters** and **Grand Total Amount** at the bottom, alongside a **Share Bill via WhatsApp** button.

### B. Photo Scan & Verification Flow

1. **Capture or Choose Photo:** Open the camera or pick a photo of the handwritten notebook page.
2. **Extract Rows:** Read the `Day`, `Morning (L)`, and `Evening (L)` values row by row.
3. **Review & Confirm:** Let the user inspect and tap-edit any extracted cell (especially helpful for handwritten decimals or crossed-out digits) before writing into the ledger table.

### C. Entry & Edit Form Flow

* **Add or Edit:** Open a clean form from an **Add Entry** button or by tapping any row in the table.
* **Fields:** `Day` (or Date), `Morning (Liters)`, and `Evening (Liters)` using decimal numeric inputs.
* **Save / Delete:** Saving or deleting a row immediately recalculates **Total (L)**, **Amount**, **Running Total**, and the **Grand Total**.

---

## 3. Phase 1: Build & Test the Web App First

1. **Create the Web App:** Build the interface (`Rate/L` field, ledger table with running totals, add/edit form, photo upload/scan + review step, and WhatsApp share formatter).
2. **Save Data Locally:** Store records and `Rate/L` locally on the device (`localStorage` or IndexedDB) so it works without needing a constant internet connection.
3. **Test on a Phone Browser:** Open the page on an Android phone to check button sizes, numeric keypads, photo selection, and math accuracy (such as `225.1 L` at `₹30/L` = `₹6,753.00`).
4. **Host Over HTTPS:** Deploy your web files to a free HTTPS host (such as Vercel, Netlify, or GitHub Pages) and add a Web App Manifest (`manifest.json`).

---

## 4. Phase 2: Convert the Web App into an Android APK

### Option A: PWABuilder (From Your Live HTTPS Web App)

1. Ensure your hosted web app is reachable over **HTTPS** and includes a valid Web App Manifest.
2. Open **PWABuilder**, enter your live web app URL, and generate the Android package.
3. Download the package/APK, store your signing credentials safely, and install the APK on your father's phone.

### Option B: Capacitor + Android Studio (Local APK Build)

1. Place your web files in your web/build folder and initialize Capacitor:

   ```bash
   npm install @capacitor/core @capacitor/cli @capacitor/android
   npx cap init
   npx cap add android
   ```
2. Sync your web files into the Android project and open it in **Android Studio**:

   ```bash
   npx cap copy android
   npx cap open android
   ```
3. In Android Studio, select **Build $\rightarrow$ Build Bundle(s) / APK(s) $\rightarrow$ Build APK(s)** to generate the `.apk` file, then copy it to your phone and install it (allowing "Install unknown apps" if prompted).