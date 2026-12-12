import { type MarketInfo } from "../../types/exchange";
import { motion, useReducedMotion } from "framer-motion";
import { createPortal } from "react-dom";
import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Loader2,
  Search,
  X,
  ArrowDownUp,
} from "lucide-react";

export function SegmentedControl<T extends string>({
  values,
  value,
  onChange,
}: {
  values: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="segments" role="group">
      {values.map((item) => (
        <button
          type="button"
          key={item}
          aria-pressed={item === value}
          className={item === value ? "selected" : ""}
          onClick={() => onChange(item)}
        >
          {item}
        </button>
      ))}
    </div>
  );
}

export function Seek({
  query,
  onChange,
  placeholder = "Search markets",
  children,
}: {
  query: string;
  onChange: (s: string) => void;
  placeholder?: string;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      className={`seek ${open ? "expanded" : ""}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setOpen(false);
          onChange("");
        }
      }}
    >
      <button
        type="button"
        aria-label="Search markets"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
          input.current?.focus();
        }}
      >
        <Search size={18} />
      </button>
      <input
        ref={input}
        aria-label={placeholder}
        tabIndex={open ? 0 : -1}
        placeholder={placeholder}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => onChange(e.target.value)}
      />
      {open && (
        <button
          type="button"
          aria-label="Close search"
          onClick={() => {
            setOpen(false);
            onChange("");
          }}
        >
          <X size={15} />
        </button>
      )}
      {open && query && <div className="seek-results">{children}</div>}
    </div>
  );
}

export function LiquidToggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      className="toggle-label"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
    >
      <span className={`liquid-toggle ${checked ? "on" : ""}`}>
        <i />
      </span>
      {label}
    </button>
  );
}

export function WakeSlider({
  value,
  max,
  onChange,
  min = 1,
  step = 1,
  label = "Leverage",
}: {
  value: number;
  max: number;
  onChange: (v: number) => void;
  min?: number;
  step?: number;
  label?: string;
}) {
  const [hover, setHover] = useState(-10);
  return (
    <div className="wake-slider" onPointerLeave={() => setHover(-10)}>
      <div aria-hidden="true" className="wake-bars">
        {Array.from({ length: forty }, (_, i) => (
          <i
            key={i}
            className={
              i / 39 <= (value - min) / Math.max(1, max - min) ? "lit" : ""
            }
            style={{ height: 12 + Math.max(0, 4 - Math.abs(i - hover)) * 5 }}
          />
        ))}
      </div>
      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(Math.round(((e.clientX - r.left) / r.width) * 39));
        }}
      />
    </div>
  );
}
const forty = 40;

export { SlideConfirm } from "./SlideConfirm";

export function SelectMenu({
  children,
  value,
  onChange,
  className = "",
  disabled,
  id,
  "aria-label": label,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 180 });
  const options = React.Children.toArray(children)
    .filter(React.isValidElement)
    .map((child) => {
      const p = (
        child as React.ReactElement<
          React.OptionHTMLAttributes<HTMLOptionElement>
        >
      ).props;
      return {
        value: String(p.value ?? p.children ?? ""),
        label: p.children,
        disabled: p.disabled,
      };
    });
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === String(value)),
  );
  const choose = (i: number) => {
    const item = options[i];
    if (!item || item.disabled) return;
    onChange?.({
      target: { value: item.value },
      currentTarget: { value: item.value },
    } as React.ChangeEvent<HTMLSelectElement>);
    setOpen(false);
    trigger.current?.focus();
  };
  const show = () => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    setActive(index);
    setPosition({
      left: Math.max(
        8,
        Math.min(r.left, window.innerWidth - Math.max(180, r.width) - 8),
      ),
      top: Math.max(
        8,
        Math.min(
          r.top - index * 36,
          window.innerHeight - Math.min(options.length * 36 + 12, 300) - 8,
        ),
      ),
      width: Math.max(180, r.width),
    });
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    menu.current?.focus();
    const close = (e: PointerEvent) => {
      if (
        !menu.current?.contains(e.target as Node) &&
        !trigger.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    const dismiss = () => setOpen(false);
    document.addEventListener("pointerdown", close);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", close);
      window.removeEventListener("resize", dismiss);
    };
  }, [open]);
  return (
    <>
      <button
        id={id}
        ref={trigger}
        type="button"
        disabled={disabled}
        className={`select-trigger ${className}`}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show();
          }
        }}
      >
        {options[index]?.label || "Select"}
        <span aria-hidden="true">{"\u2304"}</span>
      </button>
      {props.name && (
        <input type="hidden" name={props.name} value={String(value ?? "")} />
      )}
      {open &&
        createPortal(
          <motion.div
            ref={menu}
            tabIndex={-1}
            className="select-popup"
            role="listbox"
            aria-label={label}
            aria-activedescendant={`option-${id || "menu"}-${active}`}
            style={position}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            onKeyDown={(e) => {
              if (e.key === "Escape" || e.key === "Tab") {
                setOpen(false);
                trigger.current?.focus();
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActive(
                  (i) =>
                    (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) %
                    options.length,
                );
              }
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                choose(active);
              }
              if (e.key === "Home") setActive(0);
              if (e.key === "End") setActive(options.length - 1);
            }}
          >
            {options.map((o, i) => (
              <button
                id={`option-${id || "menu"}-${i}`}
                key={o.value}
                type="button"
                role="option"
                aria-selected={i === index}
                disabled={o.disabled}
                className={i === active ? "highlighted" : ""}
                onPointerMove={() => setActive(i)}
                onClick={() => choose(i)}
              >
                <span>{i === index ? "\u2713" : ""}</span>
                {o.label}
              </button>
            ))}
          </motion.div>,
          document.body,
        )}
    </>
  );
}

export function PendingLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="pending-label">
      <Loader2 size={16} className="spin" />
      {children}
      <i />
    </span>
  );
}

export function AnimatedNumber({ value }: { value: number }) {
  const [display, setDisplay] = useState(value);
  const current = useRef(value);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setDisplay(value);
      current.current = value;
      return;
    }
    const from = current.current;
    const start = performance.now();
    let frame: number;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 450);
      current.current = from + (value - from) * (1 - Math.pow(1 - t, 3));
      setDisplay(current.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return (
    <span className="animated-number" aria-label={value.toFixed(2)}>
      {display.toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}
    </span>
  );
}

export function AnimatedInput({
  autoScale = false,
  className = "",
  style,
  onChange,
  onSelect,
  onFocus,
  onBlur,
  type = "text",
  value,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { autoScale?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState({ x: 0, height: 20, visible: true });
  const [size, setSize] = useState(28);
  const reduced = useReducedMotion();
  const measure = () => {
    const el = ref.current;
    if (!el) return;
    const css = getComputedStyle(el);
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return;
    ctx.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    const text =
      type === "password" ? "\u2022".repeat(el.value.length) : el.value;
    const left = parseFloat(css.paddingLeft) || 0;
    const right = parseFloat(css.paddingRight) || 0;
    if (autoScale) {
      const available = Math.max(20, el.clientWidth - left - right);
      const natural = Math.max(
        1,
        ctx.measureText(text || el.placeholder).width,
      );
      const currentSize = parseFloat(css.fontSize);
      const next = Math.min(
        28,
        Math.max(16, (currentSize * available) / natural),
      );
      if (Math.abs(next - size) > 0.5) setSize(next);
    }
    const position = el.selectionStart ?? el.value.length;
    setCaret({
      x: Math.max(
        left,
        Math.min(
          el.clientWidth - right,
          left + ctx.measureText(text.slice(0, position)).width - el.scrollLeft,
        ),
      ),
      height: parseFloat(css.fontSize) * 1.15,
      visible: el.selectionStart === el.selectionEnd,
    });
  };
  useEffect(() => {
    measure();
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, size, autoScale]);
  return (
    <span className={`animated-field ${focused ? "focused" : ""}`}>
      <input
        {...props}
        ref={ref}
        type={type === "number" ? "text" : type}
        inputMode={type === "number" ? "decimal" : props.inputMode}
        value={value}
        className={className}
        style={{
          ...style,
          ...(autoScale ? { fontSize: size } : {}),
          caretColor: "transparent",
        }}
        onChange={(e) => {
          onChange?.(e);
          measure();
        }}
        onSelect={(e) => {
          measure();
          onSelect?.(e);
        }}
        onScroll={measure}
        onFocus={(e) => {
          setFocused(true);
          measure();
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
      />
      {focused && caret.visible && (
        <motion.i
          aria-hidden="true"
          className="animated-caret"
          style={{ marginTop: -caret.height / 2 }}
          animate={{ x: caret.x, height: caret.height }}
          initial={false}
          transition={
            reduced
              ? { duration: 0 }
              : { type: "spring", stiffness: 600, damping: 35, mass: 0.35 }
          }
        />
      )}
    </span>
  );
}
export function AmountInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <AnimatedInput
      autoScale
      aria-label="Swap amount"
      inputMode="decimal"
      placeholder="0.00"
      value={value}
      onChange={(e) => {
        if (/^\d*\.?\d*$/.test(e.target.value)) onChange(e.target.value);
      }}
    />
  );
}

export function CodeInput({
  value,
  onChange,
  length = 6,
}: {
  value: string;
  onChange: (v: string) => void;
  length?: number;
}) {
  return (
    <div className="code-input">
      <div aria-hidden="true">
        {Array.from({ length }, (_, i) => (
          <span key={i} className={i === value.length ? "active" : ""}>
            {value[i] || ""}
          </span>
        ))}
      </div>
      <input
        aria-label="One-time verification code"
        autoComplete="one-time-code"
        inputMode="numeric"
        pattern={`[0-9]{${length}}`}
        maxLength={length}
        value={value}
        onChange={(e) =>
          onChange(e.target.value.replace(/\D/g, "").slice(0, length))
        }
      />
    </div>
  );
}

type Toast = {
  id: number;
  message: string;
  tone: "success" | "error" | "pending";
};
export function notify(message: string, tone: Toast["tone"] = "success") {
  window.dispatchEvent(
    new CustomEvent("perps:toast", { detail: { message, tone } }),
  );
}
export function ToastStack() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const receive = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      const id = Date.now() + Math.random();
      setItems((prev) => [...prev.slice(-2), { ...detail, id }]);
      const timer = setTimeout(() => {
        setItems((prev) => prev.filter((t) => t.id !== id));
        timers.delete(timer);
      }, 7000);
      timers.add(timer);
    };
    window.addEventListener("perps:toast", receive);
    return () => {
      window.removeEventListener("perps:toast", receive);
      timers.forEach(clearTimeout);
    };
  }, []);
  return (
    <div className="toast-stack" aria-live="polite">
      {items.map((item, i) => (
        <div
          key={item.id}
          className={`toast ${item.tone}`}
          style={{ "--index": items.length - i - 1 } as React.CSSProperties}
        >
          {item.tone === "success" ? (
            <Check size={17} />
          ) : item.tone === "pending" ? (
            <Loader2 size={17} className="spin" />
          ) : (
            <X size={17} />
          )}
          <span>{item.message}</span>
          <button
            aria-label="Dismiss notification"
            onClick={() =>
              setItems((prev) => prev.filter((t) => t.id !== item.id))
            }
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function AssetSwap({
  markets = [],
  onTrade,
}: {
  markets?: MarketInfo[];
  onTrade?: (m: MarketInfo) => void;
}) {
  const assets = markets.filter((m) => m.markPrice > 0);
  const [from, setFrom] = useState("USD");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const target = to || assets[0]?.baseAsset || "USDC";
  const rate = (asset: string) =>
    asset === "USD" || asset === "USDC"
      ? 1
      : assets.find((m) => m.baseAsset === asset)?.markPrice;
  const fromRate = rate(from);
  const toRate = rate(target);
  const num = Number(amount);
  const output =
    fromRate && toRate && Number.isFinite(num) && num >= 0
      ? (num * fromRate) / toRate
      : null;
  const currencyOptions = [
    "USD",
    "USDC",
    ...new Set(assets.map((m) => m.baseAsset)),
  ];
  const market = assets.find(
    (m) => m.baseAsset === (from === "USD" || from === "USDC" ? target : from),
  );
  return (
    <div className="asset-swap">
      <div className="section-heading">
        <h2>Dollar converter</h2>
        <span className="tag">Market rate</span>
      </div>
      <label>
        From
        <div>
          <AmountInput value={amount} onChange={setAmount} />
          <SelectMenu
            aria-label="Convert from"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          >
            {currencyOptions.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </SelectMenu>
        </div>
      </label>
      <button
        type="button"
        className="swap-direction"
        aria-label="Reverse conversion"
        onClick={() => {
          setFrom(target);
          setTo(from);
          if (output !== null)
            setAmount(String(Number(output.toPrecision(10))));
        }}
      >
        <ArrowDownUp size={17} />
      </button>
      <label>
        To
        <div>
          <output className="swap-output" aria-live="polite">
            {output === null
              ? "\u2014"
              : output.toLocaleString(undefined, {
                  maximumFractionDigits:
                    target === "USD" || target === "USDC" ? 2 : 8,
                })}
          </output>
          <SelectMenu
            aria-label="Convert to"
            value={target}
            onChange={(e) => setTo(e.target.value)}
          >
            {currencyOptions.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </SelectMenu>
        </div>
      </label>
      <p>
        {fromRate && toRate
          ? `1 ${from} = ${(fromRate / toRate).toLocaleString(undefined, { maximumFractionDigits: 8 })} ${target}`
          : "Waiting for a market price"}
      </p>
      <p>USD value calculation. Trading uses USDC collateral.</p>
      {market && (
        <button
          className="primary-button conversion-action"
          disabled={!num || output === null}
          onClick={() => {
            const qty =
              from === market.baseAsset
                ? num
                : (num * (fromRate || 0)) / market.markPrice;
            sessionStorage.setItem(
              "perps:conversion",
              JSON.stringify({
                marketId: market.id,
                qty: Number(qty.toPrecision(10)),
              }),
            );
            onTrade?.(market);
          }}
        >
          Use amount to trade {market.baseAsset}
          <ArrowRight size={15} />
        </button>
      )}
    </div>
  );
}

export function MatrixFooter() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    let frame = 0;
    let trail: { x: number; y: number; at: number }[] = [];
    const draw = () => {
      trail = trail.filter((point) => performance.now() - point.at < 650);
      const { width, height } = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      el.width = width * dpr;
      el.height = height * dpr;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);
      ctx.font = "12px monospace";
      for (let x = 8; x < width; x += 23)
        for (let y = 15; y < height; y += 22) {
          const glow = trail.reduce(
            (best, point) =>
              Math.max(
                best,
                Math.max(0, 1 - Math.hypot(x - point.x, y - point.y) / 75) *
                  (1 - (performance.now() - point.at) / 650),
              ),
            0,
          );
          const seed =
            Math.abs(Math.sin(x * 127.1 + y * 311.7) * 43758.5453) % 1;
          const color = ["40,230,151", "255,205,65", "255,80,98"][
            Math.floor(seed * 3)
          ];
          const sparkle = seed > 0.88 ? 0.34 : 0.1;
          ctx.fillStyle = `rgba(${color},${sparkle + glow * 0.65})`;
          ctx.shadowColor = `rgb(${color})`;
          ctx.shadowBlur = glow > 0.1 ? 12 : seed > 0.96 ? 6 : 0;
          ctx.fillText(
            ["$", "₿", "SOL"][(Math.floor(x / 23) + Math.floor(y / 22)) % 3]!,
            x,
            y,
          );
        }
    };
    const animateTrail = () => {
      draw();
      if (trail.length) frame = requestAnimationFrame(animateTrail);
    };
    const move = (event: PointerEvent) => {
      const r = el.getBoundingClientRect();
      trail.push({
        x: event.clientX - r.left,
        y: event.clientY - r.top,
        at: performance.now(),
      });
      trail = trail.slice(-24);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(animateTrail);
    };
    const leave = () => {
      // Let the last marks fade after the pointer leaves.
    };
    draw();
    if (!reduced) el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    window.addEventListener("resize", draw);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      window.removeEventListener("resize", draw);
    };
  }, []);
  return (
    <footer className="matrix-footer">
      <canvas ref={canvas} aria-hidden="true" />
      <div>
        <span className="brand-word">
          intelligence<span className="brand-dot">.</span>
        </span>
        <span>Stay on the right side of the market.</span>
        <small>Perpetual futures carry risk. Trade within your limits.</small>
        <nav className="footer-links" aria-label="Footer">
          <a href="/dashboard">Overview</a>
          <a href="/markets">Markets</a>
          <a href="/trade">Trading terminal</a>
          <a href="/profile">Portfolio &amp; collateral</a>
          <a href="/">Home</a>
        </nav>
        <span className="footer-signature">Your next move starts here.</span>
      </div>
    </footer>
  );
}
