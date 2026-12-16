# Placely — Student Placement Management System

**Your Campus. Your Career.**

Placely is a full-stack university placement and recruitment management platform built with **Node.js**, **Express**, **MySQL 8.0**, and a responsive vanilla **ES Modules + Bootstrap 5.3.3** frontend. Originally evolved from a relational MySQL placement database, Placely now provides complete end-to-end workflows for Students, Recruiters, Placement Officers (Admins), and Public Visitors — including deterministic, privacy-preserving career intelligence features.

---

## Core Product Areas & Modules

### 1. Public Website (`public/`)
- Landing page with live placement statistics, opportunity search, company showcase, and announcements
- Public Jobs & Internships directory (`/jobs.html`)
- Verified Companies showcase (`/companies.html`)
- Placement Insights & privacy-thresholded analytics (`/insights.html`)
- About & rate-limited Contact inquiry form (`/about.html`, `/contact.html`)
- Dedicated Login, Student Registration, and Recruiter Registration pages

### 2. Student Portal (`public/student/`)
- **Dashboard:** Profile completion, application/interview/offer summary, AI Skill Readiness snapshot, and Top 3 AI Recommended Opportunities
- **Profile & Portfolio:** Personal & academic details, semester-wise SGPA/CGPA records, skills, projects, private PDF resume management (up to 10 active resumes, `<= 2 MB`), and on-demand deterministic PDF Resume Analysis
- **Jobs & Eligibility:** Search/filter Campus and Direct opportunities, authoritative eligibility evaluation, full Skill Gap Analysis, and ranked AI Recommendations
- **Applications:** Lifecycle tracking (`Applied` → `Selected` / `Rejected` / `Withdrawn`) with atomic withdrawal
- **Interviews:** Upcoming & completed interview schedules plus an on-demand deterministic Interview Preparation Assistant
- **Offers:** Offer review, authenticated private offer-letter PDF download, and atomic Accept/Reject response with server-side deadline enforcement

### 3. Recruiter Portal (`public/recruiter/`)
- **Dashboard:** Verification-gated hiring funnel overview and quick actions
- **Company Profile:** Company details and verification status tracking (mutations locked to verified recruiters & verified non-legacy companies)
- **Job Postings:** Create/edit Campus and Direct drives, eligible departments, mandatory/optional required skills, and drive lifecycle status
- **Applicants & Candidate Discovery:** Company-isolated applicant review, candidate dossier, status updates, and opt-in talent discovery
- **Interviews & Offers:** Two-step drive → eligible applicant interview scheduling/feedback and offer creation with private PDF offer-letter uploads (`<= 5 MB`)

### 4. Admin Portal (`public/admin/`)
- **Executive Dashboard:** Live platform counters and pending verification/approval queues
- **Verifications:** Company & recruiter approval/rejection queues with legacy record preservation
- **Drives & Approvals:** Placement drive approval queue and direct Campus drive creation
- **Students & Departments:** Student directory/governance and department CRUD
- **Placement Monitoring:** Read-only oversight of applications, interviews, and offers
- **Content & Settings:** Draft-first announcements, preparation resources, contact inquiries, and institution settings (including configurable public analytics privacy threshold `>= 5`)
- **Analytics & Reports:** Department, company, and graduation-year reports, CSV exports, and deterministic Placement Forecast
- **Audit Logs:** Filterable administrative and security audit trail

### 5. Deterministic Career Intelligence (`src/routes/ai.routes.js`)
- `GET /api/ai/skill-gap` — Mandatory/optional skill gap computation across verified, approved open drives
- `GET /api/ai/recommendations` — Eligibility-gated ranked opportunity matching
- `POST /api/ai/resume-analysis/:resumeId` — Local `pdfjs-dist` bounded (`<= 2 MB`) PDF text extraction and deterministic skill/completeness analysis (no external AI API calls; no student data transmitted externally)
- `POST /api/ai/interview-prep` — Structured preparation plan grounded in student profile, projects, and target drive
- `GET /api/ai/forecast` — Admin-only deterministic historical cohort placement forecast

---

## Security & Production Hardening

- **Authentication & Sessions:** `bcrypt@6` (`$2b$12$`) password hashing, role-based access control (`student`, `recruiter`, `admin`), session ID rotation on password change, and a first-party `MySQLSessionStore` backed directly by the `mysql2` pool against the `sessions` table (`0` production `npm audit --omit=dev` vulnerabilities)
- **Web & Proxy Hardening:** Strict Helmet CSP (`script-src 'self'` + exact Bootstrap 5.3.3 bundle with SHA-384 SRI), `X-Frame-Options: DENY`, `frame-ancestors 'none'`, HSTS, same-origin CSRF defense-in-depth (`Origin`/`Referer` + `Sec-Fetch-Site` + `X-Requested-With: fetch`), explicit `TRUST_PROXY` hop validation, and 9 per-user/per-IP rate limiters
- **Private File Security:** Private resumes and offer letters stored outside `public/` (configurable via `UPLOADS_DIR`), UUID filenames, `%PDF-` magic-byte checks, `realpath()` containment, authenticated streaming with `Cache-Control: private, no-store`, and uniform `404` responses to prevent IDOR enumeration
- **Database & Runtime:** Parameterized SQL throughout, atomic row-locked (`FOR UPDATE`) state transitions, configurable MySQL TLS (`DB_SSL`, `DB_SSL_CA` / `DB_SSL_CA_PATH`, `DB_SSL_REJECT_UNAUTHORIZED=true`), lightweight `GET /api/health` readiness endpoint (`200`/`503`), sanitized production error logs, and graceful `SIGINT`/`SIGTERM` shutdown

---

## Technology Stack

- **Backend:** Node.js `>= 20.0.0`, Express 4, `mysql2` (`3.27.x`), `express-session`, `bcrypt` (`6.x`), `helmet` (`8.x`), `express-validator`, `express-rate-limit`, `multer` (`2.x`), `pdfjs-dist` (`4.10.38`)
- **Database:** MySQL 8.0 (`InnoDB`, `utf8mb4`, 25 normalized tables + 1 reporting view)
- **Frontend:** Semantic HTML5, custom SaaS design system (`public/css/tokens.css`, `public/css/editorial.css`), Bootstrap 5.3.3 (SRI-pinned), vanilla JavaScript ES Modules (zero frontend build step)
- **Testing:** Built-in `node:test` automated API, AI, security, and infrastructure test suites (`tests/`)

---

## Project Structure

```text
Student-Placement-Management-System/
├── assets/                     # Database ER diagram
├── docs/                       # Planning, schema design, and Linux MySQL 8 provisioning guide
├── public/                     # Static frontend (Public, Student, Recruiter, Admin portals + CSS/JS)
├── screenshots/                # Original MySQL Workbench query & schema screenshots
├── scripts/                    # CLI utilities (interactive Admin bootstrap: create-admin.js)
├── sql/
│   ├── migrations/             # Historical incremental migrations (001 through 006)
│   ├── provision/              # Linux-compatible MySQL 8.0 full baseline schema script
│   └── 01..07_*.sql            # Original foundational SQL scripts & query exercises
├── src/
│   ├── config/                 # Environment validation, MySQL pool/TLS, session store, uploads
│   ├── controllers/            # REST API controllers (Public, Auth, Student, Recruiter, Admin, AI, Files)
│   ├── middleware/             # RBAC, CSRF, rate limiters, validation, error sanitization
│   ├── routes/                 # Modular Express route definitions mounted under /api
│   ├── services/               # Eligibility engine, deterministic AI & bounded PDF parser
│   ├── utils/                  # Password hashing, PDF containment, audit logging
│   ├── validators/             # express-validator request schemas
│   ├── app.js                  # Express application factory & middleware pipeline
│   └── server.js               # Startup DB check & graceful shutdown entrypoint
├── tests/                      # Automated backend API, AI, security & infrastructure tests
├── .env.example                # Environment variable template (never commit .env)
├── package.json
└── package-lock.json
```

---

## Local Setup & Quick Start

### 1. Prerequisites
- **Node.js `>= 20.0.0`** (tested on Node.js 22 LTS)
- **MySQL `8.0.x`**

### 2. Install Dependencies
```bash
npm ci
```
*(For production installs without devDependencies, run `npm ci --omit=dev`.)*

### 3. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your local values (never commit `.env`):
```bash
cp .env.example .env
```
Generate a strong random `SESSION_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### 4. Provision the Database
For a fresh empty MySQL 8.0 database (Linux, macOS, or Windows), run the lowercase, database-name-agnostic provisioning script documented in [docs/DATABASE_PROVISIONING.md](docs/DATABASE_PROVISIONING.md):
```bash
mysql -h 127.0.0.1 -P 3306 -u root -p student_placement_management < sql/provision/00_full_schema_linux_mysql8.sql
```

### 5. Create the Initial Admin Account
Run the interactive Admin CLI (requires a TTY terminal):
```bash
npm run create-admin
```

### 6. Start the Application
```bash
npm start
# Development auto-reload:
npm run dev
```
The application runs at `http://localhost:3000` (health check: `GET /api/health`).

### 7. Run Automated Tests
```bash
node --test tests/*.test.js
```

---

## Database Schema & Historical SQL Reference

The relational foundation is documented in [docs/Database_Design.md](docs/Database_Design.md), [docs/Project_Planning.md](docs/Project_Planning.md), and [docs/DATABASE_PROVISIONING.md](docs/DATABASE_PROVISIONING.md).

![ER Diagram](assets/ER_Diagram.png)

<details>
<summary>Original SQL Foundation Screenshots (MySQL Workbench)</summary>

- **Database Tables:** `screenshots/database_tables.png`
- **Students Table:** `screenshots/students_table.png`
- **JOIN Query:** `screenshots/join_query.png`
- **Advanced Query:** `screenshots/advanced_query.png`
- **View Output:** `screenshots/view_output.png`
- **Stored Procedure Output:** `screenshots/procedure_output.png`

</details>

---

## Author

**B Karthikeswara Reddy**
