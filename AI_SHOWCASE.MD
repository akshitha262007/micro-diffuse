# AI-Powered Workflow Story — MICRO-DEFUSE: Booth Edition

**Hackathon:** Cloud9 × JetBrains: Sky's The Limit 2026  
**Category:** Category 3 — Event Mini Game (+ Bonus Prize: Best AI-Powered Workflow Story)  
**Primary IDE:** WebStorm (JetBrains) — `.idea/` committed to this repo as proof

## 1. How I Used JetBrains & AI Together
I started with a simple React + TypeScript + Vite prototype in WebStorm (`npm create vite@latest micro-defuse -- --template react-ts`). Rather than accepting the first working draft, I treated AI as an iterative design and engineering partner inside my workflow:

- **V1 → V2 (Escaping "Quiz Form" Feel):** Initial drafts used DOM buttons (color matching, sliders, keypads). After playtesting, I realized judges wouldn't feel a live esports booth rush from clicking buttons, so I pivoted the entire game core to a **60fps HTML5 Canvas engine** using `requestAnimationFrame`.
- **V2 → V3 (Fixing Real Bugs):** During local testing, Vite's default `index.css` collided with `App.css`, and an empty `useEffect` dependency array prevented the canvas loop from mounting on game start. I traced and fixed both directly in WebStorm, switching the loop trigger to `[phase]`.
- **V3 → V4 (Editorial-Arcade UI & Booth Flow):** Generic pastel glass cards looked too template-like and lacked a quick reset for booth crowds. I redesigned the interface into a crisp editorial-arcade layout with sumi-ink borders, offset shadows, an instant **Home / New Player** button, a local leaderboard, and a built-in **Booth QR Pass**.
- **V4 → Final (Playtest-Driven Mechanics):** I replaced an unintuitive static node-slice drill and a confusing spinning tether mechanic after honest playtesting, landing on **4 immediately readable mechanics**:
  1. **Ring Lock (×2)** — Double-snap timing with hit-stop and particle bursts.
  2. **Core Ricochet** — One-shot wall-bank laser across arena relays.
  3. **Shield Deflect** — Real-time radial tracking to block incoming spikes.
  4. **Overload Purge** — High-adrenaline tap-to-vent pressure nodes with blue decoys.

## 2. Key Technical Highlights
- Single-loop 60fps HTML5 Canvas renderer decoupled from React re-renders via `useRef`.
- Hit-stop freeze frames, screen shake, floating score popups, and particle bursts.
- Zero external game-engine dependencies or copyrighted assets.
- Zero-dependency deterministic QR matrix generator for instant mobile booth testing.
