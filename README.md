# Collaudatore

Un tester automatico per app web usate dal telefono: esegue i compiti di un utente, visita le schermate,
misura, segnala problemi e propone miglioramenti. Funziona **solo su app avviate sul proprio computer,
con dati finti**.

## Cosa fa oggi e cosa manca

| Area | Stato |
|---|---|
| Compiti utente: tocchi, caratteri, scorrimenti, schermate, attese, passi in più | ✅ fase 1 |
| Visita di tutte le schermate (anche scoperte dai collegamenti), errori e richieste fallite | ✅ fase 1 |
| Design, caratteri, contrasto (anche tema scuro), pulsanti piccoli, accessibilità | ✅ regole automatiche |
| Velocità e ottimizzazione: risposta ai tocchi, scatti, blocchi, salti, peso, memoria (CPU rallentata 4×) | ✅ fase 2 |
| Robustezza: doppi tocchi, dati assurdi, campi vuoti, rete che cade, indietro e ricarica, accessi | ✅ fase 3 |
| Ogni singolo comando, stile, funzioni utili mancanti e funzioni inutili (con Claude Code) | ⏳ fase 4 |
| Report completo con confronto prima/dopo | ⏳ fase 5 |
| App native iOS/Android (Maestro), temperatura e batteria | ⏳ fase 6 |

## Installazione

Serve Node 24.

```sh
npm install
npx playwright install chromium webkit
```

## Uso

```sh
npm run percorsi -- esempio                      # prova con l'app di esempio inclusa
npm run percorsi -- <bersaglio>                  # compiti e schermate, iPhone e Android
npm run percorsi -- <bersaglio> --compito <id> --dispositivo iphone --senza-schermate
npm run percorsi -- <bersaglio> --visibile       # guarda il browser mentre lavora

npm run prestazioni -- <bersaglio>               # velocità, scatti, peso e memoria
npm run prestazioni -- <bersaglio> --ripetizioni 1   # giro veloce, meno preciso
npm run robustezza -- <bersaglio>                # l'utente cattivo
npm run robustezza -- <bersaglio> --categoria rete --compito <id>
npm run robustezza -- <bersaglio> --minuti 8      # a tappe: poi --riprendi <cartella>
npm run collauda -- <bersaglio>                  # tutto in un unico report
```

I risultati vanno in `risultati/<bersaglio>/<data>_<versione>/`: `report.html` (si apre nel browser),
`dati.json`, le foto, le tracce e un video per ogni compito fallito o problema trovato.

## Come si misurano le prestazioni

Chromium con il processore rallentato 4 volte, come un telefono Android medio. Ogni valore è quello centrale
di tre prove; chiudi i programmi pesanti prima di lanciare.

| Cosa | Come |
|---|---|
| Prima apertura | cache vuota e rete 4G simulata |
| Peso | cosa si scarica, quanta parte del codice non serve, librerie e file più grandi |
| Tocchi dei compiti | risposta, tempo fino all'ultimo cambiamento, blocchi, fotogrammi in ritardo, salti |
| Schermate | contenuto, richieste doppie, continue o lente, lavoro e animazioni da ferma, scorrimento |
| Memoria | 6 giri tra le schermate toccando i collegamenti |
| Riduci movimento | quali spostamenti restano quando il telefono chiede di ridurli |

Il responsabile si trova con il campionamento del processore e le **source map**: se l'app le pubblica nella
cartella locale (con Vite: `vite build --sourcemap`), il report nomina file e componenti; altrimenti mostra i
nomi dei file compressi. Le animazioni dei componenti si riconoscono per le app React.

Per ogni compito si salva una traccia (`tracce/*.json.gz`) che si apre negli strumenti per sviluppatori di Chrome.

## L'utente cattivo

Ogni prova parte da un telefono nuovo. Prima il compito si esegue normalmente, per capire quale tocco salva i
dati; poi si ripete sabotandolo.

| Categoria (`--categoria`) | Cosa fa |
|---|---|
| `doppi` | doppio tocco su ogni pulsante; tocchi ripetuti con il server lento |
| `dati` | campi vuoti, spazi, testi lunghissimi, emoji, codice HTML, apici, numeri assurdi, email e password sbagliate |
| `rete` | rete che sparisce, risposta persa, server guasto, server lentissimo, accesso scaduto |
| `indietro` | «indietro» mentre salva, dopo aver salvato, a metà compilazione |
| `ricarica` | ricarica mentre salva e a metà compilazione |
| `schermate` | ogni schermata con server guasto, senza rete, con dati lenti, con un elemento che non esiste |
| `accessi` | dati letti senza accesso o con un altro utente, password provate a ripetizione |

- Ogni problema ha i passi per rifarlo, un video e una foto. La prova viene ripetuta: il report dice se il
  problema si è visto 1 volta su 2 o 2 su 2.
- Per contare i doppioni conviene dire dove guardare: `verifica: { percorso: /elenco, testo: "Pane {unico}" }`
  nel compito. Senza, si contano solo le richieste accettate dal server.
- `accesso: { controllo: /api/me }` indica la richiesta «chi è collegato?», da lasciar funzionare nelle prove
  sulle schermate.
- Le prove in cui non si riesce a giudicare risultano «non valutate», con il motivo.

## Aggiungere un'app

Crea `bersagli/<nome>/` (l'esempio in `bersagli/esempio/` è il modello). Queste cartelle restano sul tuo
computer: git ignora tutto tranne l'esempio.

| File | Contenuto |
|---|---|
| `bersaglio.yaml` | indirizzo locale, dispositivi, utenti di prova, schermate |
| `compiti.yaml` | i compiti, passo per passo |
| `ambiente.ts` | avvia l'app (database, dati finti, server) e dice come spegnerla |

Un compito:

```yaml
- id: aggiungi
  nome: Aggiungi una cosa alla lista
  utente: nessuno
  inizio: /
  passi:
    - scrivi: { campo: Cosa serve, testo: "Pane {unico}" }
    - tocca: Aggiungi
  riuscito_se: { testo: "Pane {unico}" }
```

- Azioni: `tocca`, `scrivi`, `scegli` (menu a tendina), `attendi`. Con `facoltativo: true` il passo si esegue
  solo se l'elemento compare.
- I nomi sono quelli che si leggono sullo schermo (o che legge lo screen reader).
- `{unico}` cambia a ogni giro; `{utente.email}` e `{utente.password}` vengono da `bersaglio.yaml`.

Per entrare con un utente: `accesso: { percorso: /api/... }`, una richiesta POST con `email` e `password`.

## Sicurezza

- Sono ammessi solo indirizzi di questo computer, e non esiste un'opzione per disattivare il controllo.
- Il browser blocca ogni richiesta verso l'esterno.
- I server dell'app si avviano con `src/ambiente/rete-chiusa.ts`: niente connessioni esterne, e i servizi a
  pagamento si sostituiscono con risposte finte.
- Le chiavi presenti nell'ambiente di chi lancia non passano all'app collaudata.

## Limiti

- WebKit di Playwright non è un iPhone: tastiera, microfono, bordi dello schermo e gesti di sistema vanno
  provati sul telefono vero.
- I tempi sono misurati su un computer: servono per confrontare prima e dopo.
- Le prestazioni si misurano solo con Chromium: grafica, batteria e calore di un telefono vero sono diversi.
- Il service worker è bloccato: le aperture successive di un'app installata possono essere più rapide.
- Il server locale comprime i file come farebbe un server ben configurato; in produzione può essere diverso.
- L'utente cattivo agisce sui compiti scritti e sulle schermate elencate, non su ogni pulsante dell'app.
- Il «salvataggio» provato è l'ultimo passo del compito che manda dati al server.
- I messaggi di errore si riconoscono da parole italiane comuni («riprova», «non è riuscito»…): un messaggio
  scritto in modo molto diverso può non essere riconosciuto.
- Le segnalazioni automatiche sono indizi da valutare, non ordini.
