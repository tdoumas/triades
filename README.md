# Τριάδες — Tile Trio (PWA)

Πρωτότυπο παιχνίδι ταιριάσματος τριών πλακιδίων (triple-tile matching), στα ελληνικά.
Φτιαγμένο **PWA-first**: παίζεται από σύνδεσμο, εγκαθίσταται στην αρχική οθόνη,
λειτουργεί **offline** μετά την πρώτη φόρτωση και μπορεί αργότερα να πακεταριστεί
ως Android APK/AAB με Capacitor χωρίς ξαναγράψιμο.

Δεν περιέχει λογαριασμούς, διαφημίσεις, analytics ή εξωτερικές δικτυακές εξαρτήσεις.
Η πρόοδος και οι ρυθμίσεις αποθηκεύονται τοπικά (`localStorage`) σε κάθε συσκευή ξεχωριστά.

## Θέματα και ήχος

Διατίθενται τρία πρωτότυπα θέματα εμφάνισης:

- **Κλασικό** — φρούτα, γλυκά, ζώα και φύση.
- **Σχολή Μαγείας** — μαγικά αντικείμενα και πλάσματα σε βαθύ μπλε, μπορντό και χρυσό.
- **Μαγικό Δάσος** — ζώα και στοιχεία της φύσης σε πράσινο, τιρκουάζ και κοραλλί.

Η επιλογή θέματος εφαρμόζεται αμέσως, αποθηκεύεται στη συσκευή και δεν μηδενίζει
την τρέχουσα πίστα, το σκορ ή τον χρόνο. Τα ηχητικά εφέ παράγονται τοπικά με
WebAudio, προσαρμόζονται στο επιλεγμένο θέμα και μπορούν να απενεργοποιηθούν
από το κουμπί ήχου.

## Τεχνολογία

- **TypeScript + Vite**, HTML/CSS, χωρίς backend και χωρίς game engine.
- Η λογική του παιχνιδιού (`src/game/`) είναι πλήρως χωρισμένη από το DOM/UI,
  ώστε να επαναχρησιμοποιηθεί αυτούσια μέσα στο Capacitor.
- **PWA** με `vite-plugin-pwa` (Workbox): manifest, εικονίδια (συμπεριλαμβανομένου
  maskable), service worker με precache όλων των αρχείων, ειδοποίηση ενημέρωσης
  και install prompt όπου υποστηρίζεται.
- Τα επίπεδα δημιουργούνται ντετερμινιστικά (seeded RNG) και είναι **εγγυημένα
  επιλύσιμα**: τα σύμβολα ανατίθενται κατά μήκος μιας έγκυρης σειράς αφαίρεσης
  με ακολουθία που δεν γεμίζει ποτέ τον δίσκο των 7 θέσεων.
- Ήχοι παραγόμενοι με WebAudio (χωρίς αρχεία ήχου), με διαφορετικό ηχητικό προφίλ ανά θέμα και προαιρετική δόνηση.

## Ανάπτυξη

Απαιτεί Node.js 18+.

```bash
npm install
npm run dev        # τοπική ανάπτυξη (http://localhost:5173)
npm test           # αυτοματοποιημένες δοκιμές λογικής (Vitest)
npm run typecheck  # έλεγχος TypeScript
npm run build      # production build στο dist/
npm run preview    # τοπική προεπισκόπηση του production build
```

> Σημείωση: το service worker είναι απενεργοποιημένο στο `npm run dev`.
> Για δοκιμή offline/εγκατάστασης χρησιμοποίησε `npm run build && npm run preview`.

## Δημοσίευση

Το παιχνίδι χρειάζεται φιλοξενία σε **HTTPS** (απαραίτητο για PWA/offline).
Το build χρησιμοποιεί σχετικές διαδρομές (`base: './'`), οπότε δουλεύει και σε
root domain και σε subpath (π.χ. `https://example.com/tile-trio/`).

1. `npm run build`
2. Ανέβασε **όλα τα περιεχόμενα** του φακέλου `dist/` σε οποιαδήποτε static
   hosting υπηρεσία ή web server, π.χ.:
   - GitHub Pages / GitLab Pages
   - Cloudflare Pages / Netlify / Vercel (static)
   - Web server (nginx/Apache/IIS) με HTTPS
3. Μοιράσου τον σύνδεσμο. Δεν χρειάζεται εγκατάσταση για να παίξει κανείς —
   ανοίγει κατευθείαν στον browser του κινητού.

Κάθε φορά που δημοσιεύεται νέα έκδοση, οι χρήστες βλέπουν ειδοποίηση
«Υπάρχει νέα έκδοση» και ανανεώνουν με ένα πάτημα.

### GitHub Pages

Το repository περιλαμβάνει workflow στο
`.github/workflows/deploy-pages.yml`. Σε κάθε push στο `main` τρέχει tests,
κάνει build και δημοσιεύει το `dist/` στο GitHub Pages. Την πρώτη φορά πρέπει
να ενεργοποιηθεί στο GitHub: **Settings → Pages → Build and deployment →
Source: GitHub Actions**.

Τα PNG εικονίδια φυλάσσονται επίσης ως base64 κείμενο στο `assets/icons/`,
ώστε το αρχικό ανέβασμα να μπορεί να γίνει ως text snapshot· το workflow τα
επαναφέρει στο `public/icons/` πριν από το build.

### Εγκατάσταση σε κινητό

- **Android (Chrome):** άνοιξε τον σύνδεσμο → πάτα **«⬇️ Εγκατάσταση»** μέσα στο
  παιχνίδι (ή μενού ⋮ → «Εγκατάσταση εφαρμογής»). Εμφανίζεται εικονίδιο στην
  αρχική οθόνη και ανοίγει σαν κανονική εφαρμογή, σε πλήρη οθόνη.
- **iPhone/iPad (Safari):** άνοιξε τον σύνδεσμο → **Κοινή χρήση** →
  **«Προσθήκη στην αφετηρία»**. (Στο iOS η εγκατάσταση γίνεται μόνο μέσω Safari.)

### Offline συμπεριφορά

Μετά την πρώτη επιτυχημένη φόρτωση, όλα τα αρχεία του παιχνιδιού είναι
αποθηκευμένα στη συσκευή (service worker precache) και το παιχνίδι παίζεται
πλήρως offline. Η πρόοδος (επίπεδο, ρεκόρ, ρυθμίσεις) μένει τοπικά σε κάθε
συσκευή και δεν συγχρονίζεται μεταξύ συσκευών.

## Μελλοντική μετατροπή σε Android APK/AAB (Capacitor)

Η δομή είναι ήδη έτοιμη: υπάρχει `capacitor.config.json` με `webDir: "dist"`.
Για μετατροπή σε εφαρμογή:

### Προαπαιτούμενα

- Node.js 18+
- **Android Studio** (περιλαμβάνει Android SDK) και **JDK 17**
- Για Play Store: λογαριασμός Google Play Developer (εφάπαξ κόστος εγγραφής)
  και κλειδί υπογραφής (keystore), αποθηκευμένο με ασφάλεια

### Βήματα

```bash
npm install @capacitor/core @capacitor/cli
npm run build
npx cap add android     # δημιουργεί τον φάκελο android/ (μία φορά)
npx cap sync            # αντιγράφει το dist/ στο Android project
npx cap open android    # ανοίγει το Android Studio
```

Σε κάθε επόμενη αλλαγή του παιχνιδιού: `npm run build && npx cap sync`.

### Παραγωγή APK (δοκιμή / απευθείας εγκατάσταση)

Από το Android Studio: **Build → Build App Bundle(s) / APK(s) → Build APK(s)**,
ή από τερματικό:

```bash
cd android
./gradlew assembleDebug     # debug APK για δοκιμές
./gradlew assembleRelease   # release APK (χρειάζεται υπογραφή, βλ. παρακάτω)
```

Το APK βρίσκεται στο `android/app/build/outputs/apk/`.
Σημείωση: APK εκτός Play Store απαιτεί χειροκίνητη εγκατάσταση με
προειδοποιήσεις ασφαλείας σε κάθε κινητό.

### Παραγωγή AAB (Google Play Store)

1. Δημιουργία keystore (μία φορά) και ρύθμιση της υπογραφής στο
   `android/app/build.gradle` (`signingConfigs`), χωρίς να ανεβάσεις ποτέ
   το keystore ή τους κωδικούς σε δημόσιο repository.
2. ```bash
   cd android
   ./gradlew bundleRelease
   ```
   Το AAB βρίσκεται στο `android/app/build/outputs/bundle/release/`.
3. Ανέβασμα στο Google Play Console.

Πριν την πρώτη κυκλοφορία, μπορεί να αλλάξει το `appId` (`gr.tile.trio`)
στο `capacitor.config.json` — μετά τη δημοσίευση στο Play Store δεν αλλάζει.
Επίσης θα χρειαστούν εικονίδια/splash για Android (μπορούν να παραχθούν από
το `public/icons/icon-512.png` με το `@capacitor/assets`).

## Δομή project

```
src/
  game/
    engine.ts       # καθαρή λογική: επίπεδα, ελεύθερα πλακίδια, δίσκος, boosters
    engine.test.ts  # δοκιμές λογικής
    symbols.ts      # σύμβολα πλακιδίων (emoji + ελληνικά ονόματα)
    rng.ts          # seeded RNG
  main.ts           # UI, επιλογή θέματος, PWA install/update, χειρισμός παιχνιδιού
  themes.ts         # ορισμοί θεμάτων, παλέτες και σύνολα συμβόλων
  style.css         # εμφάνιση ανά θέμα (mobile-first, safe-area, animations)
  storage.ts        # πρόοδος/ρυθμίσεις/θέμα σε localStorage
  audio.ts          # παραγόμενοι ήχοι ανά θέμα + δόνηση
public/icons/       # εικονίδια PWA (192/512/maskable/apple-touch)
capacitor.config.json
```
