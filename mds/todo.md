
## ToDo
**Sicurezza**
- [ ] Bastion host per l'ambiente di produzione
- [ ] Messa in sicurezza di RDS
- [ ] RDS Proxy davanti a Postgres
- [ ] Flusso di revoca dei certificati dei device lato backend
- [x] Cognito per la gestione utenti (sprint 3: gruppi admins/users, ownership macchine)

**Affidabilità e qualità del codice**
- [x] Gestione degli errori di scrittura su DynamoDB (sprint 4: SQS DLQ come error action della topic rule)
- [x] SQS DLQ come error action della topic rule telemetria
- [ ] Onboarding transazionale (rollback completo in caso di fallimento)
- [x] Rimozione dei path hardcoded (sprint 4: flag --config + env nell'emulatore)
- [x] Refactor helper emulatore

**Infrastruttura e deploy**
- [ ] Backend su EC2
- [ ] Load balancer e Auto Scaling Group
- [ ] Deploy del frontend su AWS
- [ ] WAF + API Gateway davanti al backend
- [ ] Cognito authorizer al API Gateway
- [ ] Firehose → S3: archivio telemetria oltre il TTL DynamoDB
- [ ] Athena per analisi sul datalake S3
- [ ] GitHub Actions (CI/CD)

**Documentazione**
- [ ] Flusso di generazione della documentazione (Swagger, changelog, ecc.)

**Funzionalità del brief ancora da affrontare**
- [x] Gestione della vendita dell'usato (sprint 4: release, factory reset via shadow, audit provenance)
- [ ] Manutenzione predittiva
- [ ] Autodistruzione (opzionale)
