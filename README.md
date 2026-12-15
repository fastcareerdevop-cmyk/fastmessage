# FastMessage — Bulk WhatsApp & Email Campaign Management System

A full-stack Admin Campaign Management System built with **React + TypeScript + Tailwind CSS** on the frontend and **Node.js + Express + Prisma + PostgreSQL** on the backend.

## Features

- **Admin Sidebar Navigation**
  1. Campaign Dashboard (KPIs, channel-wise & date-wise reports, recent campaigns)
  2. Create Campaign (6-step guided wizard)
  3. Message Templates (WhatsApp & Email templates, dynamic variables, HTML preview, email attachments)
  4. Audience Management (multi-source deduplication, consent/opt-out toggles, Excel export)
  5. Campaign History (searchable history, status filters, View Report, Retry Failed)
  6. Communication Settings (encrypted WhatsApp Business API & SMTP credentials)
- **8-Filter Server-Side Audience Engine**
  - Course, Enrollment Status, Order Date (including Custom Date Range), Lecture Booking, Student Name, Mobile Number, City (search + multi-select), and Attempt — combined with `AND` logic, pagination, sorting, Excel export, and cross-page `Select All`.
- **Background Queue Worker**
  - Supports BullMQ + Redis (`REDIS_URL`) or built-in PostgreSQL-backed async queue with rate limiting, pause/resume, scheduled campaigns, automatic transient retries, failed-message retry, and Meta WhatsApp delivery webhooks.

## Getting Started

### 1. Backend
```bash
cd backend
npm install
npm run db:push
npm run db:seed
npm run dev
```
Backend runs on `http://localhost:5050`.

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```
Frontend runs on `http://localhost:5173`.

### Default Seeded Admin Credentials
- **Email:** `admin@fastcareers.in`
- **Password:** `Admin@123`

## Teleobi in FastMessage

Use the existing FastMessage backend and database. This feature needs no schema or auth migration. A campaign is the event. Send Now queues it immediately and the scheduler queues due campaigns automatically. Enrollment and lecture audiences are available through the existing filters. There is no independent listener for external enrollment or payment changes.

### Provider setup

1. In the existing Teleobi account, confirm sender reuse and inspect the workflow's linked template, language, recipient path and variable order. Book Tracking sends dispatch-specific fields and a positional rowData array. Leave that workflow untouched. If the desired template differs, create a separate workflow on the same sender. No generic text fallback is used.
2. In Message Templates, create the matching approved WhatsApp template. Set the provider template name and language exactly. Example body for an illustrative approved template — Hello {{student_name}}, your {{course}} session is on {{date}}.
3. Configure Teleobi to receive JSON POST requests. Map the recipient to phone or mobile (91 plus ten digits), or phoneNumber (with +). Map parameters to variables in declared order, or to the named fields. For the example, variables[0] is student_name, variables[1] is course and variables[2] is date. Ask Teleobi to deduplicate on eventId if supported. The adapter sends templateName and languageCode. It includes studentName, courseName and customMessage aliases when mapped. It sends no dispatch rowData or free-form message. No separate API key was present in the reference.
4. Set backend secrets on each server and worker. Locally use backend/.env. On Render use the FastMessage service Environment page. Never use VITE_ variables. Do not copy Book Tracking credentials into source control. An empty map blocks every Teleobi send.

```dotenv
WHATSAPP_PROVIDER=webhook
WHATSAPP_ENABLED=true
WHATSAPP_WEBHOOK_URL=<private HTTPS workflow URL>
WHATSAPP_TEMPLATE_MAP='{}'
```

Only after confirming mappings, replace the empty map. This example assumes a separate lecture workflow and a verified default enrollment workflow. Omit any unverified entry. Put raw JSON without shell quotes in a hosting dashboard.

```dotenv
WHATSAPP_WEBHOOK_URL_LECTURE=<private HTTPS lecture workflow URL>
WHATSAPP_TEMPLATE_MAP='{"lecture_notice:en":{"env":"WHATSAPP_WEBHOOK_URL_LECTURE","fields":["student_name","course","date"]},"enrollment_notice:en":{"env":"WHATSAPP_WEBHOOK_URL","fields":["student_name","registration_id"]}}'
```

Use only placeholders present in the approved body. Supported names are student_name, mobile, course, email, city, registration_id, order_id, enrollment_status, date, amount and custom_message. Step 4 values are shared by the campaign. Date defaults to today in Asia/Kolkata (DD/MM/YYYY). Split campaigns if amounts differ. Use custom_message only as an approved template parameter.

5. Restart the backend and workers. The webhook provider setting pins Teleobi over database defaults. Verify WhatsApp checks configuration locally. Existing legacy database URLs are ignored. If previously stored there, review and rotate them with the sender owner. WHATSAPP_WEBHOOK_VERIFY_TOKEN is only for the existing Meta callback verification flow.
6. Audit any historical consent flags before rollout. Audience Management requires an explicit preference. Only record consent with evidence. Preview and dispatch both check eligibility. Each normalized number gets at most one eligible row per campaign. A new campaign is a new event.
7. After permission for a real send, use Create Campaign, WhatsApp, approved template, manual selection of one consenting test recipient, preview, then Send Now and Test WhatsApp Message. Confirm the displayed number. For regular sending choose immediate or scheduled delivery. Check Campaign History and View Report. Sent means HTTP acceptance only. Teleobi delivery receipts are unverified. Compare with the provider dashboard. Check ambiguous outcomes there before Retry Failed Messages, which retries all failed recipients. A worker interrupted during sending leaves the row claimed for manual reconciliation. Never blindly replay it.

### Offline verification

Use a disposable, seeded PostgreSQL database only. In backend run npm ci, npm run build, npm run db:push and npm run db:seed on the empty test database. Run npm test with WHATSAPP_ENABLED=false and WHATSAPP_WEBHOOK_URL=https://example.invalid. Teleobi tests replace fetch and override endpoints. In frontend run npm ci and npm run build. No live workflow is required.

### Optional Teleobi direct text replies

Keep WHATSAPP_PROVIDER=webhook to select the existing Teleobi adapter. Set WHATSAPP_ENABLED=true and store a newly issued WHATSAPP_API_KEY in Render only. Add this entry to WHATSAPP_TEMPLATE_MAP alongside any existing workflows.

```json
{"support_reply:en":{"mode":"text","fields":["student_name","course"]}}
```

Use an approved FastMessage template named support_reply (provider name), language en, with exactly those placeholders. For example, "Hello {{student_name}}, here is the information you requested about {{course}}." This route sends rendered text, not a WhatsApp template API request. Check the sender associated with the key in Teleobi. Choose one consenting recipient manually, Send Now and enter the actual last incoming WhatsApp time in IST in Step 6. The admin verifies this timestamp against Teleobi. The server checks its age at dispatch. Bulk, scheduled and out-of-window sends require a separate approved webhook route. Verify WhatsApp checks configuration only. Test WhatsApp Message sends a real message.
