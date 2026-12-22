# University Seating Plan Desktop Application — Phase 1 Specification & Implementation Plan

> **Stack:** Electron + React + TypeScript + Tailwind CSS (`electron-vite`)  
> **Database / Persistence:** Local JSON File (`rooms.json` in `app.getPath('userData')`) + Portable JSON Export/Import  
> **Target Platforms:** Windows (`.exe` / Portable), Linux (`.AppImage` / `.deb`), macOS (`.dmg`)

---

## Part 1: Copy-Paste Prompt for Your Coding Agent

Copy everything inside the prompt block below and paste it directly into your AI coding assistant (Cursor, Claude Code, Cline, Windsurf, or GitHub Copilot).

````markdown
# System Specification: University Seating Plan Desktop Application (Phase 1 — Room & Layout Builder)

## 1. Role & Project Goal
You are a Senior Full-Stack Desktop Engineer. Build a cross-platform desktop application for a university exam and class seating management system using **Electron + React + TypeScript + Tailwind CSS** (scaffolded with `electron-vite`).

### Phase 1 Strict Scope
- **Build NOW:**
  1. Room management (Create, Read, Update, Duplicate, Delete).
  2. Guided Room & Seating Layout Configuration Wizard.
  3. Live 2D Top-Down Interactive Room Visualizer.
  4. Local JSON persistence (`rooms.json`) via Electron IPC.
  5. **Backup & Transfer:** Export all rooms (or a single room) to a portable `.json` file and Import `.json` room configurations on any university PC.
- **Do NOT Build Yet:** Excel student file importing, student batch allocation algorithms, or PDF export. However, you **MUST** include the extensible seat/bench fields in `src/shared/types/room.ts` (documented in Section 6) so Phase 2 plugs in without refactoring.

---

## 2. Core Spatial & Domain Rules

### A. Room & Main Vertical Aisles
A university room is defined by:
- `id`: UUID string
- `name`: Room name/number (e.g., `"Room 101"`, `"CS Block Room 4"`, `"Main Auditorium"`)
- `aisleCount`: Integer (`>= 0`) representing the number of main vertical walkways running front-to-back.
- `sections`: Array of vertical seating sections separated by the main aisles, where `sections.length === aisleCount + 1`.
  - `aisleCount = 0` → `1` seating section (`Sitting 1`)
  - `aisleCount = 1` → `Sitting 1 (Left)` | `Aisle 1` | `Sitting 2 (Right)`
  - `aisleCount = 2` → `Sitting 1` | `Aisle 1` | `Sitting 2` | `Aisle 2` | `Sitting 3`
  - `aisleCount = 3` → `4` vertical seating sections separated by `3` aisles, etc.

### B. Bench Semantics (`Rows × Columns`)
Every seating section (`Sitting 1`, `Sitting 2`, ...) is configured **completely independently** from other sections in the same room:
- `rows`: Number of benches arranged front-to-back.
- `columns`: Number of individual student seat slots side-by-side on a single bench.
  - *Example 1 (Multi-seater bench):* `6 rows × 3 columns` inside `Sitting 1` represents **6 benches**, each seating **3 students side-by-side** (`18 seats` total).
  - *Example 2 (Single-seater column):* In a room with `3` or `4` aisles, the user can configure `Sitting 1` as `6 rows × 1 column` (**6 single-seater desks**, `6 seats` total).
- Every cell `(row, col)` represents **1 individual student seat**, and all cells sharing `(sectionIndex, zoneType, row)` belong to the same physical bench (`benchId`).

### C. Fixed Core vs. Dynamic Front & Back Zones
Inside **each section**, seating is stacked vertically (from front podium/whiteboard to back wall) into three distinct zones:
1. **`frontDynamic` (Optional Dynamic Front Rows):**
   - Extra movable chairs/benches placed **in front of** the fixed seating.
   - User can toggle on/off, add/remove rows, set a custom column count (independent of the fixed zone), and optionally specify internal sub-aisles between columns in this zone.
2. **`fixed` (Mandatory Fixed Core Seating):**
   - Permanent fixed benches/seats of the room (`rows >= 1`, `columns >= 1`).
   - Remains intact when dynamic front/back rows are added, edited, or cleared.
3. **`backDynamic` (Optional Dynamic Back Rows):**
   - Extra movable chairs/benches placed **behind** the fixed seating.
   - User can toggle on/off, add/remove rows, set a custom column count, and optionally specify internal sub-aisles between columns in this zone.

---

## 3. Guided Room Creation & Editing UX

Build a clean, intuitive **Room Builder** split into a **Configuration Wizard/Panel (Left)** and a **Live 2D Room Preview (Right)**:

1. **Step 1 — Room Info & Main Aisles:**
   - Enter `Room Name`.
   - Prompt: *"How many main vertical aisles are in this room?"* (`aisleCount`).
   - Immediately generate `aisleCount + 1` editable section tabs/cards (`Sitting 1`, `Sitting 2`, ...).
2. **Step 2 — Fixed Seating Setup (Per Section):**
   - For each section (`Sitting 1`, `Sitting 2`, ...), prompt for:
     - **Fixed Rows** (number of permanent benches front-to-back)
     - **Fixed Columns** (number of student seats per bench)
3. **Step 3 — Dynamic Front & Back Seating (Per Section):**
   - For each section, provide controls to **Add/Edit/Remove Front Dynamic Rows** and **Add/Edit/Remove Back Dynamic Rows**.
   - Each dynamic zone allows configuring:
     - **Dynamic Rows** count
     - **Dynamic Columns** count (seats per bench)
     - **Internal Sub-Aisles** (optional column indices after which a mini-aisle gap is rendered inside that dynamic block).
   - Provide quick actions on saved rooms to **"Edit Dynamic Seating"** without resetting fixed rows.

---

## 4. Live 2D Top-Down Room Visualizer
Render a real-time interactive floor plan of the room:
- **Header Banner:** Clear `"FRONT — WHITEBOARD / PODIUM"` indicator at the top.
- **Horizontal Layout:** Render `Sitting 1`, `Aisle 1`, `Sitting 2`, `Aisle 2`, etc. side-by-side.
- **Bench Grouping Visuals:** Visually group seats in the same row of a section as a shared bench container (so a 3-column row looks like a 3-seater bench, and a 1-column row looks like a single desk).
- **Color-Coded Zones:**
  - **Fixed Seats:** Solid Slate/Blue styling
  - **Front Dynamic Seats:** Distinct Emerald/Teal badge & border
  - **Back Dynamic Seats:** Distinct Amber/Purple badge & border
- **Seat Hover Tooltip & Deterministic IDs:** Hovering any seat displays its deterministic ID (`S{section}-FIXED-R{row}-C{col}`, `S{section}-FRONT-R{row}-C{col}`, or `S{section}-BACK-R{row}-C{col}`) and its `benchId`.
- **Live Capacity Summary Bar:** Display `Fixed Seats`, `Front Dynamic Seats`, `Back Dynamic Seats`, and **Total Room Capacity**.

---

## 5. JSON Persistence & Portable Export/Import
- **Primary Local Storage:** Save rooms in `path.join(app.getPath('userData'), 'rooms.json')` using atomic file writes (`writeFile` to temp file + `rename`) to prevent corruption.
- **Portable Room Sharing:**
  - Add **"Export Rooms (.json)"** button using Electron's `dialog.showSaveDialog` so university coordinators can back up or transfer configured rooms via USB/email.
  - Add **"Import Rooms (.json)"** button using `dialog.showOpenDialog` with schema validation and a choice to **Merge** (skip/update duplicates) or **Replace** existing rooms.

---

## 6. Project Structure & Extensible TypeScript Schema

```text
src/
├── shared/
│   ├── types/
│   │   └── room.ts              # Shared Room, Section, SeatZone, Bench, SeatSlot types
│   └── utils/
│       └── seatGenerator.ts     # Pure function generating benches & seats from Room config
├── main/
│   ├── index.ts                 # Electron BrowserWindow & IPC registration
│   └── storage/
│       └── roomStore.ts         # JSON CRUD + Export/Import native file dialogs
├── preload/
│   └── index.ts                 # Safe contextBridge IPC API
└── renderer/
    └── src/
        ├── components/
        │   ├── RoomListSidebar.tsx
        │   ├── RoomWizardForm.tsx
        │   └── RoomCanvasVisualizer.tsx
        └── App.tsx
```

### Required TypeScript Interfaces (`src/shared/types/room.ts`)
```typescript
export type ZoneType = 'frontDynamic' | 'fixed' | 'backDynamic';

export interface SeatZoneConfig {
  enabled: boolean;
  rows: number;
  columns: number;
  /** Optional 1-based column indices after which an internal sub-aisle gap appears */
  internalAisles: number[];
}

export interface RoomSection {
  id: string;
  sectionIndex: number; // 1-based (1 = Sitting 1, 2 = Sitting 2, ...)
  label: string;        // e.g., "Sitting 1 (Left)"
  frontDynamic: SeatZoneConfig;
  fixed: SeatZoneConfig;
  backDynamic: SeatZoneConfig;
}

export interface Room {
  id: string;
  name: string;
  aisleCount: number;
  sections: RoomSection[];
  createdAt: string;
  updatedAt: string;
}

/** Phase 2 Extensibility Hooks (unused in Phase 1 UI, generated by seatGenerator) */
export interface AssignedStudent {
  serialNo: string;
  regNo: string;
  name: string;
  batchCode: string; // e.g., "24-NTU-CS-FL" vs "26-NTU-CS-FL"
}

export interface SeatSlot {
  seatId: string;   // e.g., "S1-FIXED-R1-C1"
  benchId: string;  // e.g., "S1-FIXED-R1" (groups seats sharing the same bench)
  sectionIndex: number;
  zone: ZoneType;
  row: number;
  col: number;
  assignedStudent?: AssignedStudent | null;
}

export interface RoomExportBundle {
  schemaVersion: 1;
  exportedAt: string;
  rooms: Room[];
}
```

---

## 7. Deliverables
1. Complete `src/shared/types/room.ts` and `src/shared/utils/seatGenerator.ts`.
2. Electron IPC storage layer (`src/main/storage/roomStore.ts` + `src/preload/index.ts`).
3. Tailwind CSS UI with `RoomListSidebar`, `RoomWizardForm`, and `RoomCanvasVisualizer`.
4. Two built-in sample room presets:
   - **Sample 1 (2-Section Multi-Seater Room):** `1` main aisle (`Sitting 1` & `Sitting 2`), `3-column` benches (`Fixed` + `Front Dynamic` rows).
   - **Sample 2 (4-Section Single-Column Room):** `3` main aisles (`Sitting 1` to `Sitting 4`), `6 rows × 1 column` desks + `Back Dynamic` rows.
````

---

## Part 2: Step-by-Step Implementation & Deployment Plan

Follow these 5 milestones in order to build, verify, and package Phase 1 as an installable desktop application.

### Milestone 1: Project Scaffolding & Electron Setup
1. **Initialize the `electron-vite` project:**
   ```bash
   npm create @quick-start/electron@latest uni-seating-planner
   # Select: React -> TypeScript
   cd uni-seating-planner
   npm install
   ```
2. **Install UI & Utility Dependencies:**
   ```bash
   npm install uuid lucide-react
   npm install -D @types/uuid tailwindcss postcss autoprefixer
   npx tailwindcss init -p
   ```
3. **Verify Base Window:** Run `npm run dev` to confirm the Electron desktop window boots cleanly with Hot Module Replacement (HMR).

---

### Milestone 2: Domain Schema & Seat/Bench Generator
1. Create `src/shared/types/room.ts` using the exact interfaces in the specification above.
2. Implement `src/shared/utils/seatGenerator.ts` with pure functions:
   - `generateRoomSeats(room: Room): SeatSlot[]` — Iterates through each `RoomSection` in `frontDynamic → fixed → backDynamic` order and emits deterministic `SeatSlot` and `benchId` objects.
   - `calculateRoomStats(room: Room)` — Computes `fixedCount`, `frontDynamicCount`, `backDynamicCount`, `totalBenches`, and `totalCapacity`.
   - `createDefaultSection(index: number)` — Helper when the user increases `aisleCount`.

---

### Milestone 3: JSON Persistence & Portable Export/Import (Electron Main + Preload)
1. **Create `src/main/storage/roomStore.ts`:**
   - Resolve database path: `path.join(app.getPath('userData'), 'rooms.json')`.
   - On first launch, initialize `rooms.json` with an empty array `[]` (or the 2 sample rooms).
   - Implement IPC handlers:
     - `rooms:getAll` → Reads and parses `rooms.json`.
     - `rooms:save` → Upserts a `Room` object and atomically writes `rooms.json`.
     - `rooms:delete` → Removes a room by `id`.
     - `rooms:exportJson` → Opens native Save File dialog (`dialog.showSaveDialog`) and writes a `RoomExportBundle` `.json` file.
     - `rooms:importJson` → Opens native Open File dialog (`dialog.showOpenDialog`), validates `schemaVersion === 1` and room structure, and merges or replaces rooms in `rooms.json`.
2. **Expose via `src/preload/index.ts`:**
   - Expose `window.roomApi` with strongly typed methods (`getAll`, `save`, `delete`, `exportJson`, `importJson`).

---

### Milestone 4: Room Builder Wizard & 2D Top-Down Visualizer (React UI)
1. **`RoomListSidebar.tsx`:**
   - Lists saved rooms with total seat count badges, `+ New Room`, `Duplicate`, `Delete`, and `Export / Import JSON` buttons.
2. **`RoomWizardForm.tsx`:**
   - **Step 1:** Room Name & Main Aisle Count (`0` to `6+` aisles). Automatically adjusts the `sections` array while preserving existing section configurations when resizing.
   - **Step 2:** Section-by-section Fixed Rows & Fixed Columns inputs (`Sitting 1`, `Sitting 2`, etc.).
   - **Step 3:** Section-by-section toggles and inputs for **Front Dynamic** and **Back Dynamic** rows, columns, and optional internal sub-aisles.
3. **`RoomCanvasVisualizer.tsx`:**
   - Renders the live top-down room layout with a `"FRONT / WHITEBOARD"` header, vertical aisles separating sections, grouped bench outlines (`Row` containers holding `Column` seat boxes), zone color coding, and hover tooltips showing `seatId` and `benchId`.

---

### Milestone 5: Packaging & Installing on University Computers
Once Phase 1 is tested via `npm run dev`, configure `electron-builder.yml` (already included in `electron-vite`) and build standalone installers:

| Target OS | Command | Generated Installer (`dist/`) | Deployment Notes |
| :--- | :--- | :--- | :--- |
| **Windows** | `npm run build:win` | `UniSeatingPlanner-Setup.exe` & `Portable.exe` | Copy to USB drive and run on any Windows 10/11 PC (offline, no dependencies needed). |
| **Linux** | `npm run build:linux` | `UniSeatingPlanner.AppImage` & `.deb` | Run `chmod +x *.AppImage` or install via `sudo dpkg -i *.deb`. |
| **macOS** | `npm run build:mac` | `UniSeatingPlanner.dmg` | Build on macOS or via GitHub Actions macOS runner. |

> **Workflow Tip for University Coordinators:** Configure all university rooms once on your main computer, click **Export Rooms (.json)**, and copy that single `.json` file alongside your installer. On any other exam office PC, install the app and click **Import Rooms (.json)** to load every room immediately.

---

## Part 3: Roadmap Preview for Phase 2 (Next Milestone)
Once Phase 1 is complete and verified, Phase 2 will plug directly into the `SeatSlot` and `benchId` model built above:
1. **Single-Sheet Excel Parser (`xlsx`):** Read `.xlsx` files containing `Serial No | REG NO | Name` and automatically group students into batches by registration prefix (e.g., `24-NTU-CS-FL` vs. `26-NTU-CS-FL`).
2. **Anti-Cheating Bench Interleaving Engine:** Group `SeatSlot` entries by `benchId` and assign batches across bench columns in an alternating pattern (`Batch A | Batch B | Batch A`) so adjacent seats on the same bench never belong to the same batch.
3. **Printable PDF Generator:** Export visual room seating maps + door-posting registration range summaries to PDF.