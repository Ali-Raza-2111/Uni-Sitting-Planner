# University Sitting Planner

A desktop application for planning university exam seating arrangements. It manages academic data, room layouts, exam date sheets, strict batch placement rules, seating plan history, and official PDF exports from a single local app.

## Features

- **Academic setup** — manage batches, programs, sections, subjects, and students.
- **Student import & add/drop** — import student lists and handle ADD/DROP adjustments across classes.
- **Room layout management** — build rooms with multiple sittings, fixed seats, front/back on-chair seats, aisles, and blocked seats.
- **Date sheet & exam slots** — create exam sessions and slots with classes, paper groups, and selected rooms.
- **Strict seat placement rules**
  - **Simple batch rules** for all selected rooms and sittings: one batch on sides + front/back chairs and one batch in center only.
  - **Advanced rules** for per-room, per-sitting, per-program, or per-class placement.
  - Capacity validation blocks generation when strict rules cannot be satisfied.
- **Smart seating allocation** — prefers two classes per room, supports up to three when necessary, keeps same-paper-group students separated where required, and fills front chairs first.
- **Seating plan history** — keeps the latest three generated plans per exam session for review and export.
- **Seat activation control** — deactivate/reactivate individual student seats in a generated plan.
- **Backup & restore** — export and restore local database backups.
- **Official PDF export** — generate formatted seating plans using Stimulsoft reports.

## Tech Stack

- **Desktop:** Electron
- **UI:** React 19, TypeScript, Tailwind CSS
- **Build tooling:** electron-vite, Vite
- **Database:** SQLite via Node's built-in `node:sqlite`
- **PDF reports:** Stimulsoft Reports JS
- **Icons:** lucide-react

## Getting Started

### Prerequisites

- Node.js 22+
- npm

### Install and run

```bash
cd uni-seating-planner
npm install
npm run dev
```

### Build

```bash
cd uni-seating-planner
npm run build
```

Platform installers:

```bash
npm run build:win
npm run build:mac
npm run build:linux
```

To preview a production build locally:

```bash
npm run start
```

## How to Use

1. **Academic Setup** — add batches, programs, sections, subjects, and students (or import from Excel).
2. **Rooms** — create or import room layouts with seats, aisles, and sittings.
3. **Date Sheet & Seating** — create a session, add a slot, select classes and rooms, configure placement rules, then generate seating.
4. **Seating Plan History** — open the latest saved plans for a session and export the official seating PDF.

### Placement rules

- **Simple batch rules** apply to every selected room and sitting:
  - **Side + Front/Back chairs** — that batch uses fixed side columns plus front/back chairs.
  - **Center only** — that batch uses only fixed center columns.
  - Only one batch can use Side and one batch can use Center in simple rules.
- **Advanced rules** allow multiple batches or specific programs/classes/rooms/sittings to share or restrict areas.
- Rule-covered seats only accept matching students; unmatched batches use the remaining uncovered seats. If eligible seats are insufficient, generation is blocked with a detailed shortage report.

## Sample Data and Database

- `sample-data/` contains sample Excel files for student/add-drop imports.
- `uni-seating-planner/Database with data.db` is a sample SQLite database with demo data.
- At runtime the app stores its local SQLite database in the Electron user-data folder.
- `sample-outputs/` is local-only and ignored by Git.

## Project Structure

```text
.
├── README.md
├── .gitignore
├── assets/                      # Project images and branding
├── docs/                        # Specifications and UX/workflow documents
├── sample-data/                 # Sample Excel import files
├── sample-outputs/              # Local generated PDFs (ignored by Git)
└── uni-seating-planner/         # Electron + React application
    ├── resources/               # Report templates and app resources
    ├── src/
    │   ├── main/                # Electron main process, SQLite repos, PDF export
    │   ├── preload/             # Preload bridge API
    │   ├── renderer/            # React UI components and views
    │   └── shared/              # Types, allocator, eligibility validation, utilities
    ├── package.json
    └── electron.vite.config.ts
```

## Scripts

Run inside `uni-seating-planner/`:

| Command | Description |
| --- | --- |
| `npm run dev` | Start development mode with Electron |
| `npm run build` | Typecheck and build for production |
| `npm run start` | Preview the production build |
| `npm run typecheck` | Run TypeScript checks |
| `npm run lint` | Run ESLint |
| `npm run build:win` | Build Windows installer |
| `npm run build:mac` | Build macOS installer |
| `npm run build:linux` | Build Linux installer |
