# TAPE online zetten — stap voor stap

Deze uitleg is voor iemand die nog nooit een website of Node heeft gehost. Je hebt geen programmeerkennis nodig en je hoeft Node niet op je eigen computer te installeren.

---

## 1. Wat is dit precies?

TAPE bestaat uit twee delen:

1. **De zichtbare website** — de bestanden in de map `public/` (de vier pagina's, de opmaak en de grafiekjes).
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
- later bij Render **Root Directory** de waarde `tape` invullen.

De eerste route is het duidelijkst.

> Upload **niet** het bestand `tape.zip` zelf naar GitHub. Render kan een zip niet rechtstreeks als website starten.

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

- De **Global read**.
- De Amerikaanse indexen, inclusief **VIX**.
- De wereldindexen, inclusief **AEX**.
- De **Rates & yields**-sectie met US 2Y/10Y/30Y, SOFR en 10Y-rendementen van het VK, Japan, Frankrijk, Duitsland en Australië.
- **Currencies**, **Crypto**, **Futures** en **Commodities**.
- Bovenaan de vliegende navigatiebalk: **Rates → Currencies → Crypto → Futures → Commodities**.

---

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

Na de eerste deploy hoef je niet meer handmatig te uploaden.

1. Pas een bestand aan in GitHub (of upload een nieuw bestand).
2. Klik op **Commit changes**.
3. Render ziet de wijziging en deployt automatisch opnieuw.

Je kunt in Render ook handmatig **Manual Deploy → Deploy latest commit** kiezen.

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

Er is geen AI-dienst en geen API-key nodig. De nieuwssamenvattingen zijn korte stukjes tekst uit de RSS-bronnen; de “Three things to know”-kaart toont de drie nieuwste verhalen. De server haalt bij het laden van een nieuwspagina opnieuw de bronnen op en doet dat daarnaast automatisch elke vijf minuten.
