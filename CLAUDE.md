# Rytm — nauka z kursów SuperMemo UX i Profesora Henry'ego w Chrome

Aplikacja przeglądarkowa (jeden plik HTML, działa z dysku przez `file://`) do nauki słownictwa z kursów, które właściciel ma na dysku:
- kursy **SuperMemo UX** (archiwa `course.smpak` + `course.smdif`, `smdif2`, `smdif3` + folder `override`),
- **Profesor Henry 6.0 Słownictwo** i starszy **Profesor Henry 5.0 Idioms & Phrasal Verbs** (Edgard).

Pliki kursów są tylko czytane. Postępy Rytm zapisuje w jednym pliku `rytm-postepy.json` w folderze wskazanym przez użytkownika, a kopię trzyma w IndexedDB.

## Użytkownik i wymagania
- Pisz po polsku. Interfejs i komunikaty po polsku, zwięźle i konkretnie.
- Używa Chrome na komputerze (Windows i Mac). **Nie testuj widoku telefonu.** Firefox nie obsługuje File System Access API, Chrome/Edge tak.
- Ma być estetycznie, oryginalnie (nie „jak z AI”), lekko i szybko. Układ wzorowany na SuperMemo UX, ale z własną grafiką.
- Nie kopiuj grafiki ani kodu SuperMemo. Tła kategorii pochodzą z plików kursów użytkownika i są wyświetlane delikatnie (z możliwością wyłączenia).
- Treść kursów jest objęta prawami autorskimi (SuperMemo World, Edgard). **Nigdy nie dodawaj plików kursów, baz SuperMemo (`*.dat`), plików Henry'ego ani `rytm-postepy.json` do repozytorium.** Tylko kod.

## Budowanie i testy
- `node build.mjs` → `dist/rytm.html` (moduły z `src/` składane do jednego pliku, każdy we własnym zakresie; CSS i JS wklejane w `src/index.html`).
- Kolejność modułów jest w `build.mjs`. Nowy moduł dopisz do tablicy `order`.
- Testy w `tests/` to skrypty node/playwright z czasu tworzenia. Mają ścieżki do plików testowych (`/mnt/user-data/uploads/...`), które w nowym środowisku trzeba podmienić na własne kopie danych.
- Test w Chrome: playwright z `executable_path='/usr/bin/google-chrome'`. Init script usuwa `showDirectoryPicker`/`showOpenFilePicker`, żeby wymusić zapasowe `<input webkitdirectory>` (wybór folderu przez `expect_file_chooser`).

## Moduły (`src/`)
- `smarch.js` — czytnik archiwów `-SMArch-` (v1 i v2), czyta przez `Blob.slice`, rozpakowuje `DecompressionStream('deflate-raw')`.
- `sqlite.js` — minimalny czytnik SQLite (tylko odczyt tabel), bez bibliotek.
- `smdb.js` — odczyt bazy SuperMemo UX `Repetitions.dat`: Items, Courses, Subtypes, Notes (RTF → tekst, cp1250), LearnStats.
- `course.js` — kursy SuperMemo: wyszukiwanie w folderze, warstwy smpak → smdif* → override, spis treści z `course.xml`, media `media/NNNNN{q|a}.{mp3|media}`, tła `images/NNNNN_{1024|0720|0512}.png`.
- `henry.js` — Profesor Henry (patrz niżej). `HenryCourse` ma ten sam interfejs co `Course` i generuje strony w formacie XML SuperMemo.
- `render.js` — zamiana strony XML SuperMemo na widok: wpisywanie (`spellpad`), lista (`droplist`), wybór (`radio`), układanie liter (`ordering-list`), strony bez sprawdzania.
- `check.js` — sprawdzanie odpowiedzi: warianty `a|b`, części opcjonalne `brace(s)` i `(to go)`, pisownia BrE/AmE, spacja/łącznik, rodzajnik/„to”, literówki (Damerau-Levenshtein; 1 błąd, od 10 liter 2), brak polskich znaków, synonimy z podpowiedzi.
- `sched.js` — „Jak w SuperMemo UX” (SM-8 z macierzą z bazy), FSRS-5 (domyślne parametry) i SM-2. Oceny: 1 Nie wiem, 2 Prawie, 3 Wiem.
- `progress.js` — `CourseProgress` (strony, plan dnia, utrwalenia, Moja lista, historia, import z SM i Henry'ego) i `Progress` (zapis do jednego pliku + IndexedDB, migracja ze starych plików `rytm-<guid>.json`).
- `store.js` — IndexedDB (uchwyty folderów), localStorage (preferencje `rytm.*`).
- `app.js` — interfejs: plan nauki, spis treści, panel powtórki, strona, oceny, „Na dzisiaj masz zaplanowane”, Terminarz, Moja lista, wyszukiwarka w górnym pasku (Ctrl+K), notatki, ustawienia, wielkość elementów, tryb pełnoekranowy (F11).

## Zachowanie nauki
- Kolejność dnia: powtórki → Moja lista (poza limitem nowych) → nowy materiał (dzienny limit na kurs) → utrwalenia (strony z oceną < Wiem; tylko Nie wiem/Wiem; nie zmieniają terminów).
- Kliknięcie etapu w planie „blokuje” ten etap, aż się skończy (`S.lock`).
- W kursach SuperMemo liczą się tylko rodzaje ćwiczeń włączone w SM (tabela Subtypes; np. Advanced: 2 „Uzupełnij zdanie” i 6 „Wysłuchaj i wpisz”). „Przerobiono %” = strony z postępem / strony włączonych rodzajów (zgadza się z SM: Advanced 41,8%, Idioms 75,0%, Matura 98,9%).
- Algorytm wybierany osobno dla kursów SuperMemo i Henry'ego (`algoSM`: smux/fsrs/sm2, `algoHenry`: fsrs/sm2). Nowe słowa można ograniczyć do zestawu (np. CAE) na ekranie „Na dziś”. Podczas nauki duża kartka, panel boczny schowany (☰). Literówka liczona jako Prawie/Wiem/błąd (ustawienie `typo`).
- Konwersję (SM i Henry) można powtarzać; jeśli w Rytmie są oceny od ostatniej konwersji, aplikacja pyta przed nadpisaniem. Notatki dopisane w Rytmie zostają.

## Formaty danych — ustalenia
### SuperMemo UX
- `Repetitions.dat` = SQLite. Dni liczone od 1970-01-01. `NextRepetition − LastRepetition = NewInterval`.
- Status: 0 nowa, 1 w nauce, 2 czeka na utrwalenie dziś, 3 „Trwale pamiętam” (Ctrl+D). Strona = `PageNum` = id elementu w `course.xml` (`itemNNNNN.xml`).
- Grades: 5 ostatnich ocen jako półbajty (0/3/5), najnowsza w najniższym.
- Obserwacje algorytmu UX (to NIE jest SM-2): Wiem ≈ ×1,2–1,25 dla długich odstępów, ×1,3–1,5 dla krótkich; Prawie ≈ jak Wiem (+ utrwalenie); Nie wiem → 2 dni, potem 3–4. AFactor skacze po „Prawie”, ale nie przyspiesza wzrostu.
- Tła: w `<gfx-1 id="N">` strony; plik `images/NNNNN_1024.png`.

### Profesor Henry
- 6.0: bazy `db/<baza>/b_sb_u*.txtde` (słówka), `b_zd_u*.txtde` (zdania z `<luką>`): UTF-16LE z BOM, każdy znak +5. Własne słówka `sbusr_u.txt` (UTF-16, id 14xxxx). Kategorie `gt_s.txt` (cp1250). Nagrania `bsslow3/D_xx/dd_xxx/NNNNN.ogg` (słówka i zdania).
- 5.0: `db/phv_id/b_sb_50s.txt` / `b_sb_50z.txt`: od bajtu 11 pary bajtów (+0x14, +0x31) nad tekstem cp1250; starszy bajt 0x30 oznacza, że następny znak zapisano bez przesunięcia (litery od 0xEC). Nagrań na dysku brak (były na CD).
- Rekord: `kat id typ treść = pl = … = audioId = … = komentarz = rodzaj`. Klucz w postępach = `id % 100000`.
- Postępy: folder profilu (np. `1/`), plik `<baza>.p`. 6.0: 72 B/rekord, int32 id @0, double pierwsza nauka @8, double ostatnia powtórka @16 (TDateTime, dzień 25569 = 1970-01-01), int32 powtórki @24, odstęp w dniach @28, poprzedni odstęp @32, double łatwość @40; bajty 48–53 równe 2 = słowo znane/pominięte (nie powtarzać). 5.0: 64 B, te same pola od @4 (łatwość @32). Termin = ostatnia powtórka + odstęp (sprawdzone: 0 zaległych po sesji).
- Bazy: `eng60_12` (tom 1–2), `eng60_34` (1–4, aktualnie używana), `phv_id` (idiomy i phrasal verbs).

## Algorytm SuperMemo UX (ustalone 12.12.2026 na sesji 278 ocen)
- To SM-8, nie SM-2. `Courses.OptRec` = .NET BinaryFormatter `SMW.data.learn.course.OptimizationRecord`: `OFM`, `RFM`, `Cases` (UInt16[20,20], ×1000), `DFM`, `Ret`, `FirstGradeGraph`, `FIGradeGraph`. Czytnik: `readOptRec` w `smdb.js`.
- `OFM[wiersz][kolumna]`: wiersz = A-Factor 1,2…6,9 co 0,3 (`floor`), kolumna = `RepetitionsCategory` 0…19; kolumna 1 = sam A-Factor; kolumna 0 = pierwszy odstęp po zapomnieniu, wiersz = liczba zapomnień (`Lapses`, max 19).
- Wiem: nowy odstęp ≈ faktyczny odstęp × OF[A][kategoria+1] (druga powtórka po zapomnieniu: kolumna 2), plus losowy rozrzut SuperMemo ok. −10…+17%. `UFactor` = nowy/poprzedni odstęp. Nie wiem: OF[Lapses][0] (1–3 dni), `Repetitions` od 1.
- Tryb `smux` w `sched.js` („Jak w SuperMemo UX”, domyślny dla kursów SM). Zgodność (`node tests/smux-replay.mjs rytm-analiza.json`): Wiem 81% w ±10%/±1 dnia, Nie wiem 81% ten sam dzień i 100% ±1 dnia (FSRS: 31% i 90%).
- Niepewne: dokładna zmiana A-Factora i kategorii (przybliżone: A×0,975 po Wiem, kategoria +1), Prawie (tylko 3 przypadki).
- Filtr kursu: `<define-subset id name>` w course.xml i atrybut `subsets` słów/stron; w bazie `Courses.FilterId` (zestaw), `FilterMode` (1 = tylko ten zestaw; 0 = niejasne), `Subsets`, `ItemSubsets`. `MenuOrder` = kolejność kursów w menu. `Items.QueueOrder` ≈ kolejność stron w kursie (nowy materiał idzie po kolei).
- Kolejności powtórek w ciągu dnia baza nie zapisuje.
- Narzędzie: Ustawienia → „Porównaj dwie bazy i zapisz plik” (`diffDbs`, `courseOutline`) robi mały `rytm-analiza.json` (zmiany, macierze OptRec w base64, zarys kursów). Pliku nie dodawać do repozytorium.

## Następny etap
- Kolejne sesje: nowe pary baz → `tests/smux-replay.mjs`, dopracować zmianę A-Factora, kategorii i ocenę Prawie.
- Ustalić z użytkownikiem kolejność powtórek w SuperMemo (obserwacja sesji) i znaczenie `FilterMode` 0 w Advanced.

## Zasady
- Nie wpisuj haseł, kluczy ani danych logowania. Nie usuwaj plików użytkownika bez wyraźnej zgody (Rytm pyta o usunięcie starych plików postępów).
- Pliki SuperMemo i Henry'ego tylko do odczytu. Testy na kopiach baz, nigdy na oryginale w profilu SuperMemo bez zgody.
