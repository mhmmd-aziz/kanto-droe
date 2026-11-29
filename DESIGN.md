# DESIGN.md — KANTOR AI Studio Console & 3D Virtual Office

## Design Read
Reading this as: Two-floor 3D affiliate video production studio and operational admin console for affiliate automation operators, in an Architectural Broadcast Studio style, Dial: ENERGY 2 / RHYTHM 3 / MOTION 2.

## Identity & Character
- **Product**: KANTOR AI (Multi-Agent Affiliate Studio: Analisis -> Editor + Skill -> Google Flow -> Upload -> Manajer).
- **Spatial Concept**: Two-level physical studio separating **Lantai 1: TikTok Studio** (ground floor) and **Lantai 2: Shopee Studio** (mezzanine loft connected by oak-and-glass stairs), populated by seated specialists, walking/monitoring staff, and a visible 3D task ticket passed from station to station.
- **Visual Motif**: Warm studio ledger lines and a single Terracotta Broadcast Accent (`#D94E28`) marking the active production action, active floor/nav destination, and live ticket handoff.

## Palette (R-29: 2 Core Neutrals + 1 Deliberate Accent)
- **Light Mode (Putih)**:
  - Canvas: `#F6F4EF` (Warm Studio Paper)
  - Surface: `#FFFFFF` (Crisp Card / Panel)
  - Subtle Surface: `#EFECE5`
  - Border: `#E2DDD3`
  - Primary Text: `#141413`
  - Secondary Text: `#57544E`
- **Dark Mode (Gelap)**:
  - Canvas: `#111110` (Warm Carbon)
  - Surface: `#191816` (Studio Console)
  - Subtle Surface: `#22201D`
  - Border: `#2D2A26`
  - Primary Text: `#F4F2ED`
  - Secondary Text: `#A39E94`
- **Deliberate Accent**: `#D94E28` (Terracotta Studio Signal — used strictly for primary production trigger, active destination mark, and ticket focus).
- **Semantic Status (state-only, no decorative glow)**:
  - Active/Success: `#16A34A` / `#22C55E`
  - Warning/Retry/Delay: `#D97706` / `#F59E0B`
  - Error/Exhausted: `#DC2626` / `#EF4444`

## Typography (R-06)
- **Display (`Space Grotesk`)**: Architectural section titles and studio headers, sentence case, tight tracking.
- **Body (`Inter`)**: Operational copy, controls, and descriptions at minimum `12px` (`text-xs` / `text-sm`), high legibility.
- **Technical (`JetBrains Mono`)**: Strictly for tabular metrics, token counters, JSON/code blueprints, and timestamps.

## Dials & Constraints
- **ENERGY 2**: Confident studio console with clear focal hierarchy, zero loud neon gradients (R-01) and zero sterile grey-on-grey defaults.
- **RHYTHM 3**: Varied layouts per section (active ticket focal header + split watchdog ledger + asymmetric reel strip + real table), never uniform card grids (R-14).
- **MOTION 2**: Purposeful transitions on live ticket handoffs in 3D, roaming workers, and interactive drawers; UI chrome stays calm without endless pulse loops (R-19).
- **Glass Dose Cap (R-10)**: At most 1 floating 3D camera overlay uses blur; all navbar, sidebar, cards, and modals stay solid matte surfaces.
- **Copywriting (R-02, R-04, R-16)**: Zero em dashes (`—`), zero decorative emoji in UI chrome, zero buzzwords.
