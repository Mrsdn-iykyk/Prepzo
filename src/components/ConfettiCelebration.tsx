import { useEffect, useRef } from 'react';
import { Award, Sparkles, X } from 'lucide-react';

export interface CelebrationEvent {
  id: string;
  title: string;
  subtitle?: string;
}

interface ConfettiCelebrationProps {
  celebration: CelebrationEvent | null;
  onDismiss: () => void;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  rotation: number;
  vr: number;
  shape: 'rect' | 'circle';
  alpha: number;
}

const CONFETTI_COLORS = [
  '#4F46E5', // indigo
  '#10B981', // emerald
  '#F59E0B', // amber
  '#EC4899', // pink
  '#06B6D4', // cyan
  '#8B5CF6', // violet
];

function playCelebrationChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const now = ctx.currentTime;
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.075);
      gain.gain.setValueAtTime(0.001, now + idx * 0.075);
      gain.gain.exponentialRampToValueAtTime(0.07, now + idx * 0.075 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.075 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.075);
      osc.stop(now + idx * 0.075 + 0.36);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 900);
  } catch {
    // Ignore audio context blocks in restricted environments
  }
}

export function ConfettiCelebration({ celebration, onDismiss }: ConfettiCelebrationProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!celebration) return;

    playCelebrationChime();

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const autoCloseTimer = window.setTimeout(() => {
      onDismiss();
    }, 4600);

    const canvas = canvasRef.current;
    if (!canvas || reducedMotion) {
      return () => window.clearTimeout(autoCloseTimer);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return () => window.clearTimeout(autoCloseTimer);
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const w = window.innerWidth;
    const h = window.innerHeight;
    const particles: Particle[] = [];

    // Left, center-top, and right celebratory bursts
    const origins = [
      { ox: w * 0.2, oy: h * 0.35, baseVx: 3.5, baseVy: -10 },
      { ox: w * 0.5, oy: h * 0.22, baseVx: 0, baseVy: -9.5 },
      { ox: w * 0.8, oy: h * 0.35, baseVx: -3.5, baseVy: -10 },
    ];

    for (let i = 0; i < 135; i++) {
      const origin = origins[i % origins.length];
      particles.push({
        x: origin.ox + (Math.random() - 0.5) * 40,
        y: origin.oy + (Math.random() - 0.5) * 24,
        vx: origin.baseVx + (Math.random() - 0.5) * 11,
        vy: origin.baseVy + (Math.random() - 0.5) * 7,
        size: 6 + Math.random() * 6,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        rotation: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.28,
        shape: i % 4 === 0 ? 'circle' : 'rect',
        alpha: 1,
      });
    }

    let rafId = 0;
    const startedAt = performance.now();
    const durationMs = 3600;

    const tick = (now: number) => {
      const elapsed = now - startedAt;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      let alive = 0;
      for (const p of particles) {
        p.vy += 0.27; // gravity
        p.vx *= 0.99; // air drag
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.vr;
        if (elapsed > durationMs * 0.6) {
          p.alpha = Math.max(0, 1 - (elapsed - durationMs * 0.6) / (durationMs * 0.4));
        }

        if (p.alpha > 0.02 && p.y < window.innerHeight + 40) {
          alive++;
          ctx.save();
          ctx.globalAlpha = p.alpha;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.fillStyle = p.color;
          if (p.shape === 'circle') {
            ctx.beginPath();
            ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillRect(-p.size * 0.55, -p.size * 0.3, p.size * 1.1, p.size * 0.6);
          }
          ctx.restore();
        }
      }

      if (alive > 0 && elapsed < durationMs) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.clearTimeout(autoCloseTimer);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [celebration, onDismiss]);

  if (!celebration) return null;

  return (
    <>
      <canvas
        ref={canvasRef}
        data-testid="confetti-canvas"
        aria-hidden="true"
        className="fixed inset-0 z-50 pointer-events-none"
      />
      <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md pointer-events-auto">
        <div
          role="status"
          data-testid="celebration-banner"
          className="bg-slate-900 dark:bg-white text-white dark:text-slate-900 border border-indigo-400/50 rounded-2xl px-4 py-3 shadow-2xl flex items-start gap-3 animate-in fade-in slide-in-from-top-3 duration-200"
        >
          <span className="w-9 h-9 rounded-xl bg-emerald-500 text-white flex items-center justify-center shrink-0 mt-0.5">
            <Award className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-400 dark:text-emerald-600">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Milestone unlocked</span>
            </div>
            <p className="text-sm font-bold leading-snug mt-0.5">{celebration.title}</p>
            {celebration.subtitle && (
              <p className="text-xs text-slate-300 dark:text-slate-600 mt-0.5">
                {celebration.subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss celebration"
            className="min-h-[32px] min-w-[32px] rounded-lg flex items-center justify-center text-slate-400 hover:text-white dark:hover:text-slate-900"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </>
  );
}
