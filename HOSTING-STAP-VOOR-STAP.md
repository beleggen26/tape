# TAPE online zetten — stap voor stap

Deze uitleg is voor iemand die nog nooit een website of Node heeft gehost. Je hebt geen programmeerkennis nodig en je hoeft Node niet op je eigen computer te installeren.

---

## 1. Wat is dit precies?

TAPE bestaat uit twee delen:

1. **De zichtbare website** — de bestanden in de map `public/` (de zes pagina's, de opmaak en de grafiekjes).
2. **Een klein serverprogramma** — `server.mjs`. Dat programma haalt koersen, rentes en nieuws op en bewaart de nieuwsberichten voor de website.

**Node.js** is het programma dat `server.mjs` laat draaien. Render (de host die we hieronder gebruiken) heeft Node al. Je hoeft het dus niet zelf te installeren.

Daarom werkt het niet om alleen `public/index.html` te uploaden. De browser mag niet rechtstreeks bij Yahoo, CNBC en de nieuwsbronnen; de server doet dat. Render draait die server voor je.

De statische `public/preview.html` is alleen een **ontwerpvoorbeeld**. Die kun je wel los openen, maar die haalt zelf geen live nieuws op.

---

## 2. Wat heb je nodig?

- De download `tape.zip`.
- Een gratis **GitHub-account** (GitHub is een online map voor bestanden).
- Een gratis **Render-account** (Render is de hosting).
- Geen creditcard nodig voor de gratis Render-variant.
- Geen AI-account, geen API-keys en geen database.

Je hoeft geen apart domein te kopen. Render geeft je gratis een adres zoals:

```text
https://tape-xxxx.onrender.com
```

---

## 3. De zip uitpakken

1. Download `tape.zip`.
2. Rechtermuisknop → **Alles uitpakken** (Windows) of dubbelklikken (Mac).
3. Je krijgt een map met de naam `tape`.
4. Open die map. Je moet hierin onder andere zien:

```text
package.json
server.mjs
lib/
public/
render.yaml
README.md
HOSTING-STAP-VOOR-STAP.md
```

Als `package.json` niet direct in de map staat, maar pas in een submap, heb je de zip niet goed uitgepakt.

> Open voor de echte website **niet** `public/index.html` met een dubbelklik. Je ziet dan alleen de pagina zonder live data. De website moet via de server draaien.

---

## 4. De bestanden op GitHub zetten

GitHub is nodig zodat Render de bestanden kan ophalen en later automatisch kan bijwerken.

### 4.1 Account en repository

1. Ga naar <https://github.com> en maak een account aan (of log in).
2. Klik rechtsboven op **+** → **New repository**.
3. Vul in:
   - **Repository name:** `tape`
   - **Visibility:** Private of Public maakt niet uit.
4. Klik op **Create repository**.

Een repository is simpelweg een online map.

### 4.2 Bestanden uploaden

1. Je komt op de lege repository-pagina.
2. Klik op **Add file** → **Upload files**.
3. Open de uitgepakte map `tape` op je computer.
4. Selecteer **de inhoud** van die map en sleep die naar het uploadvak van GitHub:
   - `package.json`
   - `server.mjs`
   - de map `lib`
   - de map `public`
   - eventueel `render.yaml`, `Dockerfile`, `README.md` en deze uitleg.
5. Selecteer dus **niet de map `tape` zelf**. De bestanden moeten in de hoofdmap van de repository staan.
6. Wacht tot alles geüpload is.
7. Onderaan: **Commit changes** (een soort opslaan) en klik daarop.

Controleer daarna de repository-pagina. Bovenaan moet je dit soort bestanden direct zien:

```text
package.json
server.mjs
lib/
public/
```

Zie je alleen één map `tape`? Dan heb je de map zelf geüpload. Dat is niet ideaal. Je kunt dan:
- de repository opnieuw maken en de inhoud van `tape` uploaden; of
- later bij Render **Root Directory** de waarde `tape` invullen **alleen als je repository een map `tape` heeft**. Staat `package.json` direct in de hoofdmap van de repository, laat Root Directory dan leeg. Anders kan Render `package.json` niet vinden en faalt de deploy met een buildfout..

De eerste route is het duidelijkst.

> Upload **niet** het bestand `tape.zip` zelf naar GitHub. Render kan een zip niet rechtstreeks als website starten.

### 4.3 Mappen uploaden lukt niet?

De uploadpagina van GitHub ondersteunt het slepen van mappen niet in elke browser. Safari en sommige versies van Firefox kunnen bijvoorbeeld alleen losse bestanden aannemen. Dat ligt niet aan je bestanden.

**Mogelijkheid A — probeer Chrome of Edge**

Gebruik Chrome of Edge, open de GitHub-uploadpagina en sleep de map `tape` (met daarin `package.json`) of de mappen `lib` en `public` naar het uploadvak. Niet elke browser ondersteunt dit.

**Mogelijkheid B — GitHub Desktop (aanbevolen als A niet lukt)**

GitHub Desktop is een programmaatje waarmee je bestanden en mappen zonder terminal kunt uploaden.

1. Download GitHub Desktop van <https://desktop.github.com/> en installeer het.
2. Log in met je GitHub-account.
3. Klik op **File → Add Local Repository...**.
4. Kies de uitgepakte map `tape` (de map waarin `package.json` staat).
5. Als GitHub Desktop meldt dat het nog geen Git-repository is, kies dan voor **create a repository** / **Create repository here**.
6. Je ziet de bestanden in het venster. Vul linksonder bij **Summary** in: `Initial commit`.
7. Klik op **Commit to main**.
8. Klik rechtsboven op **Publish repository**.
9. Kies als naam `tape`. Laat **Keep this code private** eventueel aangevinkt als je de repository privé wilt houden.
10. Klik op **Publish repository**.

Daarna staat je project op GitHub en kun je bij Render verdergaan. Je hebt hiervoor geen terminal of programmeerkennis nodig.

> Haal `tape.zip` eventueel uit de map `tape` voordat je commit. Dat bestand is niet nodig voor de website, maar het is ook niet schadelijk.

---

## 5. Render instellen

1. Ga naar <https://render.com>.
2. Klik op **Sign up** en kies **Sign up with GitHub** (of log in met GitHub).
3. Geef Render toestemming om je repository te lezen.
4. Klik in het Render-dashboard op **New +** → **Web Service**.
5. Kies je repository `tape`.

Vul nu deze gegevens in:

| Veld | Invullen |
| --- | --- |
| **Name** | `tape` |
| **Region** | Frankfurt (of Oregon) |
| **Branch** | `main` |
| **Root Directory** | leeg laten |
| **Runtime / Language** | Node |
| **Build Command** | `npm install` |
| **Start Command** | `npm start` |
| **Instance Type / Plan** | Free |
| **Health Check Path** | `/api/health` |

Klik vervolgens op **Create Web Service**.

Render gaat nu zelf:

1. de bestanden ophalen;
2. `npm install` uitvoeren (er zijn eigenlijk geen extra pakketten nodig);
3. `npm start` uitvoeren;
4. de website beschikbaar maken.

Dit kan een paar minuten duren. Als de status **Live** wordt, krijg je een adres zoals:

```text
https://tape-xxxx.onrender.com
```

### Belangrijke instellingen

- Zet **DEMO niet aan**. `DEMO=1` is alleen voor het bekijken van voorbeelddata.
- Je hoeft `PORT` niet in te stellen; Render doet dat zelf.
- Je hebt geen API-keys nodig.
- Je hebt geen database nodig.
- Alleen als Render een te oude Node-versie gebruikt: voeg bij **Environment** de variabele `NODE_VERSION` toe met waarde `22`.

### Alternatief: via de blueprint

Er staat ook een bestand `render.yaml` in de map. Je kunt in Render ook **New + → Blueprint** kiezen en de repository selecteren. Render leest dan `render.yaml` en stelt de service automatisch in. De handmatige route hierboven is iets meer werk, maar je ziet precies wat er gebeurt.

---

## 6. Controleren of het werkt

Open je Render-adres in de browser:

```text
https://tape-xxxx.onrender.com
```

Je zou de marktpagina moeten zien. Controleer daarna deze adressen:

```text
https://tape-xxxx.onrender.com/api/health
https://tape-xxxx.onrender.com/api/market
https://tape-xxxx.onrender.com/companies
```

- `/api/health` moet iets geven als:

```json
{"ok":true,"demo":false}
```

- `/api/market` moet een JSON-bestand met koersen laten zien. Daarin staan onder andere `indices`, `groups`, `crossAsset` en `rates`.
- Op `/companies` kun je zoeken op `NVDA`, `AAPL`, `Microsoft` enzovoort.
- Controleer of er geen **Preview**-banner zichtbaar is. Als die er wel staat, staat `DEMO=1` nog aan.

### Wat de eerste pagina hoort te tonen

- De **Global read · 1D** en direct daaronder **Global read · 1Y**.
- De Amerikaanse indexen, inclusief **VIX**.
- Bij elke koers een keuze voor **1D / 1Y / 5Y / 10Y** (1D = sinds vorige close; bij crypto 24 uur).
- De wereldindexen, inclusief **MSCI World**, **MSCI ACWI** en **AEX**.
- De **Rates & yields**-sectie met US 2Y/10Y/30Y, SOFR en 10Y-rendementen van het VK, Japan, Frankrijk, Duitsland en Australië.
- **Currencies**, **Crypto**, **Futures** en **Commodities**.
- Bovenaan de vliegende navigatiebalk: **Rates → Currencies → Crypto → Futures → Commodities**.

---

## 6.1 De optiespagina en de dagelijkse data

De pagina **Options** staat op:

```text
https://jouw-site.onrender.com/options
```

De pagina leest het bestand `public/options-data.json`. Een losse voorbeeldversie staat in `public/preview-options.html`. Daarin staan 1.000 bedrijven, standaard gesorteerd op 52-weeks IV percentile. De kolommen staan in deze volgorde: IV percentile, Put/Call OI, P/E, 30-daagse IV, market cap, symbool, bedrijfsnaam, land en 52-weeks IV rank. De kolommen zijn aanklikbaar: IV, market cap en Put/Call sorteren hoog-eerst; P/E sorteert laag-eerst met waarden boven 100, negatieve of ontbrekende waarden onderaan. Naast IV rank toont de pagina de huidige 30-daagse IV, de IV-percentile, de Put/Call open-interestratio en de P/E (TTM). De P/E en overige OptionCharts-gegevens worden alleen door de dagelijkse workflow na de Amerikaanse close bijgewerkt, niet bij het openen van de pagina.

De data wordt dagelijks opnieuw opgebouwd door een **GitHub Actions-workflow**. Die staat in:

```text
.github/workflows/options-daily.yml
```

De workflow draait van maandag tot en met vrijdag om ongeveer 21:15 UTC, kort na de Amerikaanse marktsluiting. Hij werkt de bestaande 1.000 rijen bij met `--update`; hij scant niet elke dag de hele marktkapitalisatie-universum opnieuw. Dat is bewust zuiniger en voorkomt dat OptionCharts de taak halverwege blokkeert. Wil je de universum opnieuw opbouwen, start dan handmatig zonder `--update`. De workflow gebruikt:

```text
scripts/refresh-options.mjs
```

Je hoeft daarvoor niets op Render in te stellen en je hebt geen API-key nodig.

### Wat je moet uploaden

Naast de gewone bestanden moeten deze onderdelen in de repository staan:

```text
.github/workflows/options-daily.yml
scripts/refresh-options.mjs
public/options.html
public/options.js
public/options-data.json
```

De map `.github` begint met een punt en is daardoor soms verborgen. Gebruik GitHub Desktop om de mappen `scripts` en `.github` mee te nemen; de gewone uploadpagina ondersteunt niet elke browser met mappen.

### Een handmatige verversing

1. Open je repository op GitHub.
2. Klik op het tabblad **Actions**.
3. Kies **Refresh options data**.
4. Klik op **Run workflow**.
5. Wacht tot de workflow klaar is. Daarna staat er een nieuwe commit en deployt Render opnieuw.

Als de workflow niet draait, blijft de bestaande `options-data.json` staan. De pagina toont dan de datum van de laatste succesvolle refresh.

### Databeperkingen

- De IV-gegevens komen van de openbare pagina's van **OptionCharts**; er is geen officiële API-key gebruikt.
- OptionCharts gebruikt voor IV rank en percentile de gemiddelde IV van opties die het dichtst bij 30 dagen liggen. Barchart en Tastytrade gebruiken deels andere IV-methodes en updaten op andere momenten; hun IV-rank kan dus afwijken.
- Options-pagina's van OptionCharts dekken Amerikaanse beursopties. Lokale opties buiten de VS worden niet meegenomen.
- De lijst begint met de 1.000 grootste bedrijven wereldwijd en vult aan met de grootste Amerikaanse optiebare bedrijven als er minder dan 1.000 zijn.
- P/E kan ontbreken bij bedrijven met negatieve winst of als de bron geen ratio geeft; deze rijen en P/E-waarden boven 100 staan onderaan bij sorteren op P/E.
- De Put/Call-kolom gebruikt de open-interestratio van OptionCharts, niet de volumeverhouding.
- De Options-pagina is een dagelijkse snapshot na de Amerikaanse close; tijdens de handelsdag kunnen de actuele cijfers bij de bron al anders zijn.
- Bij een storing in de bron of een geblokkeerde workflow blijft de laatst opgeslagen lijst zichtbaar.

---

## 6.2 De valuatiepagina en de dagelijkse data

De pagina **Valuation** staat op:

```text
https://jouw-site.onrender.com/valuation
```

Het is de aangeleverde Top 101 reverse-valuation screener, maar dan in de TAPE-omgeving en met dezelfde navigatie, licht/donker-thema en bron-footnotes. De pagina gebruikt `public/watchlist-data.js`: de 101 rijen met de audited fundamentals van 1 december 2026, plus de dagelijkse prijzen, marktkapitalisaties, aandelenantal, split-correcties en de 10Y risicovrije rente.

De dagelijkse update draait via:

```text
.github/workflows/watchlist-daily.yml
```

van maandag tot en met vrijdag om 21:30 UTC. De workflow gebruikt:

```text
scripts/refresh-watchlist.mjs
```

De fundamentals (TTM/forward EPS, vierjaars-schattingen, boekwaarde, marges en bronnotities) blijven de gecontroleerde snapshot van 1 december 2026. Alleen de marktdata en de risicovrije rente worden dagelijks bijgewerkt; de pagina toont die twee datums apart. Wil je de fundamentele cijfers vernieuwen, dan moeten die uit de primaire SEC/IFRS-filings of de upstream audited dataset worden aangevuld.


## 7. Als er iets niet werkt

Open in Render je service en klik op **Logs**. Daar staan de foutmeldingen.

| Probleem | Wat je kunt doen |
| --- | --- |
| **Build failed** | Controleer of `package.json` in de hoofdmap van de repository staat. |
| **Pagina laadt, maar API geeft 404** | De Node-server ontbreekt of draait niet. Upload `server.mjs` en `lib/` en controleer het startcommando. |
| **“The tape is quiet” / marktdata ontbreekt** | Yahoo Finance is vanaf de host niet bereikbaar of blokkeert het IP-adres. Bekijk de logs en probeer een andere Render-regio. |
| **Nieuws ontbreekt, maar marktdata werkt** | Een of meer RSS-nieuwsbronnen zijn tijdelijk niet bereikbaar. Dit is meestal tijdelijk. |
| **Rentes ontbreken** | CNBC of de New York Fed is niet bereikbaar vanaf de host. Het marktoverzicht blijft dan werken; het rentepaneel wordt gedeeltelijk of leeg. |
| **Eerste bezoek duurt 30–60 seconden** | Render Free laat de service slapen na inactiviteit. De eerste aanvraag start hem weer op. Dit is normaal. |
| **Preview-banner zichtbaar** | `DEMO=1` verwijderen bij Environment en opnieuw deployen. |
| **Te oude Node-versie** | Voeg environment variable `NODE_VERSION=22` toe. |
| **Ik zie de nieuwe wijziging niet** | Wacht tot de deploy klaar is en ververs de pagina hard (Ctrl+F5 of Cmd+Shift+R). |

De website gebruikt publieke bronnen (Yahoo Finance, CNBC/Tradeweb, de New York Fed en RSS-feeds). Dat zijn geen officiële betaalde API's met een uptime-garantie. Als zo'n bron de hosting blokkeert, kan een onderdeel tijdelijk ontbreken. De app verzint dan geen cijfers; ze worden overgeslagen of als “partial” gemarkeerd. Dit kan ik niet vooraf garanderen vanaf jouw hostingprovider.

---

## 8. Later aanpassingen doen

Je uploadt een aanpassing **niet naar Render**. Render kijkt naar GitHub. Zodra de GitHub-repository verandert, deployt Render automatisch opnieuw.

De makkelijkste manier is dus:

1. Je vraagt om een aanpassing.
2. Je krijgt van mij de gewijzigde bestanden of een kleine zip met daarin de mappenstructuur.
3. Je zet die op dezelfde plek in je GitHub-repository.
4. GitHub slaat het op als commit.
5. Render deployt automatisch opnieuw.

Je hoeft bij een kleine aanpassing dus niet de hele website opnieuw te uploaden.

### 8.1 Een bestaand bestand vervangen via de GitHub-website

Dit is handig als er maar één of twee bestanden veranderen.

1. Open je repository op GitHub.
2. Klik op de map waarin het bestand staat. Bijvoorbeeld `public` voor `index.html`, of `public` voor `styles.css`.
3. Klik op het bestand.
4. Klik rechtsboven op het potloodje (**Edit this file**).
5. Vervang de inhoud door de nieuwe inhoud die je hebt gekregen.
6. Klik op **Commit changes**.
7. Render ziet de commit en deployt opnieuw.

Je kunt een bestaand bestand ook vervangen via **Add file → Upload files** als je eerst de juiste map opent. De mapstructuur moet kloppen:

- `public/index.html` hoort in de map `public`.
- `lib/companies.mjs` hoort in de map `lib`.
- `server.mjs` hoort in de hoofdmap.

Een bestand in de verkeerde map zetten heeft geen effect.

### 8.2 Meerdere bestanden vervangen via GitHub Desktop

Heb je via GitHub Desktop gepubliceerd? Dan werkt dit waarschijnlijk het fijnst.

1. Pak de nieuwe zip uit of open de map met gewijzigde bestanden.
2. Kopieer de gewijzigde bestanden naar de juiste plek in je bestaande `tape`-map.
3. Kies **Replace** / **Vervangen** als je computer daarom vraagt.
4. Open GitHub Desktop.
5. Je ziet de gewijzigde bestanden in het venster.
6. Vul een korte beschrijving in, bijvoorbeeld `Marktpagina bijgewerkt`.
7. Klik op **Commit to main**.
8. Klik bovenaan op **Push origin**.
9. Render deployt daarna automatisch opnieuw.

**Let op:** verwijder bij het vervangen nooit de verborgen map `.git` in je projectmap. Daarin zit de koppeling met GitHub. Overschrijven van bestanden is veilig; de hele map weggooien is dat niet.

Upload een zip niet als zip naar GitHub. GitHub kan die niet als website starten. Alleen de uitgepakte bestanden tellen.

### 8.3 Controleren na een aanpassing

1. Open de Render-service.
2. Wacht tot de nieuwe deploy **Live** staat.
3. Open je website en ververs hard: **Ctrl+F5** (Windows) of **Cmd+Shift+R** (Mac).
4. Test eventueel `/api/health` en de pagina die je hebt aangepast.

### 8.4 Als automatische deploy niet start

Ga in Render naar je service en kies **Manual Deploy → Deploy latest commit**.

Als een wijziging niet goed werkt, kun je in Render bij **Deploys** een eerdere goede deploy openen en **Rollback** kiezen. In GitHub kun je de betreffende commit ook terugdraaien.

###

---

## 9. Eigen domein (optioneel)

Je hoeft geen domein te kopen. Wil je later bijvoorbeeld `tape.nl` gebruiken:

1. Koop een domein bij een Domeinnaam-provider.
2. Ga in Render naar je service → **Settings** → **Custom Domains**.
3. Voeg het domein toe.
4. Render laat zien welke DNS-instellingen je bij je domeinprovider moet invullen.
5. Wacht tot de DNS-instellingen zijn doorgevoerd; Render regelt daarna automatisch HTTPS.

---

## 10. Kort samengevat

1. `tape.zip` uitpakken.
2. De **inhoud** van de map `tape` op GitHub zetten, in de hoofdmap van een repository.
3. Render → **New + → Web Service** → repository kiezen.
4. Instellen: Node, `npm install`, `npm start`, plan Free, healthcheck `/api/health`.
5. Wachten tot **Live**.
6. Je Render-adres openen en `/api/health` controleren.
7. Bij toekomstige wijzigingen: in GitHub committen; Render deployt automatisch.
8. De Options-pagina werkt via de dagelijkse GitHub Actions-workflow; de eerste `options-data.json` zit in de zip.

Er is geen AI-dienst en geen API-key nodig. De nieuwssamenvattingen zijn korte stukjes tekst uit de RSS-bronnen; de “Three things to know”-kaart toont de drie nieuwste verhalen. De server haalt bij het laden van een nieuwspagina opnieuw de bronnen op en doet dat daarnaast automatisch elke vijf minuten.
