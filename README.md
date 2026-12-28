<img src="assets/brand/icon.png" width="64" height="64" alt="">

# Dispensario Santísima Trinidad

Next.js 16 (App Router, Cache Components) · Supabase (Postgres + Auth) · Vercel · Tailwind CSS 4 · pnpm

## Getting started

```bash
pnpm install
cp .env.example .env.local      # or: vercel env pull .env.local
pnpm dev                        # http://localhost:3000
```

| Script | What it does |
| --- | --- |
| `pnpm dev` / `build` / `start` | Next.js |
| `pnpm lint` / `pnpm typecheck` | ESLint / route typegen + `tsc` |
| `pnpm test` | Node tests, including isolated Postgres pagination and RLS fixtures |
| `pnpm db:new <name>` | New SQL migration in `supabase/migrations/` |
| `pnpm db:push` | Apply pending migrations to the linked Supabase project |
| `pnpm db:types` | Regenerate `src/lib/supabase/database.types.ts` |

The `db:*` scripts use the Supabase CLI. Run `supabase login` and `supabase link --project-ref xnbinvflvurdpvbctxfh` once first.

## Layout

```
src/
  proxy.ts                    # Next 16 "middleware": refreshes the Supabase session, optimistic redirects
  lib/
    env.ts                    # validated public env vars
    auth.ts                   # data access layer: getCurrentUser / requireUser / getCurrentProfile
    safe-redirect.ts          # ?next= open-redirect guard
    supabase/
      client.ts               # browser client (Client Components)
      server.ts               # server client (Server Components, Actions, Route Handlers)
      proxy.ts                # session refresh used by src/proxy.ts
      database.types.ts       # generated types
  app/
    (auth)/login/             # email + password sign-in / sign-up (Server Actions)
    auth/confirm/route.ts     # email-link + OAuth callback (PKCE code or token_hash)
    auth/error/               # invalid/expired link page
    dashboard/                # admin platform: Inicio, Agenda, Calendarios, Pacientes, Laboratorio,
                              # Contabilidad, Gestión, Miembros, Mi cuenta
    agendar/                  # public booking pages: /agendar (all calendars), /agendar/<slug>
    acceso-pendiente/         # signed-in account with no role yet
  lib/crm/
    roles.ts                  # the four roles and what each may see (single source)
    viewer.ts                 # current member + role from the database
    clinic.ts                 # labels (areas, statuses, payment methods) and America/Caracas dates
    money.ts                  # exact USD/Bs arithmetic, the same rounding as the database
    expenses.ts               # Gastos: pay-out methods, Monday-Sunday weeks, supplier accounts
    data.ts                   # shared reads: agenda, balances, rates, services, professionals
    calendars.ts              # reads of the booking calendars: hours, special days, a week's visits
    schedule.ts               # weekly hours, slot lengths, half hours and month grids (shared)
    form-state.ts             # what Server Actions answer, Spanish messages for DB errors
  lib/booking/                # public booking: calendar reads (service role), phone numbers,
                              # slugs, "add to my calendar" (.ics / Google Calendar)
  lib/bcv/                    # reads the BCV rate (bcv.org.ve, DolarAPI mirror) and records it
  app/api/cron/bcv/           # the daily job that runs it (Vercel Cron, see vercel.json)
  lib/lab/                    # Laboratorio: the test catalog, reference intervals and flags, formulas,
                              # report checks, the branded PDF (pdf/), sending it by WhatsApp and
                              # dictation (dictation*.ts: Claude's prompt, checks and merge)
  components/lab/             # the report builder, the printed boleta, the delivery actions,
                              # the dictation dialog (dictation/)
  app/imprimir/               # the printable boleta, outside the platform's frame
  lib/whatsapp/               # WhatsApp through Zernio: API, templates, sending, webhook events
  app/api/whatsapp/           # Zernio's webhook and the end of the connect flow; app/api/cron/whatsapp: reminders
  components/crm/             # platform UI: sidebar, cards, badges, icons, forms, rate form,
                              # select / date-picker / modal (the platform's pickers and dialogs)
supabase/
  config.toml                 # local stack config (`supabase start`)
  migrations/                 # source of truth for the schema
```

## Auth rules

- On the server, check identity with `getCurrentUser()` / `requireUser()` from `@/lib/auth`. They use `supabase.auth.getClaims()`, which verifies the JWT. Never trust `getSession()` on the server.
- `src/proxy.ts` only does optimistic redirects. Every page, Server Action and Route Handler must still check auth itself, and RLS is the final gate.
- With Cache Components on, anything that reads cookies (including the Supabase server client) must render inside `<Suspense>`.
- To protect a new route section, add its prefix to `PROTECTED_PREFIXES` in `src/lib/supabase/proxy.ts` *and* call `requireUser()` in it.

## Admin platform

`/dashboard` is the clinic's admin platform: accounts and roles, patients, the agenda, the price list, the daily BCV rate and payments.

- **Roles.** Each member has one role on `profiles.role` (`doctor`, `director`, `staff`, `admin`); what each may see is defined once in `src/lib/crm/roles.ts`. A signed-in account with no role lands on `/acceso-pendiente`. Members cannot change their own role: only administrators can, from Miembros (`set_member_role`).
- **No public sign-up.** Administrators create accounts in Miembros ("Crear cuenta") and can give a member a new temporary password there. Both use `SUPABASE_SECRET_KEY` on the server (`src/lib/supabase/admin.ts`), set in Vercel. The very first administrator is created by hand: add the user in Supabase → Authentication, then `update public.profiles set role = 'admin' where email = '…'`. `scripts/create-members.mjs` does the same from a terminal. Turn off "Allow new users to sign up" in Supabase → Authentication so the API matches the UI.
- **Passkeys.** Members add them in Mi cuenta and can then use "Entrar con passkey". In Supabase → Authentication, enable passkeys and set the relying party ID to the production domain (no scheme) and its origin to `https://<production-domain>`. Passkeys are bound to that domain, so they do not work on preview deployments.

## Platform and partner clinics

The database holds several clinics: the main one (Santísima Trinidad) and its partner clinics. `/plataforma` is the layer above them, for the few people who run the platform (`platform_admins`).

- **Clinics.** `clinics` has one row per clinic; exactly one is `is_primary`. Every table of clinic data carries `clinic_id`, and every member belongs to one clinic (`profiles.clinic_id`).
- **Isolation.** Each of those tables has a restrictive RLS policy, `tenant_isolation`, ANDed with the policies that decide what each role sees: a row is reachable only from its own clinic. `clinic_id` is never written by members; it defaults to `current_clinic_id()`, and rows that hang from another row copy it from their parent (`tenant_inherit`). `tests/platform-clinics.test.mjs` runs two clinics side by side.
- **Above RLS.** A `security definer` function, and anything the server runs with the service role (`createAdminClient()`), sees every clinic. Each one must name the clinic itself: filter by `clinic_id`, or start from a row whose clinic is known (a calendar, a lead, a report). The service role has no clinic of its own, so an insert without one fails.
- **Platform administrators** see every clinic in `/plataforma`, create clinics, open accounts in them and switch their features. "Entrar" sets `platform_admins.active_clinic_id`: from then on they work inside that clinic as its administrator, and the dashboard says so. `scripts/create-members.mjs` gives the first one access; more are added in Plataforma → Equipo.
- **Features.** `clinics.features` lists what a clinic uses (`src/lib/crm/features.ts`): online booking, laboratory, dictation, expenses and reports, leads, campaigns, WhatsApp. A feature that is off leaves the sidebar, its pages answer "not active" (`FeatureGate`, the layout of each feature's folder) and its tables answer nothing (`clinic_feature_on` in `tenant_isolation`). Agenda, patients, payments, prices and members are always on.
- **Main clinic only, for now.** Laboratory (reports print the main clinic's letterhead) and WhatsApp (one Zernio profile holds one number) cannot be switched on for a partner clinic yet (`MAIN_CLINIC_ONLY`). The database and the WhatsApp code already route by clinic.
- **Public pages.** The main clinic keeps `/agendar` and `/informacion`. A partner clinic's are `/c/<slug>/agendar` and `/c/<slug>/informacion`, with its own name and contact details (`src/lib/booking/contact.ts`); a calendar opened under the wrong one is redirected to its own.
- **Deploying the migration.** `20261203210000_platform_clinics.sql` and this code depend on each other: apply the migration and deploy together, at a quiet hour.

## Agenda, prices and payments

- **Patients** are registered by the front desk (`staff`) and administrators, from Pacientes or straight from "Nueva cita". Doctors see only patients they have a service with.
- **Appointments** are one visit of one patient. A visit carries one or more services (`appointment_items`), each with its own professional (a member with the `doctor` or `director` role) and price, so one visit can have a consultation, a lab test and a dental cleaning with three different people. Doctors see the visits where they have a service.
- **Prices** are the centre's, in US dollars, set by administrators in Contabilidad › Tarifas (`services`). A booked service copies that price (`list_price_usd`); the front desk may charge another one (`price_usd`) and the original stays on record. Changing a price affects new bookings only.
- **BCV rate.** One rate per day (`exchange_rates`, Bs per dollar, stored with the BCV's 8 decimals and shown with 2; conversions use the full figure), fetched automatically:
  - The BCV publishes each afternoon the rate of its next business day, its *fecha valor*: Friday's publication is Monday's rate. Weekends and holidays have no rate of their own and use the last fecha valor before them.
  - `lib/bcv/sync.ts` reads bcv.org.ve and records the published day and today, plus tomorrow when it is a Saturday or Sunday (`record_official_rate`, service role only). If the BCV site fails it uses the [DolarAPI](https://ve.dolarapi.com) mirror, which keeps the BCV history by fecha valor (`source` = `bcv` or `dolarapi`).
  - bcv.org.ve serves an incomplete certificate chain, so the missing Sectigo intermediate is bundled in `lib/bcv/sectigo-r36.ts`. TLS verification stays on.
  - **When it runs.** Vercel Cron calls `/api/cron/bcv` twice a day (`vercel.json`): at 01:10 UTC (about 21:10 in Caracas, after the BCV has published the next day's rate) and at 10:10 UTC (about 06:10, as a safety net before opening). On the Hobby plan each job fires at some point within its hour. A page that needs today's rate also fetches it on the spot when it is missing, and the front desk has a "Traer la tasa del BCV" button.
  - A rate typed by hand (`set_exchange_rate`: the front desk today's, administrators any day's) is never replaced by the job. The official figure is kept beside it (`official_bs_per_usd`) and the screens point out any difference.
  - The route needs `CRON_SECRET` (Vercel sends it as a bearer token) and `SUPABASE_SECRET_KEY`.
- **Payments** are taken today, at today's rate, in the currency received: cash or Zelle in dollars, pago móvil, punto, transferencia or cash in bolívares. The database derives the other currency (`payments_apply_rate`, `payment_method_currency`) and refuses a payment above the balance. Correcting a day's rate recalculates every payment of that day, so a day never mixes two rates. Payments are never edited: administrators void them with a reason (`void_payment`). Balances are in dollars (`appointment_balances`).
- **Cashea** (buy now, pay later). The patient pays an *inicial* in the centre and Cashea finances the rest, which the patient pays in cuotas that Cashea guarantees. The front desk enters the Cashea order number, the order total in dollars and how the inicial was paid.
  - `record_cashea_payment` records both parts in one transaction. The inicial is a normal payment with its own method. The financed rest is a payment with method `cashea`, in dollars, which settles the visit.
  - Both lines carry the order number (`cashea_order`).
  - Contabilidad shows the financed amount apart from money actually received, since it reaches the centre later in cuotas.
- The clinic's calendar is America/Caracas time, in the database (`clinic_today()`, `appointments.starts_on`) and on the screens (`lib/crm/clinic.ts`).

## Calendarios and online booking

Each professional (a member with the `doctor` or `director` role) can have one booking calendar, with a public link the centre sends to patients: `/agendar/<slug>`. `/agendar` lists every calendar that takes bookings.

- **Calendarios** (`/dashboard/calendarios`). Everyone sees the calendars, a doctor only their own ("Mi calendario"); administrators create and edit them (`manageCalendars` in `roles.ts`, `can_manage_calendars()` in the database). Each calendar has three views:
  - **Semana**: the week in a grid, the professional's hours in white and the rest hatched, each visit in its status colour (online bookings carry a globe). The front desk and administrators get a "+" on every free half hour, which opens Nueva cita with the day, time and professional filled in.
  - **Horario**: the weekly hours (one or more ranges per day, on half hours) and the special days: a day off, or other hours on one date, which replace that date's weekly hours.
  - **Servicios y reservas**: the services patients can book, each with **30-minute or 1-hour slots**, whether the calendar takes bookings (a paused one asks patients to write on WhatsApp), the specialty and intro patients read, the minimum notice, how far ahead and the link.
- **Slots** last as long as the service and follow each other from the start of each range: in 07:30–12:00 a 1-hour service is offered at 07:30, 08:30, 09:30 and 10:30, a 30-minute one every half hour. A slot is free when it is past the minimum notice and within the horizon and overlaps no visit of the professional (cancelled and no-shows do not count), whoever booked it. The rules live in the database (`calendar_windows`, `calendar_free_slots`), so the page and the booking use the same ones.
- **Booking.** The patient picks a service, a day and a time, then gives the patient's cédula (V or E) or passport. A document the centre knows books straight away with that patient's record; a document is one person, so a family that shares a phone still books each child on their own record. A new document asks for name, last name, email and mobile and registers the patient with it (`patients.source = 'online'`). A child without a cédula is booked by WhatsApp. The patient's note goes on the visit (`appointments.patient_notes`); the visit is `scheduled` with `source = 'online'`, for the front desk to confirm.
- **Privacy.** Patients have no account and never reach the database directly: the pages and the booking action call `booking_calendar`, `booking_directory` and `book_online` with the service role (`SUPABASE_SECRET_KEY`), and those functions are not executable by `anon` or members. They return public information and statuses only, never anything about a patient, and an unverified visitor can only add a visit to a record, never read or change it. Documents follow the patients form's rules (a cédula has 5 to 10 digits, a passport 4 to 15 letters and digits; `src/lib/booking/document.ts` mirrors them), and a new patient's mobile is checked and kept in international form too (`patients.phone_e164`, from `normalize_phone()`).
- **Abuse limits** (`book_online`): 12 attempts per client in 15 minutes and 40 a day (by a keyed hash of the IP, never the IP itself; `booking_attempts`, kept two days), 20 online bookings per calendar per hour, 3 upcoming online visits per patient, and one booking at a time per calendar (an advisory lock), so two patients cannot take the same slot.
- Without `SUPABASE_SECRET_KEY` the booking pages show a WhatsApp fallback instead of failing.

## Laboratorio

**Laboratorio** (`/dashboard/laboratorio`) is where the lab's result reports are built and handed out. It replaces the clinic's Excel boletas for hematología, química, hepatitis, cultivos and the qualitative and quantitative "formato corto" exams.

- **Who.**
  - Doctors and administrators build, validate and correct reports (`labReports` in `roles.ts`, `can_build_lab_reports()` in the database). A doctor reports only on their own patients, as everywhere else.
  - Everyone who sees the patient can open a validated report, print it and send it.
  - To let the medical director build reports too, add `director` to both.
- **Building a report.**
  1. Nuevo informe: find the patient, or start from Pacientes or from a visit with a bioanálisis service ("Cargar resultados"). Then link the visit of the sample, if there is one.
  2. Add exams. Profiles mirror the clinic's sheets: Hematología completa, Perfil de rutina, Orina completa, Examen de heces, VDRL/HIV/PCR/R.A., Coagulación and the rest. Single tests come from a searchable catalog of about 200, and a test can also be typed by hand.
  3. Type the results. Enter moves to the next one, as in the spreadsheet. Numbers follow the Venezuelan format (`13,5`, `145.000`). Usual answers come as chips or lists (NEGATIVO/POSITIVO, `0 - 2 x CMP`…) and any text is accepted.
  - **Flags.** Each result is flagged ↑ alto, ↓ bajo or • anormal as it is typed, against the patient's interval by sex and age, as the sheets' `IF(SEXO=…)` did. Any flag or reference can be overridden for one report.
  - **Formulas.** These are computed as in the sheets: Hb, VCM and HCM from the Hto, CHCM, LDL (Friedewald), VLDL, bilirrubina indirecta, globulina and A/G, índices de riesgo, PT (actividad, razón, INR), índice de Katz, TIBC and saturación.
    - The hematology ones copy the clinic's workbook ("Proyecto Boleta NUEVA IMAGEN hematologia.xls", sheets `hem`, `hem+vsg` and `hto-hb`), where only the Hto is typed: Hb = Hto × 0,315 + 0,2; red cells (hidden) = Hto × 110.000 + 355.000 per mm³; VCM = Hto / red cells × 10⁷ + 3; HCM = Hb / red cells × 10⁷; CHCM = Hb × 100 / Hto. Results feed the next one unrounded, as in the sheet: Hto 38 gives Hb 12,2 · VCM 86,8 · HCM 26,8 · CHCM 32,0.
    - When Glóbulos rojos are counted and typed, VCM and HCM use the count instead (Hto × 10 / GR, Hb × 10 / GR). A measured Hb, or any other figure, is typed over the computed one ("Editar").
  - **Suggestions.** Reports started before these rows were computed keep them as they were: Hb offers the estimate as a suggestion and "Volver a calcularla" switches a row to computed.
  - **Hepatitis.** Search for “hepatitis” under Serología to add Hepatitis A y B, Hepatitis A, B y C or Hepatitis A, B y C + Chagas. The profiles follow `FORMATO PARA HEPATITIS (NEW).xls` in order, with HBsAg and anti-HBc first, then hepatitis A IgG and IgM, hepatitis C IgM and Chagas (Machado Guerreiro) where included. Staff can also select or dictate individual markers. The workbook supplies no reference ranges for the five hepatitis markers. They start blank, accept NEGATIVO or POSITIVO and print only when answered. Presupuesto accepts prices for profiles and individual tests.
  - **Cultivos.** Search for “cultivos” to add Urocultivo, Cultivo de secreción uretral, Cultivo de exudado faríngeo or a standalone Antibiograma. Each culture includes an optional antibiogram. The three urine sheets in `CULTIVOS.xls` share one profile for positive and negative findings. Staff enter the count in UFC/mL, including bounds such as `> 1.000.000`. The workbook calculates dates and times only. Staff choose or dictate the findings, including incubation time.
  - **Antibiograma.** “Agregar antibiótico” searches the 57 entries from the two lists in `CULTIVOS.xls`. The editor and dictation review count S (sensible), I (intermedio) and R (resistente) separately for each specimen. The printed report spells out each recorded answer. The same drug can have a different answer for each specimen. Each profile has one price in Presupuesto, including its component rows.
  - **Warnings.** Implausible values ("¿Valor correcto?") and a leukocyte formula that does not add up to 100 % are flagged.
  - **Autosave.** The draft saves itself a moment after typing stops. If another member saved in between, nothing is overwritten (`updated_at` check).
  4. **Revisar y validar** shows what will be signed: results, out-of-range values, empty tests (left out of the report) and the signer. `finalize_lab_report` then locks the report and copies in the patient's data and the signer. Each validated version is kept in `lab_report_versions`. **Corregir** reopens it as revision 2 with a reason, and the new documents say they replace the earlier one. Right after validating, the report page confirms the signature (`?validado=1`) and offers delivery options.
- **Dictation ("Dictar").** Instead of typing, the bioanalyst can read the results aloud: tests and values, the comments of each exam, general observations, the requesting doctor, the patient type and when the sample was taken.
  - The browser turns the voice into text (Web Speech API, `es-VE`: Chrome, Edge and Safari; Firefox shows a text box, where the phone keyboard's microphone also works). The text appears as it is recognised, with the tests already named. In Chrome the speech service is Google's.
  - "Terminar y ordenar" sends the text to `POST /dashboard/laboratorio/<id>/dictado`, which asks Claude to sort it into the catalog (structured outputs constrained to the catalog's keys; prompt in `lib/lab/dictation-prompt.ts`). Each result streams back as soon as Claude writes it (NDJSON) and is checked against the catalog first (`lib/lab/dictation.ts`): house number style, the test's usual answers, plausible ranges. A figure Claude was unsure of, a unit it converted ("plaquetas 250" → 250.000) or an implausible value is marked for review.
  - The review shows every result with the words it came from, its reference and flag for this patient and a field to correct it; any result can be left out. **Aplicar** puts them in the draft (adding the named panels and any missing test; a computed row that was dictated keeps the dictated figure) and the rows glow; **Aplicar y validar** opens the validation dialog. Nothing is saved before applying, and the report still autosaves and is validated as usual.
  - Claude receives the dictated text, the patient's sex and age and the tests already on the report, never the name or the ID. Nothing of the dictation is stored; the server logs one `lab_dictation` line per request with timings and token counts only.
  - Setup: `ANTHROPIC_API_KEY` (server only). Optional `LAB_DICTATION_MODEL` (default `claude-opus-5-5`) and `LAB_DICTATION_EFFORT` (default `medium`). Requests opt into Anthropic's server-side fallback when the model declines. Without the key, "Dictar" explains it is not activated. The catalog prompt is ~20k tokens and stays cached for five minutes: the first dictation after a pause costs about US$0.15, the next ones US$0.02–0.05. Results start arriving after 2–6 s; a long dictation (~25 results) finishes in about 15 s.
- **The signer** is one row, `lab_settings`, seeded with Lcdo. Heriberto M. Arteaga R. (C.I. 11.171.135, M.S.A.S. 9577, Colegio 05-451). Administrators change it at the bottom of Laboratorio. A validated report keeps the signer it was signed with.
- **The signature image.** Administrators can also upload the signer's handwritten signature (PNG or JPG, up to 1 MB) there. It is stored in the private bucket `lab-signatures`, and `lab_settings.signer_signature` holds its path. Only the PDF draws it: the copy sent by WhatsApp and the one members download. It goes only on validated reports signed by the bioanalyst in `lab_settings`. The printed boleta keeps an empty line, because it is signed by hand.
- **Catalog.** Tests, units, reference values and usual answers live in `src/lib/lab/catalog.ts`, taken from the clinic's workbooks. A report copies a test's unit and reference rules when the test is added, so editing the catalog never changes an issued report.
- **Two documents.**
  - **Boleta impresa** (`/imprimir/laboratorio/<id>`). The clinic's half-sheet slip: header, Nº de examen, the patient strip, one table per exam, the signature and the address box. Two slips go on a Letter or A4 sheet with "doblar aquí" marks, or one per page in Media carta.
    - The portada (cover, with the Bioanálisis logo) prints on the back of the first sheet. Print double-sided, flipping on the long edge, then fold with the results inside.
    - Results are paginated so no slip overflows (`paginate` in `components/lab/boleta.tsx`, calibrated in Chrome).
  - **PDF de marca** (`/dashboard/laboratorio/<id>/pdf`, `?descargar=1` to download). The report patients receive, rendered on request with `@react-pdf/renderer` (`lib/lab/pdf`).
    - Layout: the navy band with the mark, a patient card, a summary of what is out of range, the sections with range bars, and the validation and signature.
    - Every page carries the patient, the Nº and "Página x de y".
    - Drafts carry a BORRADOR watermark.
    - Fonts and the mark are in `assets/lab-pdf/` (OFL fonts), traced into the functions by `outputFileTracingIncludes` in `next.config.ts`.
- **Handing it out.** A validated report offers three ways:
  - Print the boleta.
  - Download the PDF.
  - Send it by WhatsApp. The clinic's number sends the template `resultados_laboratorio_clave` with the PDF as its document header.
    - Validation never sends a message, including for corrected revisions. Select **Enviar por WhatsApp** under **Entregar resultados** to send the validated PDF, or **Reenviar por WhatsApp** to send it again.
    - It needs the number connected, the template approved, a reachable mobile number and the patient's WhatsApp consent.
    - Anyone with the PDF can open it without a password. WhatsApp copies omit the signature image.
    - The PDF is uploaded to the private bucket `lab-reports`, and Meta downloads it from a link signed for six hours. The daily WhatsApp job deletes those copies after two days.
    - The message carries no result and no ID number: the first name, the day of the sample, a PDF viewer suggestion and who validated it.
    - **Tracking.** The webhook's statuses land on the delivery (`whatsapp_record_status`, by wamid): sent, delivered, read, or failed later on with Meta's code, shown in Spanish (`failureLabel`). The report page, the patient's page and the list show how far it got. The daily job marks a send cut off mid-way as interrupted.
    - Otherwise the member's phone shares the PDF straight to WhatsApp (Web Share), or a computer opens the patient's chat to attach the downloaded file.
  - Every print, download, share and send is logged in `lab_report_deliveries`, and the list shows what was delivered.
- **Submitting the template.** "Enviar a Meta para revisión" creates missing templates and resubmits corrected `REJECTED` variants with Zernio's PATCH endpoint. Pending and approved variants are left alone. `resultados_laboratorio_clave` includes `public/laboratorio/informe-de-ejemplo.pdf`, a fictitious patient's report, as the review sample. That file must be reachable at `NEXT_PUBLIC_SITE_URL`. The message delivers the requested report and explains how to open it, with no invitation to book another visit. It replaces the unused `resultados_laboratorio` template.
- **Presupuesto** (`/dashboard/laboratorio/presupuesto`). What a patient's exams will cost, before the sample is taken. Migration `20261212211008_lab_quotes`, tested offline in `tests/lab-quotes-db.test.mjs`; the math is in `lib/lab/quote.ts` (`tests/lab-quote.test.mjs`).
  - **Calcular** (every member). Add profiles, single exams or a promotion; Enter in the search adds the first result. The total shows in dollars and in bolívares at today's BCV rate. A line's price can be changed for that quote only, a free concept ("Toma a domicilio") can be added, and exams repeated across lines are pointed out. The quote goes out by WhatsApp (`wa.me` with the text), is copied or shared, or printed on its own sheet. Nothing is saved.
  - **Precios** (administrators, `accounting`). One dollar price per profile and per exam of the catalog (`lab_prices`, keyed by catalog key), edited as a price book and saved in one go through `set_lab_prices()`. A profile without its own price costs the sum of its exams when all have one. Computed results (LDL, CHCM, INR…), the parts of an urine or stool exam and PT/PTT timings take no price of their own; a one-exam profile ("Glicemia") is priced as the exam.
  - **Promociones** (administrators). Saved groups of profiles and exams (`lab_promotions`) with a special price, or at the sum of their items when it is empty, an optional last day and an on/off switch. Offered ones show as tiles in Calcular, with the saving.
- **Server maintenance.** `node scripts/review-lab-template.mjs` reads the current lab template from Meta through Zernio. Add `--submit` to create it if missing or resubmit it if rejected. Run where the clinic's Zernio and Supabase server credentials are already configured. The script verifies the connected account and public sample PDF, uses the app's template definition, and saves Meta's readback to `whatsapp_templates`. It never sends a patient message. A successful submission means the template is under review; only Meta can approve it.

## WhatsApp

Confirmations and reminders to patients, and alerts of new visits to doctors, go out from the clinic's own number through [Zernio](https://zernio.com), a Meta Tech Provider, with **Coexistence**: the number stays in the WhatsApp Business app on the front desk's phone and works on the WhatsApp Cloud API at the same time. Messages are mirrored both ways, so the front desk sees every automatic message, and the patient's answer, in the app.

- **What goes out.** A confirmation when a visit is booked (online or in Nueva cita) and a reminder one hour before the visit (`/api/cron/whatsapp/reminders`). A visit whose confirmation went out less than three hours before it starts gets no reminder, since the confirmation is still fresh.
  - **Timing.** Vercel Cron on the Hobby plan runs once a day, so the database calls the reminders route every five minutes (pg_cron + pg_net, migration `20261111205916_whatsapp_reminder_schedule`). Each run queues the visits starting 15 to 60 minutes from now (`whatsapp_queue_reminders`), so a reminder leaves 55 to 60 minutes before. The request carries a token kept in Vault (`whatsapp_reminders_token`) and checked by `whatsapp_reminders_token_ok`; `Bearer $CRON_SECRET` also works, to run it by hand. Runs are listed in `cron.job_run_details` and the answers in `net._http_response`.
  - The daily job (`/api/cron/whatsapp`, Vercel Cron at 20:30 UTC) refreshes the templates' status, sends anything left pending and cleans up.

  Both messages are UTILITY templates (`lib/whatsapp/templates.ts`) with three buttons:
  - **Confirmar asistencia** makes the visit `confirmed`.
  - **Cancelar cita** makes it `cancelled`, which frees the slot.
  - **Reprogramar** changes nothing; the front desk follows up in the chat.

  `whatsapp_apply_reply` applies the answer. When two visits are pending, a tap could be about either, so it changes nothing. A short text answers each tap. Messages never carry the cédula (Meta's policy forbids ID numbers) or the service.
- **Alerts to doctors.** As soon as a visit is booked with a doctor or the medical director (online, in Nueva cita, or when they are added to a visit or given one of its services), the clinic's number sends them the `nueva_cita_medico` template: the patient's name, the day, the time and their services on the visit, never the cédula, the phone or the patient's notes. Only doctors with a number in Administración › WhatsApp › Avisos a médicos get them (`whatsapp_doctor_phones`, administrators only, added with the doctor's consent), one per doctor and visit.
  - A trigger on `appointment_items` (`whatsapp_queue_doctor_alert`) queues the row in `whatsapp_doctor_alerts`. It never makes a booking fail.
  - Every booking path then calls `deliverDoctorAlerts`, after the response; the daily job sends whatever is left over.
  - Statuses arrive through the same webhook (`whatsapp_record_status` updates whichever table has the wamid). The visit's WhatsApp card shows them, without the number.
  - With Coexistence, each alert also appears in the front desk's app, in the chat with that doctor, and a doctor's reply lands there.
  - The "Aviso al médico al agendar" switch pauses them all.
- **Who gets them.** Patients with `whatsapp_consent = true` and a mobile number (`whatsapp_reachable`). The online booking form has one checkbox, required to book: it accepts the use of the details and the WhatsApp messages (confirmation, reminder and lab results). `bookOnline` refuses a booking without it, and `whatsapp_queue_online_booking` records the consent. The front desk records the answer in the patient form. There is one message per visit and time (`whatsapp_messages`, unique), and no message text is stored. The clinic's Zernio profile has zero content retention too.
- **Pieces.**
  - `lib/whatsapp/zernio.ts`: the API calls.
  - `send.ts`: queue (database functions `whatsapp_queue_*`) and send; each row is claimed before sending.
  - `webhook.ts` behind `/api/whatsapp/webhook`: signed events, deduplicated in `whatsapp_webhook_events`. They carry delivery statuses, button answers, disconnections and template reviews.
  - `/api/whatsapp/callback`: the end of the connect flow. It checks a state cookie, the administrator and the account.
  - **Administración › WhatsApp**: connect, templates, switches and the latest messages.
  - The WhatsApp card on each visit, which can also send or retry the confirmation, and lists the doctors' alerts.
- **Setting up Zernio**, once, from a trusted machine, with a full-access key of your Zernio team owner:

  ```bash
  ZERNIO_ADMIN_KEY=<full-access key> SITE_URL=https://<production-domain> node scripts/zernio-setup.mjs
  ```

  Setup finds or creates the clinic profile and requests zero content retention. It checks for an active, signed webhook on the production URL, scoped to that profile and all its accounts. If setup reports a missing subscription, create or correct it in the [Zernio webhooks dashboard](https://zernio.com/dashboard/webhooks) using the URL, profile ID and seven event names printed by the script. Rerun setup to read the webhook secret and issue a profile-scoped API key. It prints `ZERNIO_API_KEY`, `ZERNIO_PROFILE_ID` and `ZERNIO_WEBHOOK_SECRET` for Vercel. Existing installations keep their credentials when upgrading.
- **Connecting the number.**
  1. Open Administración › WhatsApp › Conectar WhatsApp, with the clinic's phone at hand. Follow the authorization link to Meta’s Embedded Signup. Log in with Facebook, type the number, then scan a QR code from WhatsApp Business (Settings › Linked devices).
  2. Turn off two-step verification in the app first; turn it back on afterwards.
  3. Press "Enviar a Meta para revisión" to submit the templates; it sends only those Meta has not seen yet, so press it again after a new template is added. Nothing is sent until Meta approves a template, which takes minutes to 24 hours. The `whatsapp.template.status_updated` webhook and the daily job keep the status current.
- **Coexistence limits.**
  - Broadcast lists are disabled in the app, and disappearing and view-once messages are off.
  - The profile photo is managed in the app.
  - WhatsApp for Windows cannot be linked; WhatsApp Web can.
  - The phone must open the app at least every ~14 days, or Meta disconnects the number. `account.disconnected` shows that on the WhatsApp page, and nothing is sent until an administrator reconnects.
  - To leave Coexistence, use the phone: Settings › Account › Business Platform › Disconnect.
- **Costs.** Meta bills each delivered template to the clinic's WhatsApp Business Account, the doctors' alerts included: about US$0.0113 per utility message for Venezuela, charged in dollars to a card in Meta Business Suite. Answers to a patient's tap are service messages: 1,000 a month free per number. Zernio adds no markup to Meta's fees.

## Leads and campaigns

**Crecimiento** in the sidebar: **Leads** (front desk and administrators) and **Campañas** (administrators). Migration `20261203150000_leads_crm`, tested offline in `tests/leads-crm.test.mjs`.

- **Where leads come from.**
  - The public form **`/informacion`**, the landing page for ads. `?c=<code>` credits the lead to a campaign; without one, `utm_source` names the channel. `capture_lead` (service role only) creates the lead, or updates the open lead with the same mobile, and rate-limits by a keyed hash of the IP. A hidden field catches bots.
  - "Nuevo lead" in Leads, for calls, Instagram DMs and walk-ins.
  - WhatsApp: with "Crear un lead con cada número nuevo que escriba" on (Administración › WhatsApp), a number that is neither a patient, a doctor nor a lead and writes to the clinic becomes a lead. That's for click-to-WhatsApp ads.
- **Pipeline.** Nuevo → Contactado → Interesado → Cita agendada, then **Paciente** or **Perdido**. Drag cards on the board, or use the stage bar on the lead's page. A lead becomes a patient only by being linked to one: "Convertir en paciente" (the patient form, prefilled), "Unir al paciente" when a patient already has that mobile, or on its own when a patient is registered or books online with the lead's mobile (`patients_link_lead`). A converted lead stays won. Stage changes, notes, calls and consent changes are logged in `lead_activities`.
- **WhatsApp with leads.** When a lead accepts WhatsApp (the form's checkbox, or "Acepta" on their page), the `bienvenida_lead` template goes out at once. When they write back, the 24-hour window opens and the lead's page works as a chat (free text, `sendLeadText`). After 24 hours only `seguimiento_lead` can be sent. Both templates are **MARKETING** (Meta bills them at the marketing rate) and have two quick replies. They are submitted with the others from Administración › WhatsApp. "BAJA" or "STOP" withdraws consent.
  - **Unlike patients' messages, a lead's conversation text is stored** (`lead_messages`), so the front desk can read it back. Only numbers that are leads (or turn into one) are stored; a patient who never was a lead is not.
  - Statuses arrive through the same webhook (`lead_message_record_status`). "Bienvenida a los leads" in the switches pauses every lead message.
  - After conversion the conversation stays on the lead's page, linked from the patient's page ("Llegó por").
- **Campaigns.** Each campaign has a channel, dates, an optional budget and a code for its link. Spend is logged by day or week (`ad_spend`, administrators only). `campaign_report(from, to)` counts the leads that arrived in the period, those that booked or became patients, the period's spend, and what those patients paid after converting (non-voided payments). From that come cost per lead, cost per patient and return.

## Database rules

- Every schema change is a migration in `supabase/migrations/`. Do not edit the schema from the dashboard.
- The project's migration history must list exactly the files in `supabase/migrations/`, or `pnpm db:push` refuses to run. A migration applied any other way (for example through the Supabase MCP `apply_migration` tool) is recorded under the time it ran, so name its local file with that version.
- History from before the `20261108195127` baseline belongs to an earlier schema. It is archived in the database in `supabase_migrations.schema_migrations_pre_baseline` and is not part of this repo.
- A new table of clinic data gets `clinic_id` (default `public.current_clinic_id()`, or `tenant_inherit` from its parent) and the `tenant_isolation` policy. See "Platform and partner clinics".
- Every table in `public` gets RLS plus explicit policies. The project also has an event trigger that turns RLS on for new tables automatically.
- `public.profiles` is created automatically for each new auth user by the `on_auth_user_created` trigger.

## Environments

| | Supabase | Vercel |
| --- | --- | --- |
| Project | `DST` (`xnbinvflvurdpvbctxfh`, eu-central-1) | `dispensario-santisima-trinidad` |
| Env vars | — | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SITE_URL`; server only: `SUPABASE_SECRET_KEY`, `CRON_SECRET`, `ZERNIO_API_KEY`, `ZERNIO_PROFILE_ID`, `ZERNIO_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY` (lab dictation; optional `LAB_DICTATION_MODEL`, `LAB_DICTATION_EFFORT`) |

Pushes to `main` deploy to production. Other branches and PRs get preview deployments.

In Supabase → Authentication → URL Configuration, set **Site URL** to the production domain. Add these to **Redirect URLs**:

```
http://localhost:3000/**
https://<production-domain>/**
https://*-<vercel-team-slug>.vercel.app/**
```

## Performance

Apply `20261111144611_paginate_patient_and_lab_lists.sql` before deploying the new patient and laboratory pages. It adds three caller-authorized RPCs and indexes. The application expects those RPCs; they are tested against isolated Postgres fixtures, not automatically applied to the hosted database.

Patients and reports show 50 records per page, with one extra row to detect the next page. Patient visit history has separate upcoming and past pages; its count and amount owed cover the full visible record. Search waits 350 ms after typing stops, preserves filters, and returns to page one. Laboratory search filters patients inside Postgres, so it can find a patient beyond the former 200-result lookup limit.

The 31-item performance checklist is covered as follows. “Existing” means the app or platform already supplies it; it does not claim a measured production speedup.

| # | Recommendation | Implementation or remaining scope |
| --- | --- | --- |
| 1 | Loading skeletons | Dashboard route/frame skeletons added; page-level Suspense skeletons retained. |
| 2 | WebP / AVIF | Both formats enabled. Supabase avatars are resized; legacy external images retain an unoptimized fallback. |
| 3 | Deduplicate API calls | Lab reads use request-scoped React cache. Concurrent BCV requests share one in-flight sync. |
| 4 | Debounce searches | Patient/report searches wait 350 ms and cancel pending timers on unmount. |
| 5 | Paginate results | Patient directory, lab reports, and patient visit history now have bounded pages. Day-based agenda/accounting reads retain their existing limits. |
| 6 | CDN assets | Existing Vercel static delivery; public routes no longer run session refresh. |
| 7 | Queue slow work | Existing durable WhatsApp queues remain. Sends run four at a time per queue with atomic claims. Lab validation still waits for delivery to preserve its existing recovery path. |
| 8 | Avoid N+1 reads | Existing joined patient/service reads retained; report search and patient filtering now run in one database request. |
| 9 | Compression | Existing Next gzip retained; verified on the production server. Vercel manages edge compression. |
| 10 | Redis caching | Not added. No measured shared read bottleneck warrants a new cache service; clinical reads stay fresh and scoped to the caller. |
| 11 | Remove unused dependencies | Existing dependencies all have callers. OpenTelemetry peers and Speed Insights support monitoring; PGlite is test-only. |
| 12 | External API deadlines | Server Supabase calls have 30-second deadlines. Zernio retains 20 seconds; BCV has total deadlines and cancellation, including its 9-second on-demand sync. |
| 13 | Stream AI tokens | The lab dictation route streams each result as Claude writes it (NDJSON), so the review fills while the answer is written. |
| 14 | Optimistic UI | Existing draft edits/autosave and avatar previews retained. Payments, bookings and report validation wait for confirmation. |
| 15 | Lazy-load images | Next Image lazy loading retained, including sized avatars. Hero image priority remains explicit. |
| 16 | Parallel requests | Report counts and explicitly selected report lists load together. Reminder queues, doctor alerts and cleanup run concurrently. |
| 17 | Query indexes | Migration adds unique ordering keys and indexes for report lists and patient history. |
| 18 | OpenTelemetry | `src/instrumentation.ts` records spans lasting at least one second to runtime logs. Logs contain duration, operation and trace IDs, without URLs, query terms, span events or patient details. No external trace exporter is enabled. |
| 19 | Server near database | `vercel.json` selects `fra1`, matching the existing Supabase `eu-central-1` database. Takes effect on deployment. |
| 20 | Server/build rendering | Existing Server Components, static marketing pages and partial prerendering retained. |
| 21 | Defer third-party scripts | Speed Insights loads after hydration with a deferred script on Vercel deployments. |
| 22 | Split JavaScript | Existing route splitting plus on-demand lab catalog dialog, print preview and server PDF renderer. |
| 23 | Limit long-list rendering | Pagination bounds the patient/report DOM. No virtualization dependency is needed for 50-row pages. |
| 24 | Select required columns | Patient search returns only list fields; lab settings and deliveries use explicit projections. The lab RPC returns a table type for PostgREST joins, and the caller projects list fields. |
| 25 | Connection pooling | Existing Supabase HTTP Data API; the app opens no direct Postgres connections. |
| 26 | Avoid extra renders | Memoized/deferred print sheets; hidden desktop previews do not mount on phones. Search inputs do not rerender the page on every keystroke. |
| 27 | Browser asset caching | Public `/images/*` cache for one day with background revalidation; hashed Next assets retain immutable caching. No cache headers were added to private records. |
| 28 | Multiple instances | Existing Vercel Fluid Compute and elastic concurrency. No custom load balancer or extra paid infrastructure added. |
| 29 | Self-host fonts | Existing `next/font` hosting and restricted font styles/weights retained. |
| 30 | Real-user monitoring | Speed Insights component added to the existing Vercel project. URLs are reduced to route patterns; identifiers, searches and fragments are removed. Production collection must be checked after deployment. |
| 31 | Mobile/slow-network testing | Repeatable headless smoke test uses a 390px viewport, 150 ms latency, 1.6 Mbps download and 4× CPU throttling. Authenticated clinical workflows still need an authorized test account. |

On the shared VPS, run checks through `heavy`, one at a time. `heavy pnpm test` runs its test files sequentially and creates no production data. The SQL fixtures cover tied ordering, more than 200 matching patients, more than 100 visits, debt totals, RLS and anonymous access. A real database rollout still needs migration-history verification and a post-migration smoke test before production deployment.

For monitoring, filter Vercel runtime logs for `"event":"slow_span"` and correlate `traceId`. Speed Insights supplies browser measurements once the deployment receives traffic. These are separate from the local smoke checks; local timings are not production benchmarks. See [Vercel Speed Insights configuration](https://vercel.com/docs/speed-insights/package) and [function region configuration](https://vercel.com/docs/functions/configuring-functions/region).
