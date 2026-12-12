// Adapted from Bencho's Slide Confirm by Lorenzo Cabra (MIT).
// https://bencho.dev/blocks/slide-confirm — see BENCHO-LICENSE.txt.
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion, useTransform } from "framer-motion";
import { ArrowRight, Check, Loader2 } from "lucide-react";

const GRIP = 40;
const PAD = 5;
const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));

export function SlideConfirm({ disabled, busy, label, onConfirm, tone = "green" }: {
  disabled?: boolean;
  busy?: boolean;
  label: string;
  onConfirm: () => Promise<boolean>;
  tone?: "green" | "red";
}) {
  const track = useRef<HTMLDivElement>(null);
  const grip = useRef<{ id: number; start: number; offset: number } | null>(null);
  const locked = useRef(false);
  const mounted = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const x = useMotionValue(0);
  const reduced = useReducedMotion();
  const [distance, setDistance] = useState(1);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<"idle" | "submitting" | "success">("idle");
  const [held, setHeld] = useState(false);
  // Bencho's wash and grip read the same position, forming one capsule.
  const seen = useTransform(() => clamp(x.get(), distance));
  const fillWidth = useTransform(() => seen.get() + GRIP);
  const labelOpacity = useTransform(() => Math.max(0, 1 - seen.get() / (distance * 0.55)));
  const arrowOpacity = useTransform(() => Math.max(0, 1 - (seen.get() / distance - 0.55) / 0.4));
  const unavailable = disabled || busy || phase !== "idle";

  useMotionValueEvent(x, "change", (value) => setProgress(clamp(value / distance, 1) * 100));

  useEffect(() => {
    mounted.current = true;
    const el = track.current!;
    const resize = new ResizeObserver(() => setDistance(Math.max(1, el.clientWidth - PAD * 2 - GRIP)));
    resize.observe(el);
    return () => {
      mounted.current = false;
      resize.disconnect();
      clearTimeout(timer.current);
      x.stop();
    };
  }, [x]);

  const settle = (target: number) => animate(x, target, reduced
    ? { duration: 0 }
    : { type: "spring", stiffness: 580, damping: 46, mass: 0.9 });

  useEffect(() => {
    if (phase !== "idle") animate(x, distance, reduced
      ? { duration: 0 }
      : { type: "spring", stiffness: 580, damping: 46, mass: 0.9 });
    else if (disabled) {
      grip.current = null;
      setHeld(false);
      x.set(0);
    }
  }, [distance, disabled, phase, reduced, x]);

  const reset = () => {
    grip.current = null;
    setHeld(false);
    settle(0);
  };

  const confirm = async () => {
    if (unavailable || locked.current) return;
    locked.current = true;
    grip.current = null;
    setHeld(false);
    setPhase("submitting");
    settle(distance);
    try {
      const placed = await onConfirm();
      if (!mounted.current) return;
      if (placed) {
        setPhase("success");
        timer.current = setTimeout(() => {
          setPhase("idle");
          locked.current = false;
          settle(0);
        }, 1800);
      } else {
        setPhase("idle");
        locked.current = false;
        reset();
      }
    } catch {
      if (!mounted.current) return;
      setPhase("idle");
      locked.current = false;
      reset();
    }
  };

  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const grab = grip.current;
    if (!grab || grab.id !== e.pointerId || unavailable) return;
    const el = track.current!;
    const scale = el.getBoundingClientRect().width / el.offsetWidth || 1;
    x.set(clamp(grab.offset + (e.clientX - grab.start) / scale, distance));
  };

  return (
    <div ref={track} className={`slide-confirm ${tone} ${disabled && phase === "idle" ? "disabled" : ""}`}
      data-phase={phase} data-held={held || undefined} aria-busy={phase === "submitting"}>
      <motion.span className="slide-label" style={{ opacity: phase === "idle" ? labelOpacity : 0 }}>{label}</motion.span>
      <motion.div aria-hidden="true" className="slide-fill" style={{ width: fillWidth }} />
      <motion.button type="button" className="slide-handle" role="slider"
        aria-label={phase === "success" ? "Order placed" : label}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}
        aria-valuetext={phase === "success" ? "Order placed" : "Drag right to confirm, or press End"}
        aria-disabled={unavailable}
        style={{ left: PAD, x: seen }}
        onPointerDown={(e) => {
          if (unavailable || locked.current || !e.isPrimary || e.button !== 0) return;
          x.stop();
          grip.current = { id: e.pointerId, start: e.clientX, offset: x.get() };
          e.currentTarget.setPointerCapture(e.pointerId);
          setHeld(true);
        }}
        onPointerMove={move}
        onPointerUp={(e) => {
          if (grip.current?.id !== e.pointerId) return;
          move(e);
          grip.current = null;
          setHeld(false);
          e.currentTarget.releasePointerCapture(e.pointerId);
          if (x.get() >= distance - 1) void confirm();
          else reset();
        }}
        onPointerCancel={reset}
        onLostPointerCapture={() => { if (grip.current) reset(); }}
        onKeyDown={(e) => {
          if (unavailable || locked.current) return;
          if (["End", "ArrowRight", "ArrowLeft", "Enter", " ", "Escape", "Home"].includes(e.key)) e.preventDefault();
          if (e.key === "End") void confirm();
          else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            x.stop();
            x.set(clamp(x.get() + (e.key === "ArrowRight" ? 1 : -1) * distance / 10, distance));
          } else if ((e.key === "Enter" || e.key === " ") && x.get() >= distance - 1) void confirm();
          else if (e.key === "Escape" || e.key === "Home") reset();
        }}>
        <motion.span aria-hidden="true" style={{ opacity: phase === "idle" ? arrowOpacity : 0 }}><ArrowRight size={19} /></motion.span>
      </motion.button>
      <div className="slide-result" role="status" aria-live="polite">
        {phase === "submitting" ? <><Loader2 size={18} className="spin" /> Submitting order</>
          : phase === "success" ? <><Check size={19} /> Order placed</> : null}
      </div>
    </div>
  );
}
