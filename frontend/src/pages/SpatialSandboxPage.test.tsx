import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { SpatialSandboxPage } from './SpatialSandboxPage';
import { spatialApi } from '../lib/spatial.api';
import { SPATIAL_SCENARIOS } from '../data/spatial-scenarios.data';

vi.mock('../lib/spatial.api', () => ({
  spatialApi: {
    getScenarios: vi.fn(),
    getScenarioById: vi.fn(),
  },
}));

describe('SpatialSandboxPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (spatialApi.getScenarios as any).mockResolvedValue(SPATIAL_SCENARIOS);
  });

  it('renders page header, badges, and scenario buttons', async () => {
    render(
      <MantineProvider>
        <SpatialSandboxPage />
      </MantineProvider>
    );

    expect(
      screen.getByText('3D Spatial Preposition & Action Sandbox')
    ).toBeInTheDocument();
    expect(screen.getByText('Spatial Explorer')).toBeInTheDocument();
    expect(screen.getByText('3D Motion Quiz')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('7 Spatial Scenarios')).toBeInTheDocument();
    });
  });

  it('switches scenarios when chip button is clicked in explorer tab', async () => {
    render(
      <MantineProvider>
        <SpatialSandboxPage />
      </MantineProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByText('walk along').length).toBeGreaterThanOrEqual(1);
    });

    const jumpOverBtn = screen.getByRole('button', { name: 'jump over' });
    fireEvent.click(jumpOverBtn);

    await waitFor(() => {
      expect(
        screen.getByText('Jump over a low wall / hurdle')
      ).toBeInTheDocument();
    });
  });

  it('switches to quiz tab and submits an answer', async () => {
    render(
      <MantineProvider>
        <SpatialSandboxPage />
      </MantineProvider>
    );

    const quizTab = screen.getByRole('tab', { name: /3D Motion Quiz/i });
    fireEvent.click(quizTab);

    expect(screen.getByText(/Question 1 of/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Submit Answer/i })
    ).toBeDisabled();

    // Select the correct option for first question ('along')
    const option = screen.getByLabelText('along');
    fireEvent.click(option);

    const submitBtn = screen.getByRole('button', { name: /Submit Answer/i });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    // Expect feedback alert to appear
    await waitFor(() => {
      expect(screen.getByText('Correct!')).toBeInTheDocument();
      expect(screen.getByText(/Score: 1 \/ 1/i)).toBeInTheDocument();
    });
  });
});
