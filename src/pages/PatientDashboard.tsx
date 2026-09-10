import { useParams } from 'react-router-dom';
import './PatientDashboard.css';

export function PatientDashboard() {
  const { patientId } = useParams<{ patientId: string }>();
  return (
    <main id="main-content" className="page-container dashboard-page" tabIndex={-1}>
      <div className="dashboard-heading">
        <div>
          <p className="eyebrow">Monitoring workspace</p>
          <h1>{patientId ? 'Patient monitoring' : 'Patient overview'}</h1>
          {patientId && <p className="patient-reference">Requested patient ID: <span>{patientId}</span></p>}
        </div>
        <span className="connection-state"><span aria-hidden="true" />Not connected</span>
      </div>
      <section className="empty-panel" aria-labelledby="monitoring-state-title">
        <p className="eyebrow">No data</p>
        <h2 id="monitoring-state-title">
          {patientId ? 'Patient data is not available.' : 'No patient records are available.'}
        </h2>
        <p>Live monitoring is not connected yet. No physiological measurements, patient state, or risk assessment are available.</p>
      </section>
      <p className="prototype-note">Research and educational prototype. Not for diagnosis or a replacement for clinical assessment.</p>
    </main>
  );
}
