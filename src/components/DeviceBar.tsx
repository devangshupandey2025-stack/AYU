import type { Doc } from "../../convex/_generated/dataModel";
import { formatAgo, isStale } from "../lib/format";

interface DeviceBarProps {
  devices: Doc<"liveDeviceState">[] | undefined;
  selectedId: string | null;
  onSelect: (deviceId: string) => void;
}

export function DeviceBar({ devices, selectedId, onSelect }: DeviceBarProps) {
  if (!devices) {
    return <div className="device-bar"><span className="muted">Loading devices…</span></div>;
  }

  if (devices.length === 0) {
    return (
      <div className="device-bar">
        <span className="muted">
          No devices reporting yet — power the ESP32 and make sure the MQTT bridge is running.
        </span>
      </div>
    );
  }

  return (
    <div className="device-bar">
      {devices.map((device) => {
        const online = device.online && !isStale(device.lastSeenMs);
        const active = device.deviceId === selectedId;
        return (
          <button
            key={device.deviceId}
            type="button"
            className={`device-chip ${active ? "active" : ""}`}
            onClick={() => onSelect(device.deviceId)}
          >
            <span className={`device-dot ${online ? "online" : "offline"}`} />
            <span className="device-name">{device.patientId}</span>
            <span className="device-id">{device.deviceId}</span>
            <span className="device-seen">{formatAgo(device.lastSeenMs)}</span>
          </button>
        );
      })}
    </div>
  );
}
