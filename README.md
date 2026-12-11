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
