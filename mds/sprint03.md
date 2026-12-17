# Sprint 3
1. autenticazione degli utenti con Cognito User Pool (login via backend proxy)
2. registrazione self-service per i proprietari delle macchine
3. ruoli admin/user tramite gruppi Cognito
4. ownership delle macchine in Postgres: riscatto utente, provisioning o admin
5. protezione di tutte le rotte di lettura e rimozione della static admin key
6. frontend: login, sessione e voci filtrate per ruolo


## Implementazione
### Cognito User Pool, non Identity Pool
Per la gestione utenze scelgo il solo User Pool: autenticazione con JWT firmati da Cognito, il backend li valida. Il frontend passa sempre dal backend.
Due tipi di utenza per ora: admin (staff nExpressed) e user (proprietario consumer delle macchine).

### Password mai salvate in chiaro
Requisito esplicito: nessuna password in chiaro a riposo. 
Con Cognito è garantito per costruzione: AWS conserva solo hash con salt lato server, il backend non vede né salva nulla. 
L'unica esposizione è il transito della password nel proxy di login (TLS): accettabile per l'esercizio, la via di produzione è hosted UI + PKCE.
La password temporanea dell'admin seed vive in Secrets Manager, cifrata e recuperabile solo da chi ha accesso.

### Login via backend proxy
Form di login nel frontend, POST /auth/login, il backend chiama Cognito con InitiateAuth (flow USER_PASSWORD_AUTH, abilitato esplicitamente sul client perché non è di default) e restituisce i token. 
Scelta motivata: il frontend resta fetch-only senza SDK o redirect a pagine AWS, coerente con l'architettura attuale.
L'utente admin seed nasce FORCE_CHANGE_PASSWORD: al primo login il proxy risponde al challenge NEW_PASSWORD_REQUIRED e impone il cambio password.
Il token resta solo in memoria nel frontend, come già avveniva per la admin key: niente localStorage, al refresh della pagina si riaccede.

### Registrazione self-service
POST /auth/register, rotta pubblica: SignUp verso Cognito, AdminConfirmSignUp automatico e aggiunta al gruppo users. L'auto-conferma è una scorciatoia dell'esercizio per non dipendere da SES in sandbox (senza identità verificata non invia email).
Un utente appena registrato non ha macchine: login valido, dashboard vuota con messaggio esplicito.
La UI di registrazione è implementata: RegisterView specchia LoginView (rotta /register pubblica nel guard del router, hint della policy del pool, validazione client limitata ai campi vuoti e alla lunghezza minima; la policy completa resta a Cognito). Al successo il login viene raggiunto con un messaggio via query param, l'URL ripulito con router.replace. Nessuno storage: coerenza con la sessione solo in memoria.

### Riscatto self-service
POST /devices/:deviceId/claim, solo gruppo users, due vie entrambe valide:
- prenotazione: la riga pending con owner nullo o già proprio viene riservata (idempotente); l'ownership nascerà all'hook al provisioning.
- presa di possesso: una macchina già provisionata (riga claimed) senza intestatario passa all'utente, owner e UPSERT device_ownership nella stessa operazione atomica.
Esiti distinti: riga assente 404, pending o claimed di altri 403, già propria idempotente.
In dashboard la sezione "Ottieni macchina" è visibile solo agli users: input deviceId, notice di esito.
Il provisioning non attende l'utente: la macchina reale va online e si attiva da sola appena accesa. Il riscatto arriva prima o dopo, il modello regge entrambi. In produzione l'identificatore non è un nome scelto dall'utente ma un id univoco della macchina, ad esempio da QR code sul corpo: si scansiona o si digita, il flusso non cambia.

### Ruoli via gruppi
Due gruppi Cognito: admins e users. Il claim cognito:groups nel JWT alimenta un guard per ruoli nel backend.
- admins: vede e opera su tutte le macchine, gestisce onboard-list, assegna e riassegna le macchine agli utenti.
- users: vede e comanda solo le macchine che gli appartengono (telemetrie, shadow, desired). Onboard vietato.

### Ownership in Postgres
Tabella device_ownership: una macchina appartiene a un solo utente, un utente può avere più macchine. Il filtro è per device_id, la relazione user è il sub Cognito.
La riga nasce così:
1. riscatto utente su riga pending: la riga viene riservata, l'ownership nasce all'hook al provisioning.
2. al provisioning: l'hook Lambda claima la riga pending e, se l'owner è non nullo, crea la ownership nella stessa transazione dell'UPDATE. Il budget dell'hook resta nei ~5s, un secondo write su Postgres è trascurabile.
3. riscatto utente su macchina già provisionata: riga claimed senza intestatario, owner e ownership passano all'utente in modo atomico.
4. da admin: PUT /devices/:deviceId/owner per assegnare o riassegnare una macchina già provisionata.
Una macchina provisionata e senza intestatario resta in attesa: nessuno la comanda finché non viene riscattata (o assegnata da admin). IoT non trasporta la reason nel body rejected (limitazione nota): l'hint resta lato emulatore, riga assente o già claimed.
Per gli user il backend filtra la lista devices e verifica la ownership su ogni lettura telemetrie, shadow e su PUT desired. GET /health resta pubblico per la pill di stato nella topbar.

### Validazione JWT
aws-jwt-verify, libreria ufficiale AWS: verifica firma JWKS, issuer e clientId con poche righe, niente passport. Config fail-fast come per le altre variabili: 503 se la config Cognito manca, 401 se il token è invalido (stesso contratto dell'admin key).
Regola imparata sul campo: aws-jwt-verify richiede la proprietà tokenUse; passare tokenUsage viene ignorato silenziosamente a runtime e ogni verify fallisce con 401 sistematici, mentre il type-check non fiata. Le chiavi di configurazione delle librerie di verifica si controllano con un test di verify reale, non solo con la compilazione.

### Fine della static admin key
JWT obbligatorio, nessun fallback: la X-Admin-Key viene eliminata insieme al campo config, ai test del guard e alla UI che la chiedeva. Un solo meccanismo di autenticazione, la superficie d'attacco cala. Aggiornati README backend e .env.example.

### Frontend
LoginView con route /login, guard globale sul router: senza sessione si finisce lì. Retry su 401 con refresh token una sola volta, poi di nuovo al login. La pill della topbar mostra utente e gruppo con logout.
Le view restano le stesse per entrambi i ruoli: admin vede tutte le macchine, user vede solo le proprie nella lista. La pagina di registrazione è arrivata con la RegisterView.

Il flusso del device non cambia: l'emulatore parla MQTT, non HTTP. L'unica modifica lato infrastruttura è il secondo write dell'hook Lambda al claim.
