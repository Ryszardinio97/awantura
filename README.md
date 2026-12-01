# Awantura o kasę – aktywność na Discordzie

Gra uruchamiana w oknie aktywności na kanale głosowym. Gracze licytują, wpisując kwotę.
Prowadzący ma własny panel: losuje kategorię, otwiera i zamyka licytację, pokazuje pytanie
i ocenia odpowiedź.

## Jak to działa

```
Discord (okno aktywności) ──► tunel Cloudflare ──► Twój komputer
                                                   ├─ strona gry (client/)
                                                   └─ serwer gry (server/) – trzyma kasę, pulę, licytację
```

Serwer jest jedynym „sędzią”: sprawdza każdą ofertę i rozsyła wszystkim aktualny stan.
Stan zapisuje się w `data/games.json`, więc restart serwera w trakcie gry nie zeruje kasy.

## Zasady (domyślne, do zmiany w `server/game.js` → `CONFIG`)

- Drużyny: Niebiescy, Zieloni, Żółci oraz **Mistrzowie (czarni)**. Każda zaczyna z **10 000 zł**. Drużyna bez graczy nie gra.
- Gra ma **7 rund**. Przed każdą rundą pojawia się plansza „RUNDA X” z kuleczkami: rozegrane świecą, przyszłe są puste.
- Po zatrzymaniu koła z każdego konta schodzi **200 zł wpisowego**. Widać je w polach licytacji drużyn.
- Licytacja (czat albo przyciski +100 / +1000 / VA BANQUE) przebija najwyższą kwotę. Pieniądze schodzą z konta na bieżąco.
  Gdy licytacja się kończy, wszystkie kwoty z pól licytacji idą do puli.
- Zwycięzca licytacji odpowiada. Za dobrą odpowiedź dostaje pulę, a po złej pula przechodzi dalej.
- Drużyna, której nie stać na wpisowe, **odpada** i znika z tablicy.
- **Po 7. rundzie** drużyna z największą kasą zostaje **Mistrzami** (czarny kolor), a po chwili gra sama zaczyna się od nowa.
  Pozostali zostają w swoich kolorach. Przy remisie Mistrzowie bronią tytułu.

## Uruchamianie jedną komendą

`npm run discord` odpala naraz serwer, stronę i tunel. Adres tunelu znajdziesz w linijkach
`[tunel]` (ten z `trycloudflare.com`).

## Tryby gry

Prowadzący wybiera tryb w swoim panelu (przyciski **🎙️ Głosowy** / **⌨️ Tekstowy**). Tryb da się zmienić między rundami.

**Czat ma dwie zakładki:** 💬 *Ogólny* (widzą wszyscy) i 👥 *Moja drużyna* (widzą tylko gracze tej drużyny, prowadzący też nie).
Licytuje się tylko na czacie ogólnym. Gdy zaczyna się licytacja, gra sama przełącza na *Ogólny*.
Przy nowych wiadomościach w drugiej zakładce pojawia się czerwony licznik.

### 🎙️ Tryb głosowy
- Wszyscy siedzą na ogólnym kanale głosowym i licytują na czacie gry.
- Po pokazaniu pytania prowadzący klika **🔀 Narada drużyn**, a bot przenosi każdego gracza na kanał głosowy jego drużyny.
- **↩️ Wszyscy wracają** przenosi wszystkich (także prowadzącego) z powrotem na kanał ogólny. Lider odpowiada głosem, prowadzący klika Dobrze/Źle.
- **Ważne:** aktywność odpalaj na **kanale tekstowym** (np. `#awantura`), a nie na głosowym.
  Aktywność odpalona na kanale głosowym wyrzuca gracza, gdy ten zmieni kanał.

### ⌨️ Tryb tekstowy
- Nikt nie musi być na voice.
- Po pokazaniu pytania drużyna, która wygrała licytację, sama przełącza się na zakładkę *Moja drużyna* i tam się naradza.
- Odpowiedź wpisuje się z wykrzyknikiem, np. `!Wisła`. Liczy się pierwsza taka odpowiedź. Widzą ją wszyscy, a prowadzący ma ją w panelu i klika Dobrze/Źle.

## Bot do przenoszenia drużyn (tylko tryb głosowy)

1. Na serwerze Discorda utwórz 4 kanały głosowe: ogólny i po jednym dla każdej drużyny.
2. Developer Portal → Twoja aplikacja → **Bot** → **Reset Token**. Skopiuj token do `.env` jako `DISCORD_BOT_TOKEN`.
   **Token jest tak samo tajny jak sekret, nikomu go nie pokazuj.**
3. Developer Portal → **Installation**: w *Guild Install* dodaj zakres (scope) `bot` i uprawnienie **Move Members**.
   Potem otwórz link instalacyjny i jeszcze raz dodaj aplikację na swój serwer, żeby bot dostał uprawnienie.
4. W Discordzie włącz Tryb dewelopera (Ustawienia → Zaawansowane), potem PPM → *Kopiuj ID*:
   - na ikonie serwera → `GUILD_ID`,
   - na kanałach głosowych → `VOICE_MAIN`, `VOICE_BLUE`, `VOICE_GREEN`, `VOICE_YELLOW`.
5. Zrestartuj grę. W terminalu powinno pojawić się `Bot do kanałów głosowych: gotowy.`

Bot przenosi tylko osoby, które w tej chwili są na jakimś kanale głosowym. Pozostałe wypisze na czacie.
Jeśli bot nie przenosi nikogo, sprawdź, czy rola bota ma uprawnienie *Przenoszenie członków* i dostęp do kanałów drużyn.
Discord odtwarza dźwięk przy każdym przeniesieniu. Każdy gracz może go wyłączyć u siebie w Ustawieniach → Powiadomienia → Dźwięki.

## Koło i dźwięki

- **🎲 Losuj kategorię** uruchamia u wszystkich koło, które kręci się 10 s (`CONFIG.spinSec` w `server/game.js`).
  Licytację można zacząć dopiero, gdy koło stanie.
- Dźwięki wrzuć do `client/public/sounds/` (dokładnie te nazwy):

| Plik | Kiedy gra |
|---|---|
| `LOSOWANIE.mp3` | kręcenie kołem |
| `LICYTACJAEND.mp3` | koniec licytacji (przycisk albo koniec czasu) |
| `GOOD1.mp3` / `GOOD2.mp3` | dobra odpowiedź (serwer losuje jeden, wszyscy słyszą ten sam) |
| `TIME.mp3` | pokazanie pytania, czyli czas na odpowiedź |
| `FAIL.mp3` | zła odpowiedź |

Nowy dźwięk przerywa poprzedni (np. GOOD przerywa TIME). Każdy gracz może wyciszyć dźwięki u siebie przyciskiem 🔊 w nagłówku.
Przeglądarka nie pozwala grać dźwięków, zanim ktoś kliknie w okno gry, więc pierwsze kliknięcie je „odblokowuje”.

## Mistrzowie

- Zwycięzcy gry przechodzą do drużyny **Mistrzów**. Gra zapamiętuje ich w `data/champions.json`, więc po restarcie też są Mistrzami.
- Pokonani Mistrzowie wybierają nową drużynę z banera „Dołącz”.
- **Gdy grają Mistrzowie**, z koła znikają kategorie z `CONFIG.champsWheelRemove` (domyślnie Fizyka, Chemia, Gry i Astronomia),
  a pojawiają się pola specjalne, każde raz na grę. Pod koniec gry koło musi w nie trafić.
  - **⬛ Czarna skrzynka:** drużyny licytują skrzynkę w ciemno. Nagroda jest losowana z `CONFIG.blackBox`.
  - **⚔️ 1 na 1:** bez licytacji. Każda drużyna daje 500 zł, a prowadzący dokłada 1000 zł.
    **Lider 👑** każdej drużyny wybiera kandydata. Gdy lider jest offline, wybrać może każdy z drużyny. W trybie Auto po 25 s gra losuje kandydata.
    Wygrywa pierwsza dobra odpowiedź, a kto się pomyli, odpada.
- **Lider 👑** to najdłużej grający gracz w drużynie. Prowadzący może go zmienić w panelu (👥 Drużyny graczy → przycisk 👑).
- Ręczne ustalenie Mistrzów: panel prowadzącego → 👥 Drużyny graczy. Lista Mistrzów da się wyczyścić przyciskiem 🧹.

## Podpowiedź 50/50 – targowanie

Drużyna odpowiadająca klika **💡 Podpowiedź – zapytaj o cenę**. Na czas targowania zegar odpowiedzi stoi.
- **Bez prowadzącego / Auto:** bot proponuje 30–40% puli. Drużyna wpisuje swoją cenę i klika „Proponuję”.
  Bot czasem się zgodzi, a czasem zejdzie z ceny, ale nigdy niżej niż oferta drużyny. Po kilku rundach daje ostatnią ofertę.
- **Z prowadzącym:** w panelu pojawia się pole z sugerowaną ceną. Prowadzący podaje cenę, zgadza się na cenę drużyny albo daje „ostatnią”.
- Zapłacona kwota trafia do puli, a dwie złe odpowiedzi znikają.

## Uruchamianie przez ngrok (stały adres)

Darmowe konto ngrok daje jeden stały adres `twoja-nazwa.ngrok-free.app`, więc URL Mappings ustawiasz tylko raz.

1. Załóż konto na https://ngrok.com i zainstaluj ngrok (`winget install ngrok.ngrok` albo instalator ze strony).
2. Skopiuj authtoken z panelu ngrok (*Your Authtoken*) i wpisz w terminalu: `ngrok config add-authtoken TWÓJ_TOKEN`.
3. W panelu ngrok w zakładce *Domains* sprawdź swój adres, np. `jakas-nazwa.ngrok-free.app`.
4. W Developer Portal → Activities → URL Mappings wpisz ten adres (bez `https://`). To jedyny raz.
5. Przed każdą grą wpisz tylko: `npm run ngrok`.

`npm run ngrok` buduje grę i uruchamia gotową wersję (port 3001) razem z tunelem. Po zmianach w kodzie lub pytaniach wystarczy uruchomić to polecenie ponownie.
Darmowy plan ngrok ma limit 20 000 zapytań i 1 GB transferu miesięcznie. Na granie ze znajomymi to dużo, ale do testowania zmian lepiej używać `npm run dev` w przeglądarce.
Darmowy ngrok może pokazać stronę ostrzeżenia „You are about to visit…”. Jeśli pojawi się w oknie aktywności, kliknij **Visit Site**. Wybór zostaje zapamiętany na 7 dni.

## Szybka licytacja

W czasie licytacji nad polem czatu są przyciski **+100**, **+1000** i **VA BANQUE**. Przebijają najwyższą ofertę o podaną kwotę, a przycisk pokazuje, ile wyniesie oferta. Wpisywanie kwoty na czacie dalej działa.

## 🤖 Tryb Auto (gra bez prowadzącego)

Gra prowadzi się sama: losuje kategorię, otwiera licytację, pokazuje pytanie, ocenia odpowiedź, przechodzi do kolejnej rundy, a po 7 rundach wyłania Mistrzów i zaczyna nową grę.
- **Włącza się sam**, gdy w grze nie ma prowadzącego albo prowadzący jest offline. Wtedy każdy gracz może kliknąć **🚀 Start gry**.
- **Prowadzący** włącza i wyłącza Auto w każdej chwili przełącznikiem na górze swojego panelu. Przyciski panelu działają też przy włączonym Auto.
- Ocena: w trybie ABCD po literze, a w trybie bez odpowiedzi przez porównanie tekstu wpisanego z `!` (bez polskich znaków, wielkości liter i drobnych literówek; liczby muszą się zgadzać dokładnie). Odpowiedzi głosowych gra nie słyszy, więc w Auto drużyny muszą je wpisać albo kliknąć.
- Brak odpowiedzi do końca czasu oznacza złą odpowiedź. W 1 na 1, gdy nikt się nie zgłosi przez 25 s, gra losuje gracza z drużyny.
- Przerwy między krokami ustawisz w `CONFIG.autoDelay` w `server/game.js`.

**Czekanie na dźwięki:** gra (w Auto i przy przyciskach prowadzącego) czeka, aż skończy się dźwięk: LOSOWANIE 15 s (koło kręci się 10 s, muzyka gra do końca), LICYTACJAEND 7 s, GOOD1/GOOD2 6 s, FAIL 8 s. Do tego czasu przyciski następnego kroku są wyszarzone, a w panelu widać odliczanie. Po podmianie plików mp3 popraw ich długości w `CONFIG.soundSec`.

---

## Krok 1: Programy

1. **Node.js** w wersji LTS (20 lub nowszej): https://nodejs.org
2. **cloudflared** (tunel): https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
   Na Windowsie najprościej: `winget install --id Cloudflare.cloudflared`

W folderze projektu:

```
npm install
```

## Krok 2: Test bez Discorda (najszybciej)

```
copy .env.example .env      (Windows)   |   cp .env.example .env   (Linux/Mac)
npm run dev
```

Otwórz **http://localhost:5173** w kilku kartach przeglądarki i w każdej wpisz inny nick.
W jednej kliknij „Zostań prowadzącym”, w pozostałych wybierz drużyny i graj.
Tak najwygodniej sprawdzać zmiany, bo strona przeładowuje się sama.

## Krok 3: Aplikacja w Discord Developer Portal

1. Wejdź na https://discord.com/developers/applications → **New Application**.
2. **OAuth2**:
   - skopiuj **Client ID** do `.env` jako `VITE_DISCORD_CLIENT_ID`,
   - kliknij **Reset Secret** i skopiuj sekret do `.env` jako `DISCORD_CLIENT_SECRET`,
   - w **Redirects** dodaj `https://127.0.0.1`. Discord wymaga jakiegoś adresu, ale aktywność go nie używa.
3. **Activities → Settings**: włącz aktywności (Enable Activities).
4. **Installation**: zaproś aplikację na swój serwer (link instalacyjny z tej zakładki).
5. W `.env` w `HOST_IDS` wpisz swoje ID z Discorda, żeby zawsze móc przejąć prowadzenie
   (Ustawienia → Zaawansowane → Tryb dewelopera, potem PPM na siebie → Kopiuj ID).

## Krok 4: Odpalenie w Discordzie

Terminal 1:
```
npm run dev:discord
```

Terminal 2:
```
cloudflared tunnel --url http://localhost:5173
```

cloudflared wypisze adres w stylu `https://jakies-losowe-slowa.trycloudflare.com`.
W Developer Portal → **Activities → URL Mappings** ustaw:

| PREFIX | TARGET |
|--------|--------|
| `/`    | `jakies-losowe-slowa.trycloudflare.com` (bez `https://`) |

Wejdź na kanał głosowy, kliknij ikonę aktywności (🚀) i wybierz swoją aplikację.

> Darmowy tunel dostaje **nowy adres przy każdym uruchomieniu**, więc URL Mapping trzeba wtedy
> zaktualizować. Stały adres dostaniesz przez nazwany tunel Cloudflare z własną domeną,
> a potem przez przeniesienie gry na VPS.

## Krok 5: Granie „na serio”

Do grania ze znajomymi lepiej użyć zbudowanej wersji (szybsza, bez przeładowywania na żywo):

1. W `.env` ustaw `DEV_LOGIN=0`. Inaczej każdy, kto zna adres tunelu, mógłby wejść z dowolnym nickiem.
2. Uruchom:
   ```
   npm run build
   npm start
   cloudflared tunnel --url http://localhost:3001
   ```
3. Zaktualizuj URL Mapping na nowy adres tunelu.

Na VPS robisz to samo: `npm install`, `npm run build`, `npm start` (np. przez `pm2`)
i ustawiasz URL Mapping na swoją domenę.

## Pytania

Są w `server/questions.json`: 300 pytań w 26 kategoriach wzorowanych na programie (m.in. „Co to jest?”, „Przysłowia i cytaty”, „Anatomia i medycyna”, „Polityka i gospodarka”). Format jednego pytania:

```json
{ "kategoria": "Geografia", "pytanie": "Jak nazywa się najdłuższa rzeka w Polsce?",
  "odpowiedz": "Wisła", "bledne": ["Odra", "Warta", "Bug"] }
```

- `bledne` to 3 złe odpowiedzi, potrzebne do trybu ABCD. Pytania bez nich pojawiają się tylko w trybie „Bez odpowiedzi”.
- Nową kategorię tworzysz, wpisując nową nazwę w `kategoria`. Na kole mieści się 8 pól (wylosowana kategoria + 7 innych).
- Po zmianach zrestartuj serwer. Pytanie nie powtórzy się w jednej grze.

## Rodzaj pytań: ABCD albo bez odpowiedzi

Prowadzący wybiera w panelu: **🅰️ ABCD** albo **✍️ Bez odpowiedzi**. Zmiana jest możliwa między rundami.

**🅰️ ABCD:** pod pytaniem są 4 odpowiedzi w losowej kolejności.
- Drużyna, która wygrała licytację, klika odpowiedź albo wpisuje na czacie `!B`. Liczy się pierwsza odpowiedź.
- **💡 Podpowiedź 50/50** usuwa dwie złe odpowiedzi – cenę się wytargowuje (patrz niżej).
- Prowadzący widzi poprawną odpowiedź (zielona przerywana ramka) i klika Dobrze/Źle. Po ocenie wszyscy widzą dobrą odpowiedź na zielono i ewentualnie złą na czerwono.

**✍️ Bez odpowiedzi:** samo pytanie. Drużyna odpowiada głosem albo na czacie przez `!odpowiedź`, a prowadzący ocenia.

## Pliki

| Plik | Co robi |
|------|---------|
| `server/game.js` | Zasady gry, licytacja, timer, panel prowadzącego |
| `server/index.js` | Logowanie przez Discorda, WebSocket, zapis stanu |
| `server/questions.json` | Pytania |
| `client/main.js` | Logowanie w aktywności, rysowanie planszy, przyciski |
| `client/style.css` | Wygląd |
| `client/index.html` | Układ strony |

## Typowe problemy

- **Biały ekran / „Błąd logowania”**: sprawdź `VITE_DISCORD_CLIENT_ID` i `DISCORD_CLIENT_SECRET`
  w `.env` i zrestartuj `npm run dev:discord`. Klient czyta `.env` tylko przy starcie.
- **Aktywność się nie ładuje**: URL Mapping musi wskazywać aktualny adres tunelu (bez `https://`).
- **„Blocked request. This host is not allowed”**: dopisz swoją domenę do `allowedHosts` w `vite.config.js`.
- **Każde odpalenie aktywności to nowa gra**: Discord tworzy nową instancję, gdy wszyscy wyjdą
  z aktywności. Dopóki ktoś w niej jest, odświeżenie albo restart serwera nie kasuje stanu.
