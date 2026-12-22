import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ConfigurationPanel from './ConfigurationPanel';
import MainInfo from './MainInfo';
import ServerStatus from './ServerStatus';
import RealTimeNotifications from './RealTimeNotifications';
import FraudThresholdsPanel from './FraudThresholdsPanel';
import PriorityWeightsPanel from './PriorityWeightsPanel';
import SellerReputationPanel from './SellerReputationPanel';
import DealStateTracker from './DealStateTracker';
import MeetingScheduler from './MeetingScheduler';
import MeetingFeedbackForm from './MeetingFeedbackForm';
import NegotiationInterface from './NegotiationInterface';
import { ExportPanel } from './ExportPanel/ExportPanel';
import { DEFAULT_CONFIG } from '../constants.tsx';
import { Config } from '../types';

vi.mock('./useWebSocket', () => ({
  default: () => ({
    connected: true,
    notifications: [],
    unreadCount: 0,
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    clearNotifications: vi.fn(),
  }),
}));

const jsonResponse = (body: unknown, ok = true, status = 200) =>
  Promise.resolve({
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('zapojené komponenty (dávka 2)', () => {
  it('ConfigurationPanel nabízí scraping i plný rescan bez Gemini klíče', () => {
    const onStartScraping = vi.fn();
    render(
      <ConfigurationPanel
        config={DEFAULT_CONFIG as Config}
        setConfig={vi.fn()}
        onStartScraping={onStartScraping}
        isScraping={false}
        onSaveConfig={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText(/Plný rescan/));
    expect(onStartScraping).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByText(/Spustit Scrapování/));
    expect(onStartScraping).toHaveBeenCalledWith(false);
    expect(screen.queryByText(/Gemini/)).not.toBeInTheDocument();
  });

  it('MainInfo se vykreslí s aktuálními tipy', () => {
    render(<MainInfo />);
    expect(screen.getByText(/Plný rescan \(bez checkpointů\)/)).toBeInTheDocument();
    expect(screen.queryByText(/pgvector/)).not.toBeInTheDocument();
  });

  it('ServerStatus načte health z backendu', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonResponse({ backend: true, db: true, ollama: false })));
    render(<ServerStatus />);
    expect(await screen.findByText('Stav serveru')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('Online').length).toBeGreaterThanOrEqual(3));
  });

  it('RealTimeNotifications se vykreslí a hlásí připojení', () => {
    render(<RealTimeNotifications />);
    expect(screen.getByText(/Real-time notifikace/)).toBeInTheDocument();
    expect(screen.getByText(/Připojeno/)).toBeInTheDocument();
  });

  it('FraudThresholdsPanel načte prahy z backendu', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonResponse({
      thresholds: {
        low_risk_max: 24, medium_risk_max: 49, high_risk_max: 79,
        critical_risk_min: 80, auto_watchlist_threshold: 80, enabled: true,
      },
    })));
    render(<FraudThresholdsPanel />);
    expect(await screen.findByText(/Fraud Detection Prahy/)).toBeInTheDocument();
  });

  it('PriorityWeightsPanel načte váhy z backendu', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonResponse({
      weights: { profit_weight: 30, trust_weight: 25, urgency_weight: 20, market_weight: 15, capacity_weight: 10 },
    })));
    render(<PriorityWeightsPanel />);
    expect(await screen.findByText(/Algoritmus Priority/)).toBeInTheDocument();
  });

  it('SellerReputationPanel bez sellerId nabídne vyhledání místo nekonečného načítání', async () => {
    const fetchMock = vi.fn((..._args: any[]) => jsonResponse({ reputation: null }));
    vi.stubGlobal('fetch', fetchMock);
    render(<SellerReputationPanel />);
    const input = screen.getByPlaceholderText(/Identifikátor prodejce/);
    fireEvent.change(input, { target: { value: '+420 777 123 456' } });
    fireEvent.click(screen.getByText(/Ověřit/));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(String(fetchMock.mock.calls[0][0])).toContain(encodeURIComponent('+420 777 123 456'));
    expect(await screen.findByText('Žádná data o prodejci')).toBeInTheDocument();
  });

  it('DealStateTracker zakóduje matchKey s URL a nabídne založení stavu při 404', async () => {
    const fetchMock = vi.fn((..._args: any[]) => jsonResponse({ state: null }, false, 404));
    vi.stubGlobal('fetch', fetchMock);
    const matchKey = 'https://www.bazos.cz/inzerat/1__https://www.bazos.cz/inzerat/2';
    render(<DealStateTracker matchKey={matchKey} />);
    expect(await screen.findByText(/Stav obchodu zatím není založený/)).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0][0])).toContain(encodeURIComponent(matchKey));
    expect(screen.getByText(/Založit stav/)).toBeInTheDocument();
  });

  it('MeetingScheduler a MeetingFeedbackForm se vykreslí pro matchKey', () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonResponse({})));
    render(
      <>
        <MeetingScheduler matchKey="a__b" />
        <MeetingFeedbackForm matchKey="a__b" />
      </>,
    );
    expect(screen.getByText(/Feedback po setkání/)).toBeInTheDocument();
  });

  it('NegotiationInterface spočítá optimální nabídku přes backend', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonResponse({
      recommendedOffer: 9000, minAcceptable: 8000, maxOffer: 10000,
      reasoning: 'test', confidenceScore: 0.8,
    })));
    render(<NegotiationInterface matchKey="a__b" offerPrice={8000} demandPrice={12000} />);
    expect(screen.getByText(/Vyjednávání cen/)).toBeInTheDocument();
  });

  it('ExportPanel nenabízí přímé Sheets API, jen webhook s vysvětlením', () => {
    render(
      <ExportPanel
        showSheetsConfig
        setShowSheetsConfig={vi.fn()}
        sheetsConfig={{ webhookUrl: '', sheetName: 'Arbitráže', spreadsheetId: '', apiKey: '' }}
        setSheetsConfig={vi.fn()}
        exportToGoogleSheets={vi.fn()}
        saveSheetsConfig={vi.fn()}
        exportStatus=""
      />,
    );
    expect(screen.queryByPlaceholderText(/Spreadsheet ID/)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/OAuth Token/)).not.toBeInTheDocument();
    expect(screen.getByText(/Přímé Google Sheets API — nedostupné/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Google Apps Script Web App URL/)).toBeInTheDocument();
    expect(screen.getByText(/Exportovat přes Webhook/)).toBeInTheDocument();
  });
});
