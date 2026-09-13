import { useEffect, useRef } from "react";
import type { Doc } from "../../convex/_generated/dataModel";

const MAX_SAMPLES = 2500;

interface EcgWaveformProps {
  batches: Doc<"ecgData">[] | undefined;
}

/** Scrolling ECG trace built from raw chunks stored in `ecgData`. */
export function EcgWaveform({ batches }: EcgWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bufferRef = useRef<number[]>([]);
  const sizeRef = useRef({ w: 0, h: 0 });

  useEffect(() => {
    if (!batches) return;
    const merged: number[] = [];
    for (const batch of batches) {
      for (const sample of batch.samples) merged.push(sample);
    }
    bufferRef.current =
      merged.length > MAX_SAMPLES ? merged.slice(merged.length - MAX_SAMPLES) : merged;
  }, [batches]);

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
      sizeRef.current = { w, h };
    };

    resize();
    const observer = new ResizeObserver(resize);
    const parent = canvas.parentElement;
    if (parent) observer.observe(parent);

    let raf = 0;
    const draw = (time: number) => {
      raf = window.requestAnimationFrame(draw);
      const { w, h } = sizeRef.current;
      if (w === 0 || h === 0) return;
      ctx.clearRect(0, 0, w, h);

      ctx.strokeStyle = "rgba(120, 220, 205, 0.10)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 10; i++) {
        const x = (i / 10) * w;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let i = 1; i < 6; i++) {
        const y = (i / 6) * h;
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      const data = bufferRef.current;
      if (data.length < 2) {
        ctx.fillStyle = "rgba(127,151,163,0.9)";
        ctx.font = "13px Segoe UI, sans-serif";
        ctx.fillText("Waiting for ECG chunks…", 16, h / 2);
        return;
      }

      let min = Infinity;
      let max = -Infinity;
      for (const v of data) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const centre = (min + max) / 2;
      const span = Math.max(max - min, 1) * 1.25;
      const toY = (v: number) => h / 2 - ((v - centre) / span) * h;

      ctx.beginPath();
      for (let i = 0; i < data.length; i++) {
        const x = (i / (data.length - 1)) * w;
        const y = toY(data[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = "#3bf0c4";
      ctx.lineWidth = 1.5;
      ctx.lineJoin = "round";
      ctx.shadowColor = "rgba(59, 240, 196, 0.75)";
      ctx.shadowBlur = 10;
      ctx.stroke();
      ctx.shadowBlur = 0;

      const lastY = toY(data[data.length - 1]);
      ctx.beginPath();
      ctx.arc(w, lastY, 2.6 + Math.sin(time / 140) * 1.1, 0, Math.PI * 2);
      ctx.fillStyle = "#e2fff8";
      ctx.shadowColor = "rgba(59, 240, 196, 0.9)";
      ctx.shadowBlur = 14;
      ctx.fill();
      ctx.shadowBlur = 0;
    };
    raf = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  return (
    <div className="graph">
      <canvas ref={canvasRef} className="graph-canvas" />
    </div>
  );
}
