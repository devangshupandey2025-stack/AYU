import type { ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useQuery } from 'convex/react';
import {
  Activity,
  Bell,
  Boxes,
  FileText,
  HeartPulse,
  ScanHeart,
  Watch,
} from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import '../../styles/dashboard.css';

/**
 * The console frame every authenticated page lives inside.
 *
 * The navigation is deliberately ordered by what an operator does, not
 * alphabetically: what is happening now (monitoring), what the models found
 * (detections, alerts), then the record and the adjuncts (reports, wearable),
 * then the exploratory views. The footer states the product's standing once,
 * here, rather than repeated on each page.
 */
const NAV = [
  { to: '/dashboard', label: 'Monitoring', icon: Activity },
  { to: '/detections', label: 'Detections', icon: ScanHeart },
  { to: '/alerts', label: 'Alerts', icon: Bell },
  { to: '/reports', label: 'Reports', icon: FileText },
  { to: '/integrations', label: 'Wearable', icon: Watch },
  { to: '/simulation', label: 'Simulation', icon: Boxes },
  { to: '/twin', label: 'Digital twin', icon: HeartPulse },
];

export function ConsoleShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const devices = useQuery(api.monitor.listDevices);

  const online = (devices ?? []).filter((device) => device.online).length;
  const total = devices?.length ?? 0;
  const current = NAV.find((item) => pathname.startsWith(item.to));

  return (
    <div className="console">
      <aside className="console-nav">
        <Link className="console-brand" to="/" aria-label="OccluSense home">
          <span className="console-mark" aria-hidden="true">
            OS
          </span>
          OccluSense
        </Link>

        <nav aria-label="Console navigation">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  isActive ? 'console-link console-link--active' : 'console-link'
                }
              >
                <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <p className="console-foot">
          Decision support. Simulation and monitoring only, not a diagnostic device.
        </p>
      </aside>

      <div className="console-main">
        <header className="console-top">
          <h1>{current?.label ?? 'Console'}</h1>
          <p className="console-status">
            <span className={online > 0 ? 'dot dot--live' : 'dot dot--idle'} aria-hidden="true" />
            {online} of {total} device{total === 1 ? '' : 's'} online
          </p>
        </header>
        <div className="console-body">{children}</div>
      </div>
    </div>
  );
}
