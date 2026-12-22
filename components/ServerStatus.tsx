import React, { useState, useEffect } from 'react';
import { apiFetch } from '../services/apiClient';

interface ServerStatus {
  frontend: boolean;
  backend: boolean;
  db: boolean;
  ollama: boolean;
  ts?: string;
}

const ServerStatus: React.FC = () => {
  const [status, setStatus] = useState<ServerStatus>({ frontend: true, backend: false, db: false, ollama: false });

  useEffect(() => {
    const checkServerStatus = async () => {
      try {
        const response = await apiFetch('/health');
        const payload = await response.json().catch(() => null);
        if (response.ok && payload) {
          setStatus({
            frontend: true,
            backend: !!payload.backend,
            db: !!payload.db,
            ollama: !!payload.ollama,
            ts: payload.ts,
          });
          return;
        }
        setStatus({ frontend: true, backend: false, db: false, ollama: false });
      } catch {
        setStatus({ frontend: true, backend: false, db: false, ollama: false });
      }
    };

    checkServerStatus();
    const interval = setInterval(checkServerStatus, 5000);
    return () => clearInterval(interval);
  }, []);

  const StatusIndicator = ({ name, isOnline }: { name: string; isOnline: boolean }) => (
    <div className="status-indicator" style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '4px 0' }}>
      <span>{name}:</span>
      <div 
        style={{
          width: '10px',
          height: '10px',
          borderRadius: '50%',
          backgroundColor: isOnline ? '#22c55e' : '#ef4444'
        }}
      />
      <span style={{ fontSize: '12px', color: isOnline ? '#22c55e' : '#ef4444' }}>
        {isOnline ? 'Online' : 'Offline'}
      </span>
    </div>
  );

  return (
    <div className="bg-slate-800 border border-slate-700 rounded-xl" style={{ padding: '12px 16px' }}>
      <h4 className="text-slate-200" style={{ margin: '0 0 8px 0', fontSize: '14px', fontWeight: '600' }}>Stav serveru</h4>
      <StatusIndicator name="Frontend" isOnline={status.frontend} />
      <StatusIndicator name="Backend" isOnline={status.backend} />
      <StatusIndicator name="DB" isOnline={status.db} />
      <StatusIndicator name="Ollama" isOnline={status.ollama} />
      {status.ts && (
        <div style={{ marginTop: '6px', fontSize: '11px', color: '#94a3b8' }}>
          Last check: {new Date(status.ts).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })}
        </div>
      )}
    </div>
  );
};

export default ServerStatus;
