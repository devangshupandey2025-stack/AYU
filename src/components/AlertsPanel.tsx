import type { Doc } from "../../convex/_generated/dataModel";
import { formatClock } from "../lib/format";

interface AlertsPanelProps {
  alerts: Doc<"alerts">[] | undefined;
}

export function AlertsPanel({ alerts }: AlertsPanelProps) {
  return (
    <div className="panel">
      <div className="panel-head">
        <div className="panel-title">
          <h2>Active alerts</h2>
          <span className="panel-sub">{alerts?.length ?? 0}</span>
        </div>
      </div>

      {!alerts || alerts.length === 0 ? (
        <p className="muted">No active alerts.</p>
      ) : (
        <ul className="alert-list">
          {alerts.map((alert) => (
            <li key={alert._id} className={`alert-item ${alert.severity}`}>
              <span className="alert-dot" />
              <div className="alert-body">
                <span className="alert-message">{alert.message}</span>
                <span className="alert-meta">
                  {alert.kind.replace(/_/g, " ")} · {formatClock(alert.timestamp)}
                </span>
              </div>
              <span className="alert-severity">{alert.severity}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
