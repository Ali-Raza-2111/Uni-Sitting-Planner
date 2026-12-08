# System Specification: University Sitting Planner — Phase 2 (SQLite, Academic Registry, Multi-Day Scheduler & Official B&W PDF)

## 1. Role, Stack & Continuity Rules
You are a Senior Full-Stack Desktop Engineer upgrading our existing **Electron + React + TypeScript + Tailwind CSS** (`electron-vite`) desktop application from Phase 1 to Phase 2.

### Design & UX Continuity (Mandatory)
- Preserve the **Classic Light Mode + Academic Navy (`#1E3A8A`)** design system (`#F8FAFC` canvas, `#FFFFFF` cards, `1px solid #CBD5E1` borders).
- Maintain the **Strict Micro-Copy Rule**: keep button labels to 2–3 words max with zero explanatory paragraphs under buttons or cards.
- **Automatic Phase 1 Migration:** On startup, if `rooms.json` exists in `app.getPath('userData')` and the new SQLite `rooms` table is empty, automatically import all Phase 1 rooms (including aisles, fixed zones, and front/back dynamic zones) into SQLite.

---

## 2. SQLite Database Schema (`university_seating.db`)
Use `better-sqlite3` (or Node's built-in `node:sqlite`) in Electron's Main Process (`src/main/db/database.ts`), persisted at `path.join(app.getPath('userData'), 'university_seating.db')`, exposed safely via `ipcMain` / `preload/index.ts`.

Create the following relational tables:
1. **`batches`**: `id`, `batch_code` (e.g., `"24"`, `"26"`, `"23"`), `title` (e.g., `"Fall 2024"`).
2. **`programs`**: `id`, `batch_id` (FK), `program_code` (user-defined, e.g., `"CS"`, `"SE"`, `"AI"`, `"CET"`), `program_name` (e.g., `"BSCS"`).
3. **`sections`**: `id`, `program_id` (FK), `section_name` (e.g., `"A"`, `"B"`, `"D"`), `class_label` (normalized display & matching key, e.g., `"CS 5A"` or `"BSCS 5th (A)"`).
4. **`subjects`**: `id`, `batch_id` (FK), `program_id` (FK), `course_code` (e.g., `"CSE-3080"`), `course_name` (e.g., `"Embedded IoT Systems"`). *(Applies to all sections under that Batch + Program).*
5. **`students`**: `id`, `reg_no` (UNIQUE, e.g., `"24-NTU-CS-FL-1130"`), `name`, `batch_id` (FK), `program_id` (FK), `section_id` (FK).
6. **`add_drop_records`**: `id`, `reg_no`, `student_name`, `course_code`, `subject_name`, `target_class_label` (e.g., `"CS 5A"`), `action_type` (`'ADD'` | `'DROP'`), `source_batch_hint` (e.g., `"23"`).
7. **`rooms`**: Migrated Phase 1 room schema (`id`, `name`, `aisle_count`, `sections_json`, `total_capacity`).
8. **`exam_sessions`**: `id`, `title` (e.g., `"Mid Semester Examinations Fall-2026"`), `created_at`.
9. **`exam_slots`**: `id`, `session_id` (FK), `exam_date` (`YYYY-MM-DD`), `time_slot` (e.g., `"09:00 to 10:30 AM"`), `slot_config_json` (participating classes, subjects, and user-defined anti-cheating compatibility groups).
10. **`seat_allocations`**: `id`, `slot_id` (FK), `room_id` (FK), `seat_id`, `bench_id`, `section_index`, `zone` (`'frontDynamic'` | `'fixed'` | `'backDynamic'`), `row_num`, `col_num`, `reg_no`, `student_name`, `class_label`, `subject_name`, `is_repeat_add` (boolean).

---

## 3. Navigation & Module Workflows

Organize the top navigation into 4 clean tabs:
`1. Academic Setup` | `2. Students & Add/Drop` | `3. Rooms` | `4. Date Sheet & Seating`

### Module 1: Academic Setup (Dynamic Batches, Programs, Sections & Subjects)
- **Non-Permanent Hierarchy:** Nothing is hardcoded. Users create:
  1. **Batch** (e.g., `24`, `26`, `23`).
  2. **Programs inside that Batch** (e.g., `CS`, `SE`, `AI`, `CET`).
  3. **Sections inside each Program** (e.g., `A`, `B`, `C`, `D` with customizable Class Display Label like `BSCS 5th (A)` / `CS 5A`).
  4. **Subjects inside each `(Batch, Program)`** (`Course Code` + `Course Name`), shared automatically across all sections of that Program.

### Module 2: Master Student Import & Add/Drop Manager
#### A. Master Student Excel Importer (Selective Batch-to-Section Assignment)
- Upload a **single master Excel file** (`Serial no`, `REG NO`, `Name`).
- **Batch Prefix Filter:** User picks a target **Batch** (e.g., `24`), and the table automatically filters rows whose `REG NO` starts with that batch number (`24-NTU-...`), hiding already-imported students (or marking them `Imported`).
- **Selective Row Assignment:** User selects rows (via checkboxes, range selector e.g. `Row 1 to 50`, or Select All filtered), chooses **Program** and **Section** from cascading dropdowns, and clicks **`Import Selected`** to save into SQLite.

#### B. Add / Drop / Repeat Excel Importer (Matched by Class Name)
- Upload the **Add/Drop Excel file** containing `REG NO`, `Name`, `Course Code`, `Subject Name`, `Class Name` (e.g., `CS 5A`), and `Status/Type` (`ADD` / `Repeat` vs. `DROP` — auto-detected from column or sheet name, with a simple header mapper).
- **Roster Resolution Rule (Class Name Matching):**
  - When building the exam roster for a class (e.g., `CS 5A` / `BSCS 5th (A)`) on a given subject:
    1. Start with all regular students in `students` belonging to that section.
    2. **Remove (`DROP`):** Exclude any student listed as `DROP` for that `Class Name` + `Subject`.
    3. **Insert (`ADD` / Repeat):** Append any senior/other-batch student (e.g., a `23` batch student from `CS 7A`) listed as `ADD` under that `Class Name` + `Subject`.

### Module 3: Rooms Manager
- Retain the Phase 1 Room List, Capacity Stats, Export/Import JSON backup, and 3-Mini-Step Room Builder Modal (Main Aisles, Fixed Rows × Columns, Optional Front/Back Dynamic Rows), now backed by SQLite `rooms`.

### Module 4: Multi-Day Date Sheet Scheduler & User-Controlled Anti-Cheating
1. **Create Exam Session & Add Days (7+ Days Supported):**
   - User creates an Exam Session and adds multiple **Date + Time Slot** entries (e.g., `16-11-2026 | 09:00 to 10:30 AM`, `16-11-2026 | 11:30 to 01:00 PM`, `17-11-2026 | 09:00 to 10:30 AM`, etc.).
2. **Slot Paper Selection:**
   - For each Date + Time Slot, user checks which **Classes (Batch + Program + Section)** have an exam and selects their **Subject** from that Program's subject list.
   - App automatically computes each class's **Net Effective Student Count** (`Regular - Dropped + Added`) and total slot headcount.
3. **User-Controlled Anti-Cheating Grouping (Critical Rule):**
   - Do **NOT** rely solely on `Course Code` equality (because different programs may teach the same subject under different course codes).
   - Display the selected classes for that time slot and let the user explicitly assign/toggle **Paper Group Badges (`Group 1`, `Group 2`, `Group 3`...)** or toggle *"Can sit beside each other"*:
     - Classes in **different Paper Groups** (different exams) **CAN** sit next to each other on the same bench (`Group 1 | Group 2 | Group 1`).
     - Classes in the **same Paper Group** (same exam) **CANNOT** sit adjacent on the same bench.
   - Pre-fill Paper Groups automatically by matching `Subject Name` as a helpful default, while giving the user 1-click override control.
4. **Room Selection & Strict Capacity Gate:**
   - User selects rooms for that Date/Time slot.
   - Enforce the **Strict Capacity Gate**: if `selectedRoomCapacity < netSlotStudents`, display a clear warning (*"Capacity shortfall: X more seats needed"*) and block generation for that slot until more rooms or dynamic rows are added.
5. **Bench-Interleaved Seat Allocation:**
   - Interleave incompatible Paper Groups across multi-column benches (`Group 1 | Group 2 | Group 1` on 3-column benches; `Group 1 | Group 2` on 2-column benches; alternating front-to-back on 1-column benches; leaving middle seats empty if only one Paper Group remains).

---

## 4. Instant Search (By Section/Class & By Roll No)
Add a prominent **Search Bar** inside the Seating View (filterable across the active slot or entire Date Sheet):
- **Search by Class / Section** (e.g., `CS 5A` or `BSCS 1st (D)`):
  - Displays a summary card listing **every Room** where that section is seated, student count per room, and `REG NO` range in each room.
- **Search by Roll No (`REG NO`)** (e.g., `24-NTU-CS-FL-1130`):
  - Immediately displays: **Room Name**, **Date & Time**, **Seating Section (`Sitting 1` / `Sitting 2`)**, **Zone (`Front On-Chair` / `Fixed` / `Back On-Chair`)**, **Row #**, and **Seat #**, with a **`Locate in Room`** button that opens that room tab and highlights the student's cell.

---

## 5. Official Black & White PDF Export (Exact University Template)
Generate crisp, pure **black-and-white (`#000000` ink on `#FFFFFF` page)** print-ready PDFs matching the university's official layout (1 room per page; exportable per room, per time slot, or full multi-day date sheet):

### Exact Page Structure (Top to Bottom)
1. **Directive Header (Top Left/Center):**
   - `"Students of [Comma-separated Participating Classes, e.g., BSCS 1st (D) and BSCS 5th (B)] Semesters are directed to sit in [Room Name] according to the given seating plan."`
2. **Document Title:**
   - `"Seating Plan for [Room Name] ([Formatted Date, e.g., November 16, 2026])"`
3. **`Front` Banner:**
   - Centered bold `Front` label above the seating grid.
4. **Front Dynamic Rows (`On-Chair`):**
   - If the room has `frontDynamic` seats occupied, render each chair slot with **`On-Chair`** printed in bold directly above the student's **`REG NO`** cell, respecting the central **`AISLE`** gap.
5. **Main Fixed Seating Grid:**
   - Column Header Row: Print the **Class/Section name** (e.g., `BSCS 1st (D)` | `BSCS 5th (B)` | `BSCS 1st (D)`) at the top of each column, separated by a clearly labeled vertical **`AISLE`** column between sections (`Sitting 1`, `Sitting 2`, etc.).
   - Seat Cells: Clean black-bordered rectangular cells containing each student's **`REG NO`** in bold legible monospace/sans-serif text (with subtle tag or asterisk if repeat/add if enabled, or clean `REG NO` matching the official sheet).
6. **Back Dynamic Rows (`On-Chair`):**
   - If the room has `backDynamic` seats occupied, render them below the fixed grid using the same **`On-Chair`** header + **`REG NO`** cell format.
7. **Bottom Exam Control & Summary Footer:**
   - **Left Column:**
     - `Date:-` `[DD-MM-YYYY]`
     - `Time:-` `[09:00 to 10:30 AM]`
     - **Class Count Summary Table** for that specific room (each participating class name + its seated student count, followed by bold **`Total`**).
   - **Right Column:**
     - `No. of Answer Books provided: _______________`
     - `No. of Answer Books unused: _________________`
     - `Sr. No. of unused Answer Books: _____________`
     - `Invigilator Name: _______________   Signature: _______________`