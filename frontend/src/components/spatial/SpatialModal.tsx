import React from 'react';
import {
  Modal,
  Title,
  Text,
  Badge,
  Group,
  Stack,
  Card,
} from '@mantine/core';
import { IconView360, IconInfoCircle } from '@tabler/icons-react';
import type { SpatialScenario } from '../../types/spatial.types';
import { SpatialCanvas } from './SpatialCanvas';
import { SPATIAL_SCENARIOS } from '../../data/spatial-scenarios.data';

interface SpatialModalProps {
  opened: boolean;
  onClose: () => void;
  scenarioId?: string;
  scenario?: SpatialScenario;
}

export const SpatialModal: React.FC<SpatialModalProps> = ({
  opened,
  onClose,
  scenarioId,
  scenario: passedScenario,
}) => {
  const scenario =
    passedScenario ||
    SPATIAL_SCENARIOS.find((s) => s.id === scenarioId) ||
    SPATIAL_SCENARIOS[0];

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Group gap="xs">
          <IconView360 size={22} color="#4dabf7" />
          <Title order={4}>3D Spatial Cognition Demo</Title>
        </Group>
      }
      size="xl"
      radius="md"
      centered
      styles={{
        content: {
          backgroundColor: '#141517',
        },
        header: {
          backgroundColor: '#141517',
          borderBottom: '1px solid #2c2e33',
        },
      }}
    >
      <Stack gap="md" mt="xs">
        {/* Scenario Header Info */}
        <Group justify="space-between" align="center">
          <div>
            <Group gap="xs">
              <Title order={3} fw={700} c="blue.4">
                {scenario.targetLemma}
              </Title>
              <Badge color="cyan" variant="light">
                {scenario.preposition}
              </Badge>
            </Group>
            <Text size="sm" c="dimmed" mt={2}>
              {scenario.title}
            </Text>
          </div>
        </Group>

        {/* 3D WebGL Canvas */}
        <SpatialCanvas scenario={scenario} height={400} />

        {/* Spatial Vector Educational Description */}
        <Card p="sm" radius="md" withBorder bg="dark.8">
          <Group align="flex-start" gap="xs">
            <IconInfoCircle size={18} color="#20c997" style={{ marginTop: 2, flexShrink: 0 }} />
            <div>
              <Text size="sm" fw={600} c="teal.3">
                Spatial Relationship & Vector:
              </Text>
              <Text size="xs" c="gray.3" mt={2}>
                {scenario.description}
              </Text>
              <Text size="xs" c="dimmed" mt={4} fs="italic">
                Tip: Drag with mouse/touch to rotate camera 360°, scroll to zoom in/out, and scrub the progress bar.
              </Text>
            </div>
          </Group>
        </Card>
      </Stack>
    </Modal>
  );
};
