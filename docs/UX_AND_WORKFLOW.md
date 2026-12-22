# University Sitting Planner — Master UI/UX & Functional Specification

> **Single Source of Truth:** Save this file in your project root as `UX_AND_WORKFLOW.md` (replacing any older UX specification). It governs the visual design system, strict micro-copy rules, 3-step guided user flow, spatial room rules, bench-interleaving engine, local JSON database, and PDF export.

---

## 1. Visual Design System (`ui-ux-pro-max-skill` Integration)

### A. Design System Generation Command
Before writing or refactoring any UI components, invoke **`nextlevelbuilder/ui-ux-pro-max-skill`** with **low variance (`2`), minimal motion (`2`), and high data clarity (`7`)** to generate and persist the Classic Institutional design system (`design-system/MASTER.md`):

```bash
python3 .claude/skills/ui-ux-pro-max/scripts/search.py \
  "academic administration internal tool minimal swiss classic table" \
  --design-system --persist --variance 2 --motion 2 --density 7 \
  -p "University Sitting Planner"
```

### B. Theme & Color Tokens (Strictly Light Mode — Academic Navy)
The application operates **exclusively in Light Mode** so on-screen seating charts match printed white exam sheets with high legibility:

| Token Role | Hex / Tailwind Value | Usage |
| :--- | :--- | :--- |
| **App Canvas Background** | `#F8FAFC` (`bg-slate-50`) | Main application background behind cards |
| **Card / Surface** | `#FFFFFF` (`bg-white`) | Wizard cards, room cards, seating benches |
| **Primary Border** | `#E2E8F0` (`border-slate-200`) | Crisp `1px` structural borders (no heavy drop shadows) |
| **Primary Action (Academic Navy)** | `#1E3A8A` (`bg-blue-900` / hover `#172554`) | Primary buttons (`Next`, `Save Room`, `Export PDF`), active step |
| **Primary Text** | `#0F172A` (`text-slate-900`) | Headings, Room Names, Registration Numbers |
| **Secondary Text** | `#475569` (`text-slate-600`) | Labels, seat counts, axis headers |
| **Capacity Fulfilled (Success)** | `#15803D` / `#DCFCE7` (`emerald-700` / `emerald-50`) | Capacity bar & badge when `selectedSeats >= totalStudents` |
| **Capacity Insufficient (Warning)** | `#B45309` / `#FEF3C7` (`amber-700` / `amber-50`) | Alert banner when `selectedSeats < totalStudents` |
| **Aisle Walkway** | `#F1F5F9` (`bg-slate-100` dashed border) | Vertical aisle separators between `Sitting 1`, `Sitting 2`, etc. |

### C. Typography & Monospace Alignment
- **UI Font:** Clean system/sans-serif (`Inter`, `Segoe UI`, or system UI) with crisp hierarchy.
- **Registration Numbers & Seat IDs:** Use tabular monospace (`JetBrains Mono` / `font-mono tabular-nums`) so codes like `24-NTU-CS-FL-1130` align cleanly across every bench.

### D. Strict Micro-Copy Discipline (Eliminate UI Clutter)
Do **NOT** write instructional sentences or paragraphs inside buttons, cards, or headers:
- **Buttons (Max 2–3 Words):** Use `Select Excel File`, `+ Add New Room`, `Edit Dynamic Rows`, `Generate Seating`, `Export PDF`. Never add explanatory subtitles inside buttons.
- **Room Cards (Data Pills Only):** Show **Room Name** (`Room 101`), **Total Capacity** (`47 Seats`), and compact pills (`1 Aisle` · `40 Fixed` · `7 Dynamic`).
- **Stepper Labels (Short Nouns):** `1. Students` → `2. Rooms` → `3. Seating & PDF`.

---

## 2. Core UX Philosophy & 3-Step Guided Wizard

1. **Progressive Disclosure (Zero Startup Clutter):**
   - Never display room creation forms, aisle configurations, or empty seating canvases when the app opens.
   - Guide the user through **one focused task per screen**:
     `Step 1: Students` → `Step 2: Rooms` → `Step 3: Seating & PDF`
2. **Fail-Safe Capacity Guardrails:**
   - Block seating generation if selected rooms cannot hold 100% of uploaded students.
3. **Exam-Day Speed:**
   - Permanent room layouts persist in `rooms.json`. On exam day, coordinators simply select rooms or quickly toggle temporary **Front/Back Dynamic Rows** without rebuilding rooms.

### Global Navigation Shell

```text
+-----------------------------------------------------------------------------------+
|  University Sitting Planner            [ 1. Students ] ── [ 2. Rooms ] ── [ 3. PDF ] |
+-----------------------------------------------------------------------------------+
|                                                                                   |
|                        ACTIVE STEP WORKSPACE (Focused View)                       |
|                                                                                   |
+-----------------------------------------------------------------------------------+
|  [ ← Back ]                                              [ Primary Action → ]     |
+-----------------------------------------------------------------------------------+
```

- **Top Header:** App title on the left; interactive 3-step progress stepper in the center (clicking completed steps navigates back without losing state).
- **Sticky Bottom Action Bar:** `← Back` on the left (hidden on Step 1); primary action button on the right (disabled until current step validation passes).

---

## 3. Step-by-Step Screen & Functional Workflow

### Step 1: Upload Single Student Excel File (Startup Screen)
- **Empty State:**
  - Single centered dropzone card with **`Select Excel File`** button (native Electron file dialog filtered to `.xlsx`, `.xls`) and a compact format tag: `Single sheet • Columns: Serial no, REG NO, Name`.
  - Zero room lists, aisle inputs, or seating grids visible.
- **Excel Parsing & Batch Auto-Detection:**
  - Parse the single sheet via `xlsx` (SheetJS) and validate case-insensitive headers: `Serial no`, `REG NO`, `Name`. Show a clear inline error banner if a required column is missing.
  - **Automatic Batch Grouping:** Extract the batch prefix from every `REG NO` (everything before the final hyphen and roll number):
    - `24-NTU-CS-FL-1130` → Batch **`24-NTU-CS-FL`**
    - `26-NTU-CS-FL-1130` → Batch **`26-NTU-CS-FL`**
  - Treat **every distinct prefix** in the sheet as a separate batch and assign each a distinct, high-contrast light-mode badge color (e.g., Navy, Emerald, Amber, Purple, Rose, Cyan).
- **Loaded State:**
  - Replace dropzone with a compact **Summary Card**: File name + `Change File` button, **Total Students** count (`93 Students`), and color-coded batch pills showing each batch code and student count.
  - Enable **`Next: Select Rooms →`**.

---

### Step 2: Configure & Select Rooms (With Strict Capacity Gate)
- **Top Sticky Capacity Bar:**
  - Shows live progress: `Selected Capacity: {selectedSeats} / {totalStudents} Students`.
  - **Strict Capacity Validation Gate (Mandatory):**
    - If `selectedSeats < totalStudents`: Display an amber warning bar: *"Capacity insufficient: {totalStudents - selectedSeats} more seats needed. Select more rooms, add a room, or add dynamic rows."*
    - **Block Progression:** Disable **`Generate Seating →`** and **never** perform partial allocation.
    - Once `selectedSeats >= totalStudents`: Bar turns green (`Capacity fulfilled`) and enables **`Generate Seating →`**.
- **Saved Rooms Grid (`rooms.json`):**
  - Header bar: **`+ Add New Room`** (Academic Navy primary button), plus **`Export JSON`** and **`Import JSON`** utility buttons for transferring room setups across university PCs.
  - Each room card includes:
    - Checkbox toggle for selection.
    - **Room Name** + **Total Capacity** (`47 Seats`).
    - Compact data pills: `{aisleCount} Aisles` · `{fixedSeats} Fixed` · `{dynamicSeats} Dynamic`.
    - Quick **`Edit Dynamic Rows`** button (opens a fast popover/drawer to add or remove temporary front/back rows without re-entering fixed seating) and a `Delete` icon.

#### "+ Add New Room" Guided Modal (3 Mini-Steps + Compact Live Preview)
Clicking **`+ Add New Room`** opens a clean modal with a compact 2D preview on the right and 3 quick mini-steps on the left:
1. **Mini-Step A — Basics & Main Vertical Aisles:**
   - Input `Room Name` (e.g., `"Room 101"`).
   - Input `Main Vertical Aisles` (`0, 1, 2, 3...`).
   - Auto-generates `aisleCount + 1` independent seating sections (`Sitting 1`, `Sitting 2`, ...).
2. **Mini-Step B — Fixed Core Seating (Independent Per Section):**
   - For each section (`Sitting 1`, `Sitting 2`, ...), enter **Fixed Rows** (benches front-to-back) and **Fixed Columns** (student seats side-by-side per bench).
   - *Bench Semantics:* `6 rows × 3 columns` = 6 benches seating 3 students each (`18 seats`). `6 rows × 1 column` = 6 single-seater desks (`6 seats`).
3. **Mini-Step C — Dynamic Front & Back Seating (Optional, Per Section):**
   - Toggle switches per section to enable **Front Dynamic Rows** (placed in front of Fixed Seats) and/or **Back Dynamic Rows** (placed behind Fixed Seats).
   - Each dynamic zone allows independent **Rows**, **Columns**, and optional **Internal Sub-Aisles** between columns.
   - Clicking **`Save Room`** writes to `rooms.json`, closes the modal, and auto-selects the room.

---

### Step 3: Full-Room Seating Preview & PDF Export
*Note: Manual seat swapping and drag-and-drop editing are intentionally excluded.*

#### A. Compact Full-Room Fit Layout (No Excessive Scrolling)
- **Viewport-Fitted Floor Plan:** Design the seating grid so an entire room (even 80–100+ seats across multiple aisles) fits cleanly within the screen viewport without vertical or horizontal scrollbars where possible:
  - Top banner: `FRONT — WHITEBOARD / PODIUM`.
  - Sections (`Sitting 1`, `Sitting 2`, ...) arranged side-by-side separated by narrow vertical **Aisle** dividers.
  - **Compact Seat Cells:** Inside each bench row, each seat cell displays **only `REG NO`** (in crisp `11px–12px` tabular monospace) with a color-coded left border/tint representing the student's batch, plus a subtle corner dot/tag if the row is `Front Dynamic` or `Back Dynamic`.
  - **Hover Tooltip:** Hovering any seat cell displays a crisp tooltip with the student's **Full Name**, `REG NO`, `Batch`, `Bench ID`, and `Seat ID`.
  - **Batch Legend Bar:** Compact legend at the top showing each batch color and count in the active room.

#### B. Anti-Cheating Bench-Interleaved Allocation Engine
- Fill selected rooms in selection order, scanning each section from front to back (`frontDynamic` → `fixed` → `backDynamic`).
- **Multi-Column Bench Rule:** Every row inside a section is a physical bench with `columns` seats:
  - `columns >= 3`: Interleave batches across the bench as **`Batch A | Batch B | Batch A`** (or `Batch A | Batch B | Batch C` when 3+ batches exist) so same-batch students never sit adjacent on the same bench.
  - `columns === 2`: Place **`Batch A | Batch B`**.
  - `columns === 1`: Alternate batches front-to-back (`Row 1: Batch A`, `Row 2: Batch B`, `Row 3: Batch A`).
  - **Uneven Batch Remainder Rule:** When only one batch remains unseated on multi-seater benches, place students only in non-adjacent slots on each bench (e.g., `Batch A | EMPTY | Batch A`) rather than placing two same-batch students next to each other.

#### C. Print-Ready PDF Export (`Export PDF` Button)
- Generates a crisp, multi-page black-and-white/classic printable PDF (one room per page) via Electron `webContents.printToPDF` or `jsPDF` containing:
  1. Room Title, Date, and Total Seated Count.
  2. Visual top-down bench grid showing **both `REG NO` and `Student Name`** inside each bench cell.
  3. **Door-Posting Summary Table** at the bottom listing each batch in that room, its registration number range (`First REG NO – Last REG NO`), and student count.

---

## 4. Technical Architecture & Shared Data Model

```text
src/
├── shared/
│   ├── types/
│   │   └── room.ts              # Room, RoomSection, SeatZoneConfig, SeatSlot, AssignedStudent
│   └── utils/
│       ├── seatGenerator.ts     # Generates deterministic benchId & seatId coordinates
│       ├── excelParser.ts       # Parses single Excel sheet & auto-groups batches by REG NO prefix
│       └── seatingAllocator.ts  # Enforces Batch A | Batch B | Batch A bench interleaving
├── main/
│   ├── index.ts                 # Electron BrowserWindow & IPC registration
│   └── storage/
│       └── roomStore.ts         # Atomic JSON CRUD in app.getPath('userData')/rooms.json + Export/Import
├── preload/
│   └── index.ts                 # Safe contextBridge IPC API
└── renderer/
    └── src/
        ├── components/
        │   ├── WizardStepper.tsx
        │   ├── Step1StudentUpload.tsx
        │   ├── Step2RoomSelection.tsx
        │   ├── AddRoomModal.tsx
        │   └── Step3SeatingPreview.tsx
        └── App.tsx
```

---

## 5. Instructions for Coding Agent
1. Save this document as `UX_AND_WORKFLOW.md` in the project root.
2. Run the `ui-ux-pro-max-skill` command from **Section 1A** first to persist `design-system/MASTER.md` using **Light Mode** and **Academic Navy (`#1E3A8A`)**.
3. Follow **Section 1D (Strict Micro-Copy Discipline)** across every component—keep buttons to 2–3 words and replace descriptive paragraphs with compact numeric pills.
4. Implement the **3-Step Guided Wizard** (`1. Students` → `2. Rooms` → `3. Seating & PDF`), enforcing the strict capacity gate in Step 2 and the compact full-room fit (`REG NO` + batch color on screen, full Name on hover and PDF) in Step 3.