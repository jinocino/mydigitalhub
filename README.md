# My Digital Hub per iPhone

Versione per iPhone (pensata per iPhone 14 Pro Max) del programma Windows **My Digital Hub**.
Stessa interfaccia, stesso archivio cifrato: il file `.mdh` esportato dal telefono si apre sul PC e viceversa.

- Funziona offline, dopo la prima apertura.
- Password, PIN e PUK sono cifrati sul telefono (AES-256-GCM + scrypt, identico al programma Windows).
- Nessun cloud, nessun server: questa cartella contiene solo il codice dell'app, mai i tuoi dati.

## Installarla sull'iPhone

1. Apri con **Safari** l'indirizzo della pagina GitHub (es. `https://<utente>.github.io/<repo>/`).
2. Tocca **Condividi** → **Aggiungi alla schermata Home**.
3. Apri l'app dall'icona sulla Home (non da Safari: l'app installata ha un suo archivio separato).
4. Al primo avvio scegli:
   - **Importa archivio dal PC (.mdh)** per portare sul telefono l'archivio che hai già, oppure
   - crea un archivio nuovo scegliendo la password normale e la **password universale**.

## Tenere allineati iPhone e PC

Non c'è sincronizzazione automatica (apposta: niente cloud). Si passa il file a mano:

| Da → A | Sul dispositivo con le modifiche | Sull'altro dispositivo |
|---|---|---|
| PC → iPhone | Impostazioni → **Esporta archivio (per iPhone o altro PC)**, poi manda il file al telefono (AirDrop, iCloud Drive, cavo, email a te stesso…) | Impostazioni → **Importa archivio dal PC** e scegli il file |
| iPhone → PC | Impostazioni → **Esporta archivio (per il PC)**: si apre il menu Condividi, salva in File/iCloud Drive o AirDrop | Impostazioni → **Importa archivio da iPhone o altro PC** |

- L'importazione **sostituisce** l'archivio di quel dispositivo (ne resta una copia di sicurezza): esporta sempre da quello aggiornato per ultimo.
- Prima di importare l'app mostra quando e dove è stato salvato il file (es. "Salvato il 05/12/26 17:31 su iPhone").
- Dopo l'importazione la password è quella dell'archivio importato.

## Icone dei servizi

Le icone sono quelle ufficiali pubblicate dai siti dei servizi. Per quelli senza un'icona adatta l'app mostra l'iniziale colorata.
Puoi mettere un logo a mano da **⋯ → Personalizza logo** (resta salvato nell'archivio cifrato e passa anche sul PC con l'export).

Per aggiungere icone al catalogo dell'app: copia il PNG in `icons/` con il nome giusto e lancia
`python strumenti/genera_catalogo.py` (il nome file è il codice SHA-256 del nome del servizio, primi 20 caratteri,
come in `sorgente/assets/icons` del programma Windows).

## Aggiornare l'app pubblicata

Carica i file modificati nel repository GitHub e aumenta `VERSION` in `sw.js` e `APP_VERSION` in `app.js`.
Gli aggiornamenti arrivano da soli alla prossima apertura con Internet. I dati sul telefono non vengono toccati.

## Password universale

Ogni archivio ha due password: quella normale (che puoi cambiare quando vuoi) e quella **universale**, scelta una sola volta, che apre sempre l'archivio anche dopo aver cambiato la normale. Viaggia con l'archivio quando lo esporti, quindi vale su PC e iPhone. Nessuna delle due è scritta nel codice o nel file: se le dimentichi entrambe l'archivio non si recupera. Gli archivi vecchi importati senza universale mostrano in Impostazioni il pulsante **Imposta password universale**.

## Avvertenze

- Se dimentichi sia la password normale sia quella universale, l'archivio non si può recuperare.
- iOS può cancellare i dati dei siti aperti solo in Safari se non li usi per settimane: usa l'app dalla schermata Home ed esporta ogni tanto un backup.
- L'archivio si blocca dopo 5 minuti senza attività o se l'app resta in background più di 1 minuto.
