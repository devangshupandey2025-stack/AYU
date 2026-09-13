import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { MAX_WINDOW_SAMPLES } from "../lib/ecg";

const Y_MIN = -0.45;
const Y_MAX = 1.35;

interface EcgGraphProps {
  sessionId: string | null;
  recording: boolean;
}

export function EcgGraph({ sessionId, recording }: EcgGraphProps) {
  const args = useMemo(
    () => (sessionId ? { sessionId, limit: 10 } : ("skip" as const)),
    [sessionId],
  );
  const batches = useQuery(api.ecg.getRecentEcg, args);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bufferRef = useRef<number[]>([]);
  const sizeRef = useRef({ w: 0, h: 0 });

  // Reactive results land here; the canvas reads the buffer imperatively so
  // incoming data never triggers a full React re-render of the graph.
  useEffect(() => {
    if (!batches) return;
    const merged: number[] = [];
    for (const batch of batches) {
      for (const sample of batch.samples) merged.push(sample);
    }
    bufferRef.current =
      merged.length > MAX_WINDOW_SAMPLES
        ? merged.slice(merged.length - MAX_WINDOW_SAMPLES)
        : merged;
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

    const toY = (value: number, h: number) =>
      h - ((value - Y_MIN) / (Y_MAX - Y_MIN)) * h;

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
      for (let i = 1; i < 8; i++) {
        const y = (i / 8) * h;
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      ctx.strokeStyle = "rgba(120, 220, 205, 0.20)";
      ctx.beginPath();
      ctx.moveTo(0, toY(0, h));
      ctx.lineTo(w, toY(0, h));
      ctx.stroke();

      const data = bufferRef.current;
      if (data.length > 1) {
        ctx.beginPath();
        for (let i = 0; i < data.length; i++) {
          const x = (i / (data.length - 1)) * w;
          const y = toY(data[i], h);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = "#3bf0c4";
        ctx.lineWidth = 1.6;
        ctx.lineJoin = "round";
        ctx.shadowColor = "rgba(59, 240, 196, 0.8)";
        ctx.shadowBlur = 12;
        ctx.stroke();
        ctx.shadowBlur = 0;

        const lastY = toY(data[data.length - 1], h);
        const radius = recording ? 2.6 + Math.sin(time / 120) * 1.1 : 2.2;
        ctx.beginPath();
        ctx.arc(w, lastY, radius, 0, Math.PI * 2);
        ctx.fillStyle = "#e2fff8";
        ctx.shadowColor = "rgba(59, 240, 196, 0.9)";
        ctx.shadowBlur = 16;
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    };
    raf = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [recording]);

  return (
    <div className="graph">
      <canvas ref={canvasRef} className="graph-canvas" />
      {!sessionId && (
        <div className="graph-empty">Press “Start ECG Simulation” to stream live data</div>
      )}
    </div>
  );
}
