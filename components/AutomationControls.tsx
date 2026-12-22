import React, { useState } from 'react';
import FraudDashboard from './FraudDashboard';
import AnalyticsCharts from './AnalyticsCharts';
import AutoNegotiationSettings from './AutoNegotiationSettings';
import NegotiationHistory from './NegotiationHistory';
import PriorityDashboard from './PriorityDashboard';
import MeetingReminders from './MeetingReminders';
import DealPipelineBoard from './DealPipelineBoard';
import EmailSettingsPanel from './EmailSettingsPanel';
import FraudThresholdsPanel from './FraudThresholdsPanel';
import SellerReputationPanel from './SellerReputationPanel';
import PriorityWeightsPanel from './PriorityWeightsPanel';

interface AutomationControlsProps {
  onNavigate?: (view: string) => void;
}

const AutomationControls: React.FC<AutomationControlsProps> = ({ onNavigate }) => {
  const [activeTab, setActiveTab] = useState<'fraud' | 'analytics' | 'priority' | 'pipeline' | 'meetings' | 'negotiation' | 'history' | 'email' | 'settings'>('fraud');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold text-sky-400">🤖 Automation Controls</h2>
        <div className="flex gap-2 flex-wrap">
          <button
            onClick={() => setActiveTab('fraud')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              activeTab === 'fraud' ? 'bg-red-600 text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            🚨 Fraud Detection
          </button>
          <button
            onClick={() => setActiveTab('analytics')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              activeTab === 'analytics' ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            📊 Analytics
          </button>
          <button
            onClick={() => setActiveTab('priority')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              activeTab === 'priority' ? 'bg-amber-600 text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            🎯 Priority
          </button>
          <button
            onClick={() => setActiveTab('pipeline')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              activeTab === 'pipeline' ? 'bg-violet-600 text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            📋 Pipeline
          </button>
          <button
            onClick={() => setActiveTab('meetings')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              activeTab === 'meetings' ? 'bg-pink-600 text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            📅 Předání
          </button>
          <button
            onClick={() => setActiveTab('email')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              activeTab === 'email' ? 'bg-cyan-600 text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            📧 Email
          </button>
          <button
            onClick={() => setActiveTab('negotiation')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              activeTab === 'negotiation' ? 'bg-purple-600 text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            💰 Vyjednávání
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              activeTab === 'history' ? 'bg-indigo-600 text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            💬 Historie
          </button>
          <button
            onClick={() => setActiveTab('settings')}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              activeTab === 'settings' ? 'bg-sky-600 text-white' : 'bg-slate-700 text-slate-300'
            }`}
          >
            ⚙️ Nastavení
          </button>
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'fraud' && (
        <div className="space-y-6">
          <FraudDashboard />
          <FraudThresholdsPanel />
          <SellerReputationPanel />
        </div>
      )}

      {activeTab === 'analytics' && (
        <AnalyticsCharts period={30} />
      )}

      {activeTab === 'priority' && (
        <div className="space-y-6">
          <PriorityDashboard />
          <PriorityWeightsPanel />
        </div>
      )}

      {activeTab === 'pipeline' && (
        <DealPipelineBoard />
      )}

      {activeTab === 'meetings' && (
        <MeetingReminders />
      )}

      {activeTab === 'email' && (
        <EmailSettingsPanel />
      )}

      {activeTab === 'negotiation' && (
        <AutoNegotiationSettings />
      )}

      {activeTab === 'history' && (
        <NegotiationHistory />
      )}

      {activeTab === 'settings' && (
        <div className="bg-slate-800 rounded-xl p-6 border border-slate-700 space-y-4">
          <h3 className="text-lg font-semibold text-slate-200">Automatizace</h3>
          <p className="text-sm text-slate-300">
            Automatické přepínače (auto follow-up, auto fraud detection, auto
            negotiation) zatím <strong>nejsou implementované</strong> — backend
            pro ně nemá žádné nastavení ani scheduler, takže tu nejsou žádné
            přepínače, které by předstíraly uložení. Automatizace se zapne až
            po schválení limitů (návrh je v <code>docs/manualni-kroky.md</code>).
          </p>
          <div className="text-sm text-slate-400 space-y-2">
            <p>Skutečná nastavení, která se ukládají na backend, jsou v záložkách:</p>
            <ul className="list-disc list-inside space-y-1">
              <li>
                <button onClick={() => setActiveTab('fraud')} className="text-sky-400 hover:underline">
                  Fraud Detection
                </button>{' '}
                — prahové hodnoty rizika a reputace prodejců
              </li>
              <li>
                <button onClick={() => setActiveTab('negotiation')} className="text-sky-400 hover:underline">
                  Vyjednávání
                </button>{' '}
                — automatické vyjednávání (zapnutí, minimální zisk, limity kol)
              </li>
              <li>
                <button onClick={() => setActiveTab('priority')} className="text-sky-400 hover:underline">
                  Priority
                </button>{' '}
                — váhy prioritního skóre
              </li>
              <li>
                <button onClick={() => setActiveTab('email')} className="text-sky-400 hover:underline">
                  Email
                </button>{' '}
                — nastavení e-mailových alertů
              </li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
};

export default AutomationControls;
