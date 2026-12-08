# Admin-Login einrichten (Fehler "Fehler beim Login" / 500)

Damit du dich mit **admin@caisty.com** einloggen kannst, müssen diese Schritte einmalig erledigt werden.

---

## 1. PostgreSQL starten

Die API braucht eine laufende **PostgreSQL**-Datenbank.

- **Windows:** PostgreSQL-Dienst starten (Dienste-App oder `pg_ctl`) oder z.B. [PostgreSQL Installer](https://www.postgresql.org/download/windows/) nutzen.
- **Docker:**  
  `docker run -d -p 5432:5432 -e POSTGRES_USER=caisty -e POSTGRES_PASSWORD=CHANGE_ME_SUPERUSER_PASSWORD -e POSTGRES_DB=caisty postgres:15`
- **Repo `docker-compose.yml`:** Postgres ist auf **127.0.0.1:5432** gemappt, damit `cloud-api` auf dem Host mit `DATABASE_URL=...localhost:5432...` dieselbe DB wie der Container nutzen kann. Danach Migration + Admin-Seed ausführen (siehe unten).
- **Oder:** Eine bestehende Datenbank-URL (z.B. von einem Hoster) in `.env` eintragen (siehe Schritt 2).

---

## 2. Umgebung prüfen

In `apps/cloud-api` muss eine Datei **`.env`** existieren mit mindestens:

```env
DATABASE_URL=postgres://caisty_app:CHANGE_ME_APP_DB_PASSWORD@localhost:5432/caisty
JWT_SECRET=CHANGE_ME_RANDOM_SECRET_AT_LEAST_32_CHARS
PORT=3333
```

- `DATABASE_URL` muss zu deiner laufenden Datenbank passen (Host, Port, User, Passwort, DB-Name).
- `JWT_SECRET` muss gesetzt sein (mind. 32 Zeichen), sonst startet die API nicht.

---

## 3. Migrationen ausführen (falls nötig)

Im Projektroot (oder in `apps/cloud-api`):

```bash
cd apps/cloud-api
pnpm db:migrate
```

Damit werden u.a. die Tabellen `admin_users`, `admin_permissions`, `admin_password_resets` angelegt.

**Hinweis:** Wenn du die Meldung `relation "admin_password_resets" already exists` bekommst, sind die Tabellen bereits vorhanden. In dem Fall Migration überspringen und direkt **Schritt 4 (Seed)** ausführen.

### Migration 027 (Portal Orders — vor Code-Deployment)

Vor dem Deployment von Code, der Phase 7 Sprint 3.1+ enthält, muss **`027_pos_orders_provider_fields.sql`** auf der Ziel-Datenbank angewendet werden (Staging und Produktion **jeweils separat** prüfen).

- Bevorzugt über die reguläre Migration-Pipeline: `pnpm db:migrate` in `apps/cloud-api`.
- Ohne Migration 027 antwortet **`GET /portal/orders`** mit **HTTP 500** (fehlende Spalten auf `pos_orders`).
- Temporärer Fallback, falls `drizzle-kit migrate` an älteren Migrationen scheitert: `pnpm db:apply-027` (führt nur Migration 027 aus).

---

## 4. Admin-User anlegen (Seed)

```bash
cd apps/cloud-api
# Initial password in a private file (one line, at least 12 characters), never on the command line:
pnpm db:seed:admin -- --password-file /path/to/initial-admin-password.txt
```

Legt nur **fehlende** Konten an (admin@caisty.com, siraj@caisty.com, support@caisty.com) mit dem Passwort aus der
Datei; bestehende Konten (Passwort, Rolle, Rechte) bleibt unverändert. Das Passwort wird nie ausgegeben.
Datei danach löschen und das Passwort nach der ersten Anmeldung ändern (SEED.ADMIN.PASSWORD.1).

---

## 5. API und Admin-Frontend starten

**Terminal 1 – Backend:**

```bash
cd apps/cloud-api
pnpm dev
```

Erwartung: Meldung wie „Database connection established“ und Server auf Port 3333.

**Terminal 2 – Admin-Frontend:**

```bash
cd apps/cloud-admin
pnpm dev
```

Admin-App läuft auf http://localhost:5175.

---

## 6. Einloggen

- URL: **http://localhost:5175/login**
- E-Mail: **admin@caisty.com**
- Passwort: das Passwort aus der Seed-Passwortdatei (bzw. das danach geänderte)

---

## Wenn es weiterhin 500 gibt

- Im **Terminal der cloud-api** steht die genaue Fehlermeldung (z.B. DB-Fehler).
- In **Development** steht die Fehlermeldung auch in der Login-Fehlermeldung im Browser.
- Prüfen: Ist PostgreSQL erreichbar? Stimmt `DATABASE_URL` in `.env`? Wurden `pnpm db:migrate` und `pnpm db:seed:admin` ohne Fehler ausgeführt?

## Changing an admin password (ADMIN.AUTH.SECURITY.1)

- Signed-in admins change their own password under **My Account** (`/account`, click the name chip; non-superadmins use the link on the restriction screen). Current password required; new password 12–128 characters; 5 failed attempts per 15 minutes per account are allowed.
- A password change or reset revokes every existing session of that account (tokens carry a keyed password fingerprint). Tokens issued before this change are rejected; sign in again.
- Reset links are delivered by e-mail only. They are never returned in API responses or logged. Without SMTP configured, use My Account instead.
