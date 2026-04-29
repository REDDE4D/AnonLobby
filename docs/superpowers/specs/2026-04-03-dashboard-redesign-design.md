# Dashboard Redesign — Design Spec

## Context

The AnonLobby dashboard is a 35-page admin panel for managing Telegram anonymous relay bots. The current frontend uses a custom Tailwind-based design system with glassmorphism effects, 5 themes, and a traditional collapsible sidebar. While functional, it feels flat, navigation is overwhelming (7 sections, 35+ items), and the dense admin workflows lack power-user optimizations. This redesign modernizes the UI while retaining 100% of existing functionality and data.

**Goal**: A stunning, glass-atmospheric, information-dense dashboard with power-user navigation, real-time awareness, and visual depth — without losing any existing pages, features, or data.

## Design Decisions

| Decision | Choice |
|----------|--------|
| Aesthetic | Glass & Atmospheric — frosted panels, soft glows, depth through transparency |
| Navigation | Icon Rail (60px) + Flyout Panel (200px) |
| Information Density | Dense & Power-User — tight spacing, 4-5 column stat grids, compact rows |
| Themes | Keep 5 themes, refined for glass aesthetic (Vibrant, Ocean, Sunset, Forest, Monochrome) |
| Dark/Light | Yes, both modes supported per theme |
| Command Palette | Yes (Cmd+K) — search users, pages, settings, actions |
| Bot Identity | Prominent accent-tinted pill in top bar before breadcrumbs |

## Approach: Incremental Shell-First Redesign

Redesign in layers. Each phase is independently shippable.

1. **Phase 1 — Shell**: Icon rail, flyout nav, top bar, stats strip, system status bar, command palette
2. **Phase 2 — Component Library**: Redesign ui/ primitives (Card, Button, Modal, Badge, Input, Table)
3. **Phase 3 — Core Pages**: Dashboard, Users, Moderation, UserDetail
4. **Phase 4 — Remaining Pages**: Settings, Stats, Roles, Admin, all other pages
5. **Phase 5 — Polish**: Animations, transitions, micro-interactions, theme refinement

---

## Phase 1: Shell

### Icon Rail (60px, always visible)

- **Top**: Bot avatar/initial with gradient background and glow shadow. Clicking opens bot switcher.
- **Middle**: 6 section icons stacked vertically:
  - Overview (home)
  - Users
  - Moderation (with notification dot when pending flags/approvals exist)
  - Analytics
  - Content
  - Admin/Settings
- **Bottom**: Search icon (opens Cmd+K), Notification bell (with count badge + glow), Account avatar
- **Active state**: Tinted background + border + glow shadow on active section icon
- **Hover**: Subtle background tint, tooltip with section name

### Flyout Panel (200px, toggleable)

- Appears on icon click, shows sub-pages for that section
- Glass background with `backdrop-filter: blur(20px)`
- Section header (uppercase, accent-colored)
- Sub-page items with icons, active item highlighted
- "Quick Actions" sub-section where relevant (e.g., Multi-Ban under Users)
- Auto-closes on page selection (configurable: can be pinned open)

### Navigation Grouping (6 sections, down from 7)

| Section | Pages |
|---------|-------|
| **Overview** | Dashboard |
| **Users** | All Users, Inactive, Archived, Check Blocked, Multi-Ban, Cross-Bot Users |
| **Moderation** | Approvals/Flags/Actions (tabbed), Cases, Blocked Media |
| **Analytics** | Statistics, Cross-Bot Stats |
| **Content** | Rules, Rejection Reasons, Announcements, Bulk Announcements, Vouchers, Purchases, Topics |
| **Admin** | Settings, Roles, Environment, System, Admin Management, Archive Integrity, Audit Logs, Bots, Sessions, MFA Setup, Account Settings, Notifications |

### Top Bar (48px)

- **Left**: Accent-tinted bot pill (green status dot + bot name + dropdown arrow) → separator → breadcrumb trail (Section / Page)
- **Right**: Cmd+K hint badge, WebSocket connection indicator
- Bot pill background: `rgba(accent, 0.1)` with `border: 1px solid rgba(accent, 0.2)`, rounded
- Clicking bot pill opens dropdown to switch bots

### Stats Strip (below top bar)

- 5 key metrics in a single row, divided by subtle vertical lines
- Each metric: icon (tinted background) + value (bold white) + label (muted)
- Context-aware per section:
  - **Overview/Users**: Total Users, Active Now, Pending, Open Flags, Messages Today
  - **Moderation**: Pending Approvals, Open Flags, Active Cases, Bans Today, Warnings Today
  - **Analytics**: Total Users, Daily Active, Weekly Active, Messages Today, Media Today
- Values update in real-time via WebSocket

### System Status Bar (28px, bottom)

- Always visible, does not compete with content
- Items: Bot Online/Offline (dot with glow), Queue Health, Workers (3/3), Last Relay time, Memory usage, Version
- Green dot + glow = healthy; red = issue
- Click expands into full system health panel (links to System page)

### Command Palette (Cmd+K overlay)

- Centered overlay with blur backdrop, glass panel with glow shadow
- Search input with accent-colored search icon
- Results grouped by type: **Users**, **Pages**, **Settings**, **Actions**
- User results show: avatar, name, @username, role, status badge, rank, ID
- Page results show: icon, page name, section
- Action results: ban, warn, mute, switch bot, export
- Keyboard navigation: arrow keys, Enter to open, Tab to preview, Esc to close
- Footer with keyboard shortcut hints
- Empty state: recent items + frequent pages
- Also accessible via search icon in the icon rail

---

## Phase 2: Component Library

All components in `dashboard/src/components/ui/`. Existing component files are updated, not replaced.

### Button

8 variants: Primary (gradient + glow), Secondary (glass border), Ghost, Danger, Success, Warning, Small, Icon-only.

- Primary: `background: linear-gradient(135deg, #6366f1, #7c3aed)` with `box-shadow: 0 0 16px rgba(99,102,241,0.3)`
- Danger/Success/Warning: tinted background with matching border (e.g., `rgba(239,68,68,0.12)`)
- Sizes: sm (4px 10px), md (7px 16px), lg (9px 20px)
- Border radius: 8px (sm: 6px)

### Badge

- Status pills: rounded-full, tinted background, no border. Colors: green (Active), orange (Pending), red (Banned), neutral (gray)
- Role badges: accent-colored text (purple for Mod, yellow for Admin)
- Dot indicators: 6px circle with matching `box-shadow` glow
- Count badges: solid background (red), white text, min-width for single digits

### Card

- Base: `background: rgba(255,255,255,0.03)`, `border: 1px solid rgba(255,255,255,0.06)`, `border-radius: 12px` (dense: 10px), `backdrop-filter: blur(12px)`
- Inset shadow: `box-shadow: 0 4px 16px rgba(0,0,0,0.15), 0 0 0 1px rgba(255,255,255,0.02) inset`
- Alert variant: tinted background and border matching severity color
- Stat card: icon (top-left, tinted bg), trend indicator (top-right), value (large bold), label (muted small)

### Modal

- Backdrop: `rgba(8,7,26,0.9)` with `backdrop-filter: blur(8px)`
- Panel: glass background, `border-radius: 14px`, deep shadow with subtle accent glow
- Header: title + close button
- Footer: action buttons right-aligned

### Input

- Base: `background: rgba(255,255,255,0.04)`, `border: 1px solid rgba(255,255,255,0.1)`, `border-radius: 8px`, `padding: 8px 12px`
- Focus: border brightens to `rgba(99,102,241,0.4)`
- Label: muted text above, 11px, font-weight 500
- Search variant: search icon prefix

### Select

- Same styling as Input with dropdown chevron
- Dropdown panel: glass background, same border/shadow as Modal

### Toggle

- Track: 40x22px, rounded-full
- Active: gradient background with glow
- Thumb: white circle with subtle shadow

### DataTable (enhanced)

- Glass container with inset shadow
- **Header**: uppercase, letter-spaced, muted text. Sortable columns show arrow indicator
- **Rows**: compact 6px vertical padding. Zebra striping via `rgba(255,255,255,0.01)`
- **Hover state**: tinted background (`rgba(accent,0.04)`) + left accent border (2px)
- **Quick actions on hover**: inline buttons replace the "..." menu — contextual per row status (View always, then Approve/Reject for pending, Warn/Ban for active, Unban for banned)
- **Checkbox column**: select rows for bulk actions
- **Filter bar**: search input + dropdown filter chips (Status, Role, Rank, Date Range) + active filters as dismissible chips + column visibility toggle
- **Pagination bar**: rows per page selector (25/50/100/200), page range display, page number buttons with ellipsis
- **Bulk actions bar**: appears when rows selected — shows count + contextual actions (Ban, Warn, Export)
- Filters persist in URL params (shareable/bookmarkable)

---

## Phase 3: Core Pages

### Dashboard (Overview)

- 5 stat cards in dense row (Total Users, Active Now, Pending, Open Flags, Messages Today)
- 2:1 grid below: Activity chart (left, 7D/30D/90D toggle, bar chart) + Live Activity feed (right, color-coded event stream with relative timestamps)
- Bottom 1:1 grid: Pending Approvals (with inline approve/reject buttons) + Recent Flags (with navigate arrow)
- All cards use glass depth styling

### Users Page

- Uses enhanced DataTable with all filter/pagination/bulk features
- Columns: checkbox, User (avatar + name + @username), Role, Status, Rank, Last Active, Actions
- Tab navigation preserved: All Users, Inactive, Archived, Check Blocked (as sub-pages in flyout, not tabs)

### Moderation Page

- 3 tabs retained: Approvals, Flags, Actions
- Each tab uses the redesigned card and table components
- Approval cards show user preview with inline approve/reject/block actions
- Flag cards show flagged content with resolve/dismiss/warn/ban actions

### User Detail Page

- Header: large user info card with avatar, status badges, role, rank
- Grid layout for sections: Telegram Profile, Statistics, Timeline, Moderation History, Raw Data
- Action buttons in header: Ban/Warn/Mute/Kick with contextual visibility
- Media activity chart with glass styling

---

## Phase 4: Remaining Pages

All 30+ remaining pages get the new shell automatically (Phase 1). Their content is updated to use Phase 2 components. Page-specific layouts are refined but structure is preserved:

- **Settings**: Searchable grouped settings with redesigned editors
- **Stats**: Multi-tab analytics with glass chart containers
- **Roles**: Role editor with permission grid
- **Audit Logs**: Enhanced DataTable with filters and detail modal
- **Bots**: Bot management cards with status indicators
- **All others**: Same data and functionality, new components

---

## Phase 5: Polish

- **Page transitions**: Fade + subtle slide on route change
- **Card hover**: Gentle lift (translateY -1px) with shadow expansion
- **Loading states**: Skeleton components with shimmer animation (existing pattern, refined)
- **Micro-interactions**: Button press scale, toggle slide, badge count animate
- **Theme refinement**: Each of 5 themes gets tuned color palettes for the glass aesthetic
- **Background**: Radial gradient halos (subtle purple/indigo) that shift per section
- **Notification toast**: Slide-in from top-right with glass styling and auto-dismiss

---

## Visual Depth Principles

These rules apply across all phases:

1. **Layered glass**: Background → cards → modals, each layer slightly brighter/more opaque
2. **Glow accents**: Active elements get colored `box-shadow` glow (e.g., `0 0 12px rgba(accent, 0.2)`)
3. **Inset borders**: `0 0 0 1px rgba(255,255,255,0.02-0.04) inset` on glass surfaces for edge definition
4. **Radial background halos**: Subtle `radial-gradient` positioned off-center for atmospheric depth
5. **Status glow**: Online/active dots have matching colored glow shadows
6. **Hover lift**: Cards and interactive elements lift slightly on hover with shadow expansion

---

## Technical Approach

### What Changes

- `dashboard/src/components/ui/` — all primitives redesigned
- `dashboard/src/components/Layout.tsx` — new shell (icon rail, top bar, stats strip, status bar)
- `dashboard/src/components/Sidebar.tsx` — replaced by icon rail + flyout panel
- `dashboard/src/index.css` — updated CSS variables, new glass utilities
- `dashboard/src/themes/` — all 5 themes tuned for glass aesthetic
- New: `dashboard/src/components/CommandPalette.tsx`
- New: `dashboard/src/components/IconRail.tsx`
- New: `dashboard/src/components/FlyoutPanel.tsx`
- New: `dashboard/src/components/StatsStrip.tsx`
- New: `dashboard/src/components/SystemStatusBar.tsx`

### What Stays the Same

- All API clients (`dashboard/src/api/`) — untouched
- All context providers (`dashboard/src/context/`) — untouched
- All routing (`App.tsx`) — same routes, same lazy loading
- All backend code — untouched
- All page data logic — only JSX/styling changes
- WebSocket event system — untouched (feeds stats strip + activity feed)
- Authentication flow — untouched

### Key Libraries

- **Tailwind CSS 4** — keep, update custom theme tokens
- **Recharts** — keep for charts, restyle with glass theme
- **@tanstack/react-query** — keep
- **@tanstack/react-virtual** — keep for table virtualization
- **@dnd-kit** — keep for drag-and-drop
- **No new UI libraries added** — all custom components

---

## Verification

After each phase:

1. **Phase 1**: Navigate all 35+ pages via icon rail + flyout. Verify bot switcher works. Open Cmd+K and search for a user, a page, and an action. Verify stats strip shows live data. Check system status bar reflects actual bot health.
2. **Phase 2**: Visually inspect all component variants in context. Verify dark/light mode works. Switch between all 5 themes. Check table filtering, sorting, pagination, bulk selection, and hover actions.
3. **Phase 3**: Dashboard shows real-time stats, chart renders, activity feed updates live. Users page filters/paginates correctly. Moderation approve/reject/flag actions work. User detail shows all sections with data.
4. **Phase 4**: Every remaining page renders correctly with new components. No broken layouts. All forms, modals, and actions functional.
5. **Phase 5**: Smooth transitions between pages. Hover effects work. Loading skeletons show during data fetch. No performance regressions.

Cross-cutting: `npm run build` succeeds with no TypeScript errors at each phase.
