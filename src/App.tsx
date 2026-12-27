import { useEffect, useMemo, useRef, useState } from 'react';
import './App.css';

type Phase = 'idle' | 'playing' | 'won' | 'lost';
type Difficulty = 'booth' | 'clutch' | 'overclock';
type Mechanic = 'ring' | 'ricochet' | 'shield' | 'purge';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
}

interface FloatingText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

interface Spike {
  angle: number;
  dist: number;
  speed: number;
}

interface RelayTarget {
  x: number;
  y: number;
  hit: boolean;
}

interface PressureVent {
  id: number;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  hot: boolean;
  age: number;
  ttl: number;
}

interface LeaderboardEntry {
  id: number;
  name: string;
  score: number;
  timeLeft: number;
  mode: Difficulty;
}

const MODES: Record<
    Difficulty,
    {
      label: string;
      duration: number;
      waves: number;
      ringSpeed: number;
      spikeSpeed: number;
      shieldArc: number;
      shieldDuration: number;
      relayCount: number;
      purgeTarget: number;
      penalty: number;
    }
> = {
  booth: {
    label: 'Booth Run',
    duration: 58,
    waves: 8,
    ringSpeed: 105,
    spikeSpeed: 118,
    shieldArc: 1.34,
    shieldDuration: 6.0,
    relayCount: 2,
    purgeTarget: 4,
    penalty: 1.2,
  },
  clutch: {
    label: 'Clutch Pro',
    duration: 50,
    waves: 10,
    ringSpeed: 145,
    spikeSpeed: 160,
    shieldArc: 1.06,
    shieldDuration: 7.0,
    relayCount: 3,
    purgeTarget: 5,
    penalty: 1.7,
  },
  overclock: {
    label: 'Overclock',
    duration: 44,
    waves: 12,
    ringSpeed: 185,
    spikeSpeed: 205,
    shieldArc: 0.88,
    shieldDuration: 7.5,
    relayCount: 3,
    purgeTarget: 6,
    penalty: 2.2,
  },
};

const ORDER: Mechanic[] = ['ring', 'ricochet', 'shield', 'purge'];

function buildQrMatrix(input: string, size = 21): boolean[][] {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const grid: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const finder = (r0: number, c0: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const edge = r === 0 || r === 6 || c === 0 || c === 6;
        const dot = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[r0 + r][c0 + c] = edge || dot;
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if ((r < 8 && c < 8) || (r < 8 && c >= size - 8) || (r >= size - 8 && c < 8)) continue;
      grid[r][c] = ((hash ^ (r * 73856093) ^ (c * 19349663)) >>> 0) % 3 === 0;
    }
  }
  return grid;
}

function computeBankPath(
    cx: number,
    cy: number,
    angle: number,
    arenaR: number
): { x: number; y: number }[] {
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  const wallX = cx + dirX * arenaR;
  const wallY = cy + dirY * arenaR;

  // Reflect direction across radial normal at wall impact
  const nx = dirX;
  const ny = dirY;
  const dot = dirX * nx + dirY * ny;
  const refX = dirX - 2 * dot * nx;
  const refY = dirY - 2 * dot * ny;

  // Slight angular bank offset for dramatic cross-arena shot
  const bankAngle = Math.atan2(refY, refX) + 0.55;
  const endX = cx + Math.cos(bankAngle) * (arenaR * 0.92);
  const endY = cy + Math.sin(bankAngle) * (arenaR * 0.92);

  return [
    { x: cx, y: cy },
    { x: wallX, y: wallY },
    { x: endX, y: endY },
  ];
}

function pointToSegmentDist(
    px: number,
    py: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [mode, setMode] = useState<Difficulty>('booth');
  const [phase, setPhase] = useState<Phase>('idle');
  const [wave, setWave] = useState(0);
  const [mechanic, setMechanic] = useState<Mechanic>('ring');
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(1);
  const [shieldHp, setShieldHp] = useState(100);
  const [timeLeft, setTimeLeft] = useState(MODES.booth.duration);
  const [callsign, setCallsign] = useState('PLAYER-1');
  const [showQr, setShowQr] = useState(false);
  const [boothUrl, setBoothUrl] = useState(() => window.location.href);
  const [banner, setBanner] = useState('SNAP ON GREEN');
  const [loseReason, setLoseReason] = useState('Time expired.');

  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('micro_defuse_lb_v7') || '[]');
    } catch {
      return [];
    }
  });

  const sim = useRef({
    phase: 'idle' as Phase,
    mode: 'booth' as Difficulty,
    wave: 0,
    mechanic: 'ring' as Mechanic,
    timeLeft: MODES.booth.duration,
    score: 0,
    combo: 1,
    shieldHp: 100,
    ringR: 185,
    ringDir: -1,
    bandMin: 74,
    bandMax: 118,
    ringSubHits: 0,
    aimAngle: -0.6,
    relays: [] as RelayTarget[],
    shotFlash: 0,
    shotSegments: [] as { x: number; y: number }[],
    pointerDown: false,
    px: 340,
    py: 210,
    shieldAngle: 0,
    spikes: [] as Spike[],
    spikeCooldown: 0.4,
    shieldTimer: 0,
    vents: [] as PressureVent[],
    ventId: 1,
    ventSpawnTimer: 0.25,
    purgedCount: 0,
    particles: [] as Particle[],
    popups: [] as FloatingText[],
    shake: 0,
    hitStop: 0,
    graceTimer: 0,
  });

  const cfg = MODES[mode];

  const burst = (x: number, y: number, color: string, count = 22) => {
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + Math.random() * 0.3;
      const spd = 90 + Math.random() * 190;
      sim.current.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.5,
        maxLife: 0.5,
        color,
      });
    }
  };

  const addPopup = (x: number, y: number, text: string, color: string) => {
    sim.current.popups.push({ x, y, text, color, life: 0.75 });
  };

  const setupWave = (cx: number, cy: number, nextWave: number, m: Difficulty) => {
    const s = sim.current;
    const mCfg = MODES[m];
    const mech = ORDER[nextWave % ORDER.length];
    s.wave = nextWave;
    s.mechanic = mech;
    s.graceTimer = 0.35;
    s.ringSubHits = 0;
    s.shotFlash = 0;
    setWave(nextWave);
    setMechanic(mech);

    if (mech === 'ring') {
      s.ringR = 188;
      s.ringDir = -1;
      const center = 88 + Math.random() * 24;
      const half = m === 'booth' ? 24 : m === 'clutch' ? 19 : 15;
      s.bandMin = center - half;
      s.bandMax = center + half;
      setBanner('RING LOCK · Hit SPACE or click twice inside green band');
    } else if (mech === 'ricochet') {
      const count = mCfg.relayCount;
      s.relays = Array.from({ length: count }, (_, i) => {
        const ang = -2.2 + (i / Math.max(1, count - 1)) * 2.8 + (Math.random() - 0.5) * 0.35;
        const dist = 108 + (i % 2) * 42;
        return { x: cx + Math.cos(ang) * dist, y: cy + Math.sin(ang) * dist, hit: false };
      });
      setBanner(`CORE RICOCHET · Aim & click/SPACE to bank across all ${count} relays`);
    } else if (mech === 'shield') {
      s.spikes = [];
      s.spikeCooldown = 0.45;
      s.shieldTimer = 0;
      setBanner(`SHIELD DEFLECT · Block incoming spikes for ${mCfg.shieldDuration}s`);
    } else {
      s.vents = [];
      s.ventSpawnTimer = 0.15;
      s.purgedCount = 0;
      setBanner(`OVERLOAD PURGE · Tap ${mCfg.purgeTarget} ORANGE vents · Ignore BLUE decoys`);
    }
  };

  const endRun = (won: boolean, reason: string) => {
    const s = sim.current;
    s.phase = won ? 'won' : 'lost';
    setPhase(s.phase);
    setLoseReason(reason);
    setTimeLeft(Number(s.timeLeft.toFixed(2)));
    setShieldHp(Math.round(s.shieldHp));
    setScore(s.score);
    if (won) {
      const finalScore = s.score + Math.round(s.timeLeft * 60 + s.shieldHp * 4);
      setScore(finalScore);
      const entry: LeaderboardEntry = {
        id: Date.now(),
        name: callsign.trim() || 'PLAYER',
        score: finalScore,
        timeLeft: Number(s.timeLeft.toFixed(2)),
        mode: s.mode,
      };
      setLeaderboard((prev) => {
        const next = [...prev, entry].sort((a, b) => b.score - a.score).slice(0, 6);
        try {
          localStorage.setItem('micro_defuse_lb_v7', JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    }
  };

  const waveCleared = (cx: number, cy: number) => {
    const s = sim.current;
    const mCfg = MODES[s.mode];
    const pts = 350 * s.combo;
    s.score += pts;
    s.combo += 1;
    s.hitStop = 0.045;
    s.shake = 6;
    burst(cx, cy, '#059669', 26);
    addPopup(cx, cy - 38, `LOCKED +${pts}`, '#059669');
    setScore(s.score);
    setCombo(s.combo);
    if (s.wave + 1 >= mCfg.waves) {
      endRun(true, 'Arena core stabilized.');
    } else {
      setupWave(cx, cy, s.wave + 1, s.mode);
    }
  };

  const waveFault = (cx: number, cy: number, reason: string) => {
    const s = sim.current;
    if (s.graceTimer > 0) return;
    const mCfg = MODES[s.mode];
    s.combo = 1;
    s.shieldHp = Math.max(0, s.shieldHp - 20);
    s.timeLeft = Math.max(0, s.timeLeft - mCfg.penalty);
    s.shake = 12;
    burst(cx, cy, '#e11d48', 20);
    addPopup(cx, cy - 36, `-${mCfg.penalty}s`, '#e11d48');
    setCombo(1);
    setShieldHp(Math.round(s.shieldHp));
    setTimeLeft(Number(s.timeLeft.toFixed(2)));
    setBanner(`${reason} · -${mCfg.penalty}s penalty`);
    if (s.shieldHp <= 0) endRun(false, 'Shield depleted.');
    else if (s.timeLeft <= 0) endRun(false, 'Timer hit 0.00s.');
  };

  const goHome = () => {
    sim.current.phase = 'idle';
    sim.current.pointerDown = false;
    setPhase('idle');
    setTimeLeft(MODES[mode].duration);
    setShieldHp(100);
    setCombo(1);
    setScore(0);
    setWave(0);
  };

  const startGame = () => {
    const canvas = canvasRef.current;
    const cx = canvas ? canvas.width / 2 : 340;
    const cy = canvas ? canvas.height / 2 : 210;
    const mCfg = MODES[mode];
    const s = sim.current;
    s.phase = 'playing';
    s.mode = mode;
    s.timeLeft = mCfg.duration;
    s.score = 0;
    s.combo = 1;
    s.shieldHp = 100;
    s.particles = [];
    s.popups = [];
    s.spikes = [];
    s.vents = [];
    s.relays = [];
    s.pointerDown = false;
    s.shake = 0;
    s.hitStop = 0;
    setScore(0);
    setCombo(1);
    setShieldHp(100);
    setTimeLeft(mCfg.duration);
    setupWave(cx, cy, 0, mode);
    setPhase('playing');
  };

  const fireRicochet = (cx: number, cy: number) => {
    const s = sim.current;
    const pts = computeBankPath(cx, cy, s.aimAngle, 185);
    s.shotSegments = pts;
    s.shotFlash = 0.28;

    let newlyTagged = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      for (const r of s.relays) {
        if (!r.hit && pointToSegmentDist(r.x, r.y, a.x, a.y, b.x, b.y) < 34) {
          r.hit = true;
          newlyTagged += 1;
          burst(r.x, r.y, '#ff6b00', 16);
        }
      }
    }

    if (newlyTagged > 0) {
      s.score += newlyTagged * 140 * s.combo;
      addPopup(cx, cy - 34, `BANK ×${newlyTagged}`, '#ff6b00');
      setScore(s.score);
    }

    if (s.relays.length > 0 && s.relays.every((r) => r.hit)) {
      waveCleared(cx, cy);
    } else if (newlyTagged === 0) {
      waveFault(cx, cy, 'Bank shot missed relays');
    }
  };

  const handlePrimaryAction = (canvasX?: number, canvasY?: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const s = sim.current;
    if (s.phase !== 'playing') return;

    if (s.mechanic === 'ring') {
      if (s.ringR >= s.bandMin && s.ringR <= s.bandMax) {
        s.ringSubHits += 1;
        if (s.ringSubHits >= 2) {
          waveCleared(cx, cy);
        } else {
          s.score += 180 * s.combo;
          s.ringR = 192;
          s.ringDir = -1;
          s.hitStop = 0.035;
          burst(cx, cy, '#0284c7', 16);
          addPopup(cx, cy - 32, '1/2 HIT!', '#0284c7');
          setScore(s.score);
          setBanner('RING LOCK · One more hit to clear wave!');
        }
      } else {
        waveFault(cx, cy, 'Missed green band');
      }
    } else if (s.mechanic === 'ricochet') {
      fireRicochet(cx, cy);
    } else if (s.mechanic === 'purge' && canvasX !== undefined && canvasY !== undefined) {
      const idx = s.vents.findIndex((v) => Math.hypot(v.x - canvasX, v.y - canvasY) <= v.radius + 14);
      if (idx >= 0) {
        const vent = s.vents[idx];
        s.vents.splice(idx, 1);
        if (vent.hot) {
          s.purgedCount += 1;
          s.score += 160 * s.combo;
          burst(vent.x, vent.y, '#ff6b00', 16);
          addPopup(vent.x, vent.y - 16, `VENTED ${s.purgedCount}/${MODES[s.mode].purgeTarget}`, '#ff6b00');
          setScore(s.score);
          if (s.purgedCount >= MODES[s.mode].purgeTarget) {
            waveCleared(cx, cy);
          }
        } else {
          waveFault(vent.x, vent.y, 'Tapped blue decoy');
        }
      }
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && sim.current.phase === 'playing') {
        e.preventDefault();
        handlePrimaryAction();
      }
      if (e.code === 'Escape' && sim.current.phase === 'playing') {
        goHome();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (phase !== 'playing') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();
    let sync = 0;

    const loop = (now: number) => {
      const rawDt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const s = sim.current;
      const mCfg = MODES[s.mode];
      const cx = canvas.width / 2;
      const cy = canvas.height / 2;

      if (s.hitStop > 0) {
        s.hitStop = Math.max(0, s.hitStop - rawDt);
      } else if (s.phase === 'playing') {
        s.graceTimer = Math.max(0, s.graceTimer - rawDt);
        s.timeLeft = Math.max(0, s.timeLeft - rawDt);
        if (s.timeLeft <= 0) endRun(false, 'Timer hit 0.00s.');

        if (s.mechanic === 'ring') {
          s.ringR += s.ringDir * mCfg.ringSpeed * rawDt;
          if (s.ringR < 45) {
            s.ringR = 45;
            s.ringDir = 1;
          } else if (s.ringR > 195) {
            s.ringR = 195;
            s.ringDir = -1;
          }
        } else if (s.mechanic === 'ricochet') {
          if (Math.hypot(s.px - cx, s.py - cy) > 8) {
            s.aimAngle = Math.atan2(s.py - cy, s.px - cx);
          } else {
            s.aimAngle += 1.4 * rawDt;
          }
          s.shotFlash = Math.max(0, s.shotFlash - rawDt);
        } else if (s.mechanic === 'shield') {
          s.shieldTimer += rawDt;
          s.spikeCooldown -= rawDt;
          if (s.spikeCooldown <= 0) {
            s.spikeCooldown = s.mode === 'overclock' ? 0.42 : 0.62;
            s.spikes.push({
              angle: Math.random() * Math.PI * 2,
              dist: 235,
              speed: mCfg.spikeSpeed,
            });
          }
          if (Math.hypot(s.px - cx, s.py - cy) > 10) {
            s.shieldAngle = Math.atan2(s.py - cy, s.px - cx);
          }
          const nextSpikes: Spike[] = [];
          for (const sp of s.spikes) {
            sp.dist -= sp.speed * rawDt;
            const diff = Math.abs(
                Math.atan2(Math.sin(sp.angle - s.shieldAngle), Math.cos(sp.angle - s.shieldAngle))
            );
            if (sp.dist <= 78 && diff < mCfg.shieldArc / 2) {
              s.score += 65;
              burst(cx + Math.cos(sp.angle) * 78, cy + Math.sin(sp.angle) * 78, '#0284c7', 10);
              continue;
            }
            if (sp.dist <= 34) {
              waveFault(cx, cy, 'Spike hit core');
              continue;
            }
            nextSpikes.push(sp);
          }
          s.spikes = nextSpikes;
          if (s.shieldTimer >= mCfg.shieldDuration && s.phase === 'playing') waveCleared(cx, cy);
        } else if (s.mechanic === 'purge') {
          s.ventSpawnTimer -= rawDt;
          if (s.ventSpawnTimer <= 0 && s.vents.length < 6) {
            s.ventSpawnTimer = s.mode === 'overclock' ? 0.42 : 0.62;
            const ang = Math.random() * Math.PI * 2;
            const dist = 76 + Math.random() * 104;
            s.vents.push({
              id: s.ventId++,
              x: cx + Math.cos(ang) * dist,
              y: cy + Math.sin(ang) * dist,
              radius: 26,
              maxRadius: 26,
              hot: Math.random() > 0.32,
              age: 0,
              ttl: 2.3,
            });
          }
          const alive: PressureVent[] = [];
          for (const v of s.vents) {
            v.age += rawDt;
            v.radius = Math.max(8, v.maxRadius * (1 - v.age / v.ttl));
            if (v.age >= v.ttl) {
              if (v.hot) waveFault(v.x, v.y, 'Hot vent burst');
              continue;
            }
            alive.push(v);
          }
          s.vents = alive;
        }
      }

      s.shake = Math.max(0, s.shake - rawDt * 35);
      s.particles = s.particles.filter((p) => {
        p.x += p.vx * rawDt;
        p.y += p.vy * rawDt;
        p.life -= rawDt;
        return p.life > 0;
      });
      s.popups = s.popups.filter((p) => {
        p.y -= 36 * rawDt;
        p.life -= rawDt;
        return p.life > 0;
      });

      ctx.save();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (s.shake > 0.2) {
        ctx.translate((Math.random() - 0.5) * s.shake, (Math.random() - 0.5) * s.shake);
      }

      ctx.strokeStyle = 'rgba(15, 23, 42, 0.12)';
      ctx.lineWidth = 2;
      [75, 130, 185].forEach((r) => {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      });

      if (s.mechanic === 'ring') {
        ctx.beginPath();
        ctx.arc(cx, cy, (s.bandMin + s.bandMax) / 2, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(5, 150, 105, 0.28)';
        ctx.lineWidth = s.bandMax - s.bandMin;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, s.ringR, 0, Math.PI * 2);
        ctx.strokeStyle = '#ff6b00';
        ctx.lineWidth = 5;
        ctx.stroke();
      } else if (s.mechanic === 'ricochet') {
        const preview = computeBankPath(cx, cy, s.aimAngle, 185);
        ctx.setLineDash([7, 7]);
        ctx.beginPath();
        preview.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.setLineDash([]);

        if (s.shotFlash > 0 && s.shotSegments.length > 1) {
          ctx.beginPath();
          s.shotSegments.forEach((pt, idx) =>
              idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)
          );
          ctx.strokeStyle = '#ff6b00';
          ctx.lineWidth = 6;
          ctx.stroke();
        }

        s.relays.forEach((r, i) => {
          ctx.beginPath();
          ctx.arc(r.x, r.y, 22, 0, Math.PI * 2);
          ctx.fillStyle = r.hit ? '#059669' : '#ffffff';
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = r.hit ? '#064e3b' : '#0f172a';
          ctx.stroke();
          ctx.fillStyle = r.hit ? '#fff' : '#0f172a';
          ctx.font = '800 13px Space Grotesk, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`R${i + 1}`, r.x, r.y);
        });
      } else if (s.mechanic === 'shield') {
        const remain = Math.max(0, mCfg.shieldDuration - s.shieldTimer);
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 13px Space Grotesk, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`HOLD ${remain.toFixed(1)}s`, cx, 28);

        ctx.beginPath();
        ctx.arc(cx, cy, 76, s.shieldAngle - mCfg.shieldArc / 2, s.shieldAngle + mCfg.shieldArc / 2);
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 11;
        ctx.lineCap = 'round';
        ctx.stroke();

        for (const sp of s.spikes) {
          ctx.beginPath();
          ctx.arc(
              cx + Math.cos(sp.angle) * sp.dist,
              cy + Math.sin(sp.angle) * sp.dist,
              9,
              0,
              Math.PI * 2
          );
          ctx.fillStyle = '#e11d48';
          ctx.fill();
        }
      } else if (s.mechanic === 'purge') {
        ctx.fillStyle = '#0f172a';
        ctx.font = '700 13px Space Grotesk, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`PURGED ${s.purgedCount}/${mCfg.purgeTarget}`, cx, 28);

        for (const v of s.vents) {
          ctx.beginPath();
          ctx.arc(v.x, v.y, v.radius, 0, Math.PI * 2);
          ctx.fillStyle = v.hot ? '#ff6b00' : '#0284c7';
          ctx.fill();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = '#0f172a';
          ctx.stroke();
          ctx.fillStyle = '#fff';
          ctx.font = '800 10px Space Grotesk, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(v.hot ? 'HOT' : 'SKIP', v.x, v.y);
        }
      }

      // Core
      ctx.beginPath();
      ctx.arc(cx, cy, 32, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#ff6b00';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = '700 11px Space Grotesk, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('CORE', cx, cy);

      for (const p of s.particles) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      for (const pop of s.popups) {
        ctx.globalAlpha = Math.min(1, pop.life * 1.5);
        ctx.fillStyle = pop.color;
        ctx.font = '800 16px Space Grotesk, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(pop.text, pop.x, pop.y);
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      sync += rawDt;
      if (sync > 0.08 && s.phase === 'playing') {
        sync = 0;
        setTimeLeft(Number(s.timeLeft.toFixed(2)));
        setScore(s.score);
        setShieldHp(Math.round(s.shieldHp));
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  const onPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * e.currentTarget.width;
    const y = ((e.clientY - rect.top) / rect.height) * e.currentTarget.height;
    sim.current.px = x;
    sim.current.py = y;
    return { x, y };
  };

  const qr = useMemo(() => buildQrMatrix(boothUrl), [boothUrl]);
  const pct = Math.max(0, Math.min(100, (timeLeft / cfg.duration) * 100));

  return (
      <div className="app-shell">
        <header className="top-bar">
          <div>
            <span className="eyebrow">CLOUD9 × JETBRAINS · BOOTH ARCADE</span>
            <h1>MICRO-DEFUSE</h1>
          </div>
          <div className="header-actions">
            {phase !== 'idle' && (
                <button className="btn-ghost" onClick={goHome}>
                  HOME
                </button>
            )}
            <button className="btn-ghost" onClick={() => setShowQr((v) => !v)}>
              {showQr ? 'HIDE QR' : 'QR PASS'}
            </button>
            <div className="timer-box">
              <span className="label">TIMER</span>
              <span className="timer">{timeLeft.toFixed(2)}s</span>
            </div>
          </div>
        </header>

        <div className="meter-bar">
          <div className="meter-fill" style={{ width: `${pct}%` }} />
        </div>

        {showQr && (
            <section className="panel qr-card">
              <div>
                <h3>BOOTH QR PASS</h3>
                <p className="sub">Paste your live deploy URL so anyone can scan and play.</p>
                <input
                    className="url-input"
                    value={boothUrl}
                    onChange={(e) => setBoothUrl(e.target.value)}
                />
              </div>
              <svg viewBox={`0 0 ${qr.length} ${qr.length}`} className="qr-svg">
                {qr.map((row, r) =>
                    row.map((c, col) =>
                        c ? <rect key={`${r}-${col}`} x={col} y={r} width={1} height={1} fill="#0f172a" /> : null
                    )
                )}
              </svg>
            </section>
        )}

        {phase === 'idle' && (
            <section className="hero-grid">
              <div className="panel">
                <h2>Tactile Core Defusal for Live Booth Crowds.</h2>
                <p className="sub">
                  Swap players in one tap with Home. Chain Ring Locks, bank Core Ricochets, hold off
                  spike storms, and vent hot pressure nodes.
                </p>
                <div className="mode-picker">
                  {(['booth', 'clutch', 'overclock'] as Difficulty[]).map((m) => (
                      <button
                          key={m}
                          type="button"
                          className={`mode-chip ${mode === m ? 'active' : ''}`}
                          onClick={() => {
                            setMode(m);
                            setTimeLeft(MODES[m].duration);
                          }}
                      >
                        <strong>{MODES[m].label}</strong>
                        <small>
                          {MODES[m].waves} waves · {MODES[m].duration}s
                        </small>
                      </button>
                  ))}
                </div>
                <div className="hero-cta-row">
                  <input
                      className="name-input"
                      value={callsign}
                      onChange={(e) => setCallsign(e.target.value.toUpperCase())}
                      maxLength={12}
                      placeholder="CALLSIGN"
                  />
                  <button className="btn-primary" onClick={startGame}>
                    START RUN
                  </button>
                </div>
              </div>

              <aside className="panel">
                <h3>THE 4 MECHANICS</h3>
                <ul className="spec-list">
                  <li>
                    <strong>01 · Ring Lock (×2)</strong>
                    <small>Hit SPACE or click twice inside the green band.</small>
                  </li>
                  <li>
                    <strong>02 · Core Ricochet</strong>
                    <small>Aim the dashed bank line and fire across relays.</small>
                  </li>
                  <li>
                    <strong>03 · Shield Deflect</strong>
                    <small>Orbit the blue arc to block spikes until timer clears.</small>
                  </li>
                  <li>
                    <strong>04 · Overload Purge</strong>
                    <small>Tap HOT orange vents before burst; skip BLUE decoys.</small>
                  </li>
                </ul>
              </aside>
            </section>
        )}

        {phase === 'playing' && (
            <section className="panel">
              <div className="status-row">
            <span>
              WAVE {wave + 1}/{cfg.waves}
            </span>
                <span>SHIELD {shieldHp}%</span>
                <span>COMBO ×{combo}</span>
                <span>SCORE {score}</span>
              </div>
              <div className="feedback">{banner}</div>
              <canvas
                  ref={canvasRef}
                  width={680}
                  height={420}
                  className="arena-canvas"
                  onPointerDown={(e) => {
                    sim.current.pointerDown = true;
                    const pt = onPointer(e);
                    handlePrimaryAction(pt.x, pt.y);
                  }}
                  onPointerMove={(e) => {
                    onPointer(e);
                  }}
                  onPointerUp={() => {
                    sim.current.pointerDown = false;
                  }}
                  onPointerLeave={() => {
                    sim.current.pointerDown = false;
                  }}
              />
              {(mechanic === 'ring' || mechanic === 'ricochet') && (
                  <div className="center action-row">
                    <button className="btn-primary" onClick={() => handlePrimaryAction()}>
                      {mechanic === 'ring' ? 'LOCK RING (SPACE)' : 'FIRE RICOCHET (SPACE)'}
                    </button>
                    <button className="btn-ghost" onClick={goHome}>
                      EXIT TO HOME
                    </button>
                  </div>
              )}
            </section>
        )}

        {(phase === 'won' || phase === 'lost') && (
            <section className="panel center">
              <h2 className={phase === 'won' ? 'win' : 'lose'}>
                {phase === 'won' ? 'CORE STABILIZED' : 'CORE BREACHED'}
              </h2>
              <p className="sub">
                {loseReason} · {cfg.label} · {score} pts · {timeLeft.toFixed(2)}s left · Shield{' '}
                {shieldHp}%
              </p>
              <div className="center action-row">
                <button className="btn-primary" onClick={startGame}>
                  PLAY AGAIN
                </button>
                <button className="btn-ghost" onClick={goHome}>
                  NEW PLAYER / HOME
                </button>
              </div>
            </section>
        )}

        {leaderboard.length > 0 && (
            <section className="panel leaderboard">
              <h3>TOP BOOTH RUNS</h3>
              <ul>
                {leaderboard.map((e, i) => (
                    <li key={e.id}>
                <span>
                  #{i + 1} {e.name} <small>({e.mode})</small>
                </span>
                      <span>
                  {e.score} pts · {e.timeLeft}s
                </span>
                    </li>
                ))}
              </ul>
            </section>
        )}
      </div>
  );
}
