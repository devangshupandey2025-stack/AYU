import { useEffect, useRef } from "react";

interface LineChartProps {
  values: number[];
  color: string;
  baseline?: number;
  unit?: string;
  height?: number;
}

/** Small auto-scaling line chart used for HR / SpO2 / RR trends. */
export function LineChart({ values, color, baseline, unit, height = 120 }: LineChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dataRef = useRef<number[]>(values);

  useEffect(() => {
    dataRef.current = values;
  }, [values]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const observer = new ResizeObserver(resize);
    const parent = canvas.parentElement;
    if (parent) observer.observe(parent);

    let raf = 0;
    const draw = () => {
      if (document.hidden) return;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w === 0 || h === 0) return;

      ctx.clearRect(0, 0, w, h);
      const data = dataRef.current;

      if (data.length < 2) {
        ctx.fillStyle = "rgba(127,151,163,0.9)";
        ctx.font = "12px Segoe UI, sans-serif";
        ctx.fillText("no data yet", 10, h / 2);
        return;
      }

      let min = Infinity;
      let max = -Infinity;
      for (let i = 0; i < data.length; i++) {
        const val = data[i];
        if (val < min) min = val;
        if (val > max) max = val;
      }

      if (baseline !== undefined) {
        min = Math.min(min, baseline);
        max = Math.max(max, baseline);
      }
      const pad = Math.max((max - min) * 0.15, 1);
      min -= pad;
      max += pad;
      const toY = (v: number) => h - ((v - min) / (max - min)) * h;

      ctx.strokeStyle = "rgba(120, 220, 205, 0.10)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 4; i++) {
        const y = (i / 4) * h;
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      if (baseline !== undefined) {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = "rgba(255,255,255,0.28)";
        ctx.beginPath();
        ctx.moveTo(0, toY(baseline));
        ctx.lineTo(w, toY(baseline));
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const gradient = ctx.createLinearGradient(0, 0, 0, h);
      gradient.addColorStop(0, `${color}55`);
      gradient.addColorStop(1, `${color}00`);

      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < data.length; i++) {
        const x = (i / (data.length - 1)) * w;
        ctx.lineTo(x, toY(data[i]));
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = gradient;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < data.length; i++) {
        const x = (i / (data.length - 1)) * w;
        const y = toY(data[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.lineJoin = "round";
      ctx.stroke();

      const last = data[data.length - 1];
      ctx.beginPath();
      ctx.arc(w - 2, toY(last), 3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      ctx.fillStyle = "rgba(127,151,163,0.9)";
      ctx.font = "11px Consolas, monospace";
      ctx.fillText(`${max.toFixed(0)}${unit ?? ""}`, 6, 12);
      ctx.fillText(`${min.toFixed(0)}${unit ?? ""}`, 6, h - 4);
    };

    const loop = () => {
      draw();
      raf = window.requestAnimationFrame(loop);
    };
    raf = window.requestAnimationFrame(loop);

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (raf) window.cancelAnimationFrame(raf);
      } else {
        if (raf) window.cancelAnimationFrame(raf);
        raf = window.requestAnimationFrame(loop);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      observer.disconnect();
    };
  }, [baseline, color, unit]);

  return (
    <div className="line-chart" style={{ height }}>
      <canvas ref={canvasRef} />
    </div>
  );
}
