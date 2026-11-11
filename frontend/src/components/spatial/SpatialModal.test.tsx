import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { SpatialModal } from './SpatialModal';
import { SPATIAL_SCENARIOS } from '../../data/spatial-scenarios.data';

describe('SpatialModal Component', () => {
  it('renders modal with title and scenario information when opened', () => {
    const onClose = vi.fn();
    render(
      <MantineProvider>
        <SpatialModal
          opened={true}
          onClose={onClose}
          scenario={SPATIAL_SCENARIOS[0]}
        />
      </MantineProvider>
    );

    expect(screen.getByText('3D Spatial Cognition Demo')).toBeInTheDocument();
    expect(screen.getAllByText('walk along').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Walk along the road / path')).toBeInTheDocument();
    expect(screen.getByText(/Spatial Relationship & Vector/i)).toBeInTheDocument();
  });

  it('renders without crashing with scenarioId', () => {
    render(
      <MantineProvider>
        <SpatialModal
          opened={true}
          onClose={vi.fn()}
          scenarioId="jump-over"
        />
      </MantineProvider>
    );

    expect(screen.getAllByText('jump over').length).toBeGreaterThanOrEqual(1);
  });
});
