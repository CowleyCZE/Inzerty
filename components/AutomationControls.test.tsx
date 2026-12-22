import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AutomationControls from './AutomationControls';

// Dětské panely mají vlastní testy; tady jde jen o záložku Nastavení,
// která dřív měla falešné přepínače (jen lokální state, „Uložit“ = alert).
vi.mock('./FraudDashboard', () => ({ default: () => <div>FraudDashboard stub</div> }));
vi.mock('./AnalyticsCharts', () => ({ default: () => <div>AnalyticsCharts stub</div> }));
vi.mock('./AutoNegotiationSettings', () => ({ default: () => <div>AutoNegotiationSettings stub</div> }));
vi.mock('./NegotiationHistory', () => ({ default: () => <div>NegotiationHistory stub</div> }));
vi.mock('./PriorityDashboard', () => ({ default: () => <div>PriorityDashboard stub</div> }));
vi.mock('./MeetingReminders', () => ({ default: () => <div>MeetingReminders stub</div> }));
vi.mock('./DealPipelineBoard', () => ({ default: () => <div>DealPipelineBoard stub</div> }));
vi.mock('./EmailSettingsPanel', () => ({ default: () => <div>EmailSettingsPanel stub</div> }));
vi.mock('./FraudThresholdsPanel', () => ({ default: () => <div>FraudThresholdsPanel stub</div> }));
vi.mock('./SellerReputationPanel', () => ({ default: () => <div>SellerReputationPanel stub</div> }));
vi.mock('./PriorityWeightsPanel', () => ({ default: () => <div>PriorityWeightsPanel stub</div> }));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AutomationControls / Nastavení', () => {
  it('poctivě říká, že automatické přepínače nejsou implementované, a nemá falešné uložení', () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    render(<AutomationControls />);
    fireEvent.click(screen.getByText(/Nastavení/));

    expect(screen.getByText(/nejsou implementované/)).toBeInTheDocument();
    expect(screen.queryByText(/Uložit nastavení/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Auto Follow-up/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Minimální zisk/)).not.toBeInTheDocument();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('odkazuje na skutečné panely nastavení a umí na ně přepnout', () => {
    render(<AutomationControls />);
    fireEvent.click(screen.getByText(/Nastavení/));
    // odkaz v textu (druhý výskyt „Vyjednávání“ je záložka v hlavičce)
    const links = screen.getAllByText('Vyjednávání');
    fireEvent.click(links[links.length - 1]);
    expect(screen.getByText('AutoNegotiationSettings stub')).toBeInTheDocument();
  });
});
