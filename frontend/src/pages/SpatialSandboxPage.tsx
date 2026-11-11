import React, { useState, useEffect } from 'react';
import {
  Container,
  Title,
  Text,
  Tabs,
  Group,
  Stack,
  Card,
  Badge,
  Button,
  Radio,
  Paper,
  SimpleGrid,
  Alert,
  ThemeIcon,
  Box,
} from '@mantine/core';
import {
  IconView360,
  IconBrain,
  IconCheck,
  IconX,
  IconArrowRight,
  IconCompass,
  IconInfoCircle,
} from '@tabler/icons-react';
import type { SpatialScenario } from '../types/spatial.types';
import { spatialApi } from '../lib/spatial.api';
import { SPATIAL_SCENARIOS } from '../data/spatial-scenarios.data';
import { SpatialCanvas } from '../components/spatial/SpatialCanvas';

export const SpatialSandboxPage: React.FC = () => {
  const [scenarios, setScenarios] = useState<SpatialScenario[]>(SPATIAL_SCENARIOS);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(SPATIAL_SCENARIOS[0].id);
  const [activeTab, setActiveTab] = useState<string | null>('explorer');

  // Quiz state
  const [quizIndex, setQuizIndex] = useState<number>(0);
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [isAnswerSubmitted, setIsAnswerSubmitted] = useState<boolean>(false);
  const [score, setScore] = useState<number>(0);
  const [answeredCount, setAnsweredCount] = useState<number>(0);

  useEffect(() => {
    spatialApi.getScenarios().then((data) => {
      if (data && data.length > 0) {
        setScenarios(data);
      }
    });
  }, []);

  const activeScenario =
    scenarios.find((s) => s.id === selectedScenarioId) || scenarios[0];

  const currentQuizScenario = scenarios[quizIndex % scenarios.length];

  const handleSelectQuizAnswer = (val: string) => {
    if (isAnswerSubmitted) return;
    setSelectedAnswer(val);
  };

  const handleSubmitQuizAnswer = () => {
    if (!selectedAnswer || isAnswerSubmitted) return;
    setIsAnswerSubmitted(true);
    setAnsweredCount((prev) => prev + 1);
    if (selectedAnswer === currentQuizScenario.quiz.correctAnswer) {
      setScore((prev) => prev + 1);
    }
  };

  const handleNextQuizQuestion = () => {
    setSelectedAnswer(null);
    setIsAnswerSubmitted(false);
    setQuizIndex((prev) => (prev + 1) % scenarios.length);
  };

  return (
    <Container size="xl" py="lg">
      <Stack gap="lg">
        {/* Header */}
        <Group justify="space-between" align="flex-start">
          <div>
            <Group gap="xs">
              <ThemeIcon size={36} radius="md" variant="gradient" gradient={{ from: 'indigo', to: 'cyan' }}>
                <IconView360 size={22} />
              </ThemeIcon>
              <div>
                <Title order={2} fw={800}>
                  3D Spatial Preposition & Action Sandbox
                </Title>
                <Text size="sm" c="dimmed">
                  Visual cognition engine: master movement prepositions and directional phrasal verbs in 3D space.
                </Text>
              </div>
            </Group>
          </div>
          <Badge size="lg" variant="dot" color="teal">
            {scenarios.length} Spatial Scenarios
          </Badge>
        </Group>

        {/* Mode Tabs */}
        <Tabs value={activeTab} onChange={setActiveTab} variant="pills" radius="md">
          <Tabs.List mb="md">
            <Tabs.Tab value="explorer" leftSection={<IconCompass size={16} />}>
              Spatial Explorer
            </Tabs.Tab>
            <Tabs.Tab value="quiz" leftSection={<IconBrain size={16} />}>
              3D Motion Quiz
            </Tabs.Tab>
          </Tabs.List>

          {/* TAB 1: SPATIAL EXPLORER */}
          <Tabs.Panel value="explorer">
            <Stack gap="md">
              {/* Scenario Catalog Selector Chips */}
              <Paper p="sm" withBorder radius="md" bg="dark.8">
                <Text size="xs" fw={700} c="dimmed" mb="xs" tt="uppercase" lts={1}>
                  Select Spatial Preposition Scenario:
                </Text>
                <Group gap="xs" wrap="wrap">
                  {scenarios.map((s) => {
                    const isSelected = s.id === selectedScenarioId;
                    return (
                      <Button
                        key={s.id}
                        size="xs"
                        variant={isSelected ? 'filled' : 'light'}
                        color={isSelected ? 'indigo' : 'gray'}
                        radius="xl"
                        onClick={() => setSelectedScenarioId(s.id)}
                      >
                        {s.targetLemma}
                      </Button>
                    );
                  })}
                </Group>
              </Paper>

              <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
                {/* Main 3D Canvas (2 Cols) */}
                <Box style={{ gridColumn: 'span 2' }}>
                  <Card p="md" withBorder radius="md" bg="dark.8">
                    <SpatialCanvas scenario={activeScenario} height={460} />
                  </Card>
                </Box>

                {/* Scenario Details & Vector Info (1 Col) */}
                <Stack gap="md">
                  <Card p="md" withBorder radius="md" bg="dark.8">
                    <Stack gap="xs">
                      <Group justify="space-between">
                        <Badge size="md" color="indigo" variant="light">
                          {activeScenario.verb.toUpperCase()} + {activeScenario.preposition.toUpperCase()}
                        </Badge>
                        <Badge size="xs" color="gray" variant="outline">
                          Trajectory: {activeScenario.spatialVectors.trajectory}
                        </Badge>
                      </Group>

                      <Title order={3} mt="xs" c="blue.3">
                        {activeScenario.targetLemma}
                      </Title>
                      <Text size="sm" fw={600} c="gray.2">
                        {activeScenario.title}
                      </Text>
                      <Text size="xs" c="dimmed" mt={4}>
                        {activeScenario.description}
                      </Text>
                    </Stack>
                  </Card>

                  <Card p="md" withBorder radius="md" bg="dark.8">
                    <Title order={5} mb="xs" c="teal.3">
                      Props & 3D Stage Elements:
                    </Title>
                    <Group gap={6}>
                      {activeScenario.props.map((p) => (
                        <Badge key={p} size="sm" variant="outline" color="teal">
                          {p}
                        </Badge>
                      ))}
                    </Group>

                    <Text size="xs" c="dimmed" mt="md">
                      Spatial Vectors:
                    </Text>
                    <Paper p="xs" mt={4} withBorder bg="dark.9" radius="sm">
                      <Text size="xs" ff="monospace" c="cyan.4">
                        Start: ({activeScenario.spatialVectors.start.join(', ')})
                      </Text>
                      <Text size="xs" ff="monospace" c="orange.4">
                        End: ({activeScenario.spatialVectors.end.join(', ')})
                      </Text>
                    </Paper>
                  </Card>

                  <Card p="md" withBorder radius="md" bg="dark.8">
                    <Group gap="xs">
                      <IconInfoCircle size={18} color="#4dabf7" />
                      <Text size="xs" c="dimmed">
                        Drag to rotate 360°, scroll to zoom. Use the progress slider to inspect character motion frame-by-frame.
                      </Text>
                    </Group>
                  </Card>
                </Stack>
              </SimpleGrid>
            </Stack>
          </Tabs.Panel>

          {/* TAB 2: 3D DIRECTIONAL MOTION QUIZ */}
          <Tabs.Panel value="quiz">
            <Stack gap="md">
              {/* Quiz Header Score */}
              <Paper p="md" withBorder radius="md" bg="dark.8">
                <Group justify="space-between" align="center">
                  <div>
                    <Title order={4}>
                      Question {quizIndex + 1} of {scenarios.length}
                    </Title>
                    <Text size="xs" c="dimmed">
                      Observe the 3D character motion snippet and identify the correct preposition.
                    </Text>
                  </div>
                  <Group gap="sm">
                    <Badge size="lg" color="blue" variant="light">
                      Score: {score} / {answeredCount}
                    </Badge>
                  </Group>
                </Group>
              </Paper>

              <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
                {/* 3D Motion Snippet Stage (2 Cols) */}
                <Box style={{ gridColumn: 'span 2' }}>
                  <Card p="md" withBorder radius="md" bg="dark.8">
                    <SpatialCanvas
                      scenario={currentQuizScenario}
                      height={440}
                      autoPlay={true}
                      showControls={true}
                    />
                  </Card>
                </Box>

                {/* Multiple Choice Options (1 Col) */}
                <Stack gap="md">
                  <Card p="md" withBorder radius="md" bg="dark.8">
                    <Stack gap="md">
                      <div>
                        <Badge size="sm" color="teal" variant="light" mb="xs">
                          Spatial Question
                        </Badge>
                        <Text size="sm" fw={600}>
                          {currentQuizScenario.quiz.question}
                        </Text>
                      </div>

                      <Radio.Group
                        value={selectedAnswer || ''}
                        onChange={handleSelectQuizAnswer}
                      >
                        <Stack gap="sm">
                          {currentQuizScenario.quiz.options.map((opt) => {
                            let itemColor = undefined;
                            if (isAnswerSubmitted) {
                              if (opt === currentQuizScenario.quiz.correctAnswer) {
                                itemColor = '#2b8a3e';
                              } else if (opt === selectedAnswer) {
                                itemColor = '#c92a2a';
                              }
                            }
                            return (
                              <Paper
                                key={opt}
                                p="xs"
                                withBorder
                                radius="md"
                                bg={itemColor || 'dark.7'}
                                style={{
                                  cursor: isAnswerSubmitted ? 'default' : 'pointer',
                                  transition: 'background-color 0.2s',
                                }}
                                onClick={() => handleSelectQuizAnswer(opt)}
                              >
                                <Radio
                                  value={opt}
                                  label={
                                    <Text size="sm" fw={opt === selectedAnswer ? 700 : 500}>
                                      {opt}
                                    </Text>
                                  }
                                  disabled={isAnswerSubmitted}
                                />
                              </Paper>
                            );
                          })}
                        </Stack>
                      </Radio.Group>

                      {!isAnswerSubmitted ? (
                        <Button
                          variant="filled"
                          color="indigo"
                          fullWidth
                          disabled={!selectedAnswer}
                          onClick={handleSubmitQuizAnswer}
                          leftSection={<IconCheck size={16} />}
                        >
                          Submit Answer
                        </Button>
                      ) : (
                        <Button
                          variant="filled"
                          color="teal"
                          fullWidth
                          onClick={handleNextQuizQuestion}
                          rightSection={<IconArrowRight size={16} />}
                        >
                          Next Motion Snippet
                        </Button>
                      )}
                    </Stack>
                  </Card>

                  {/* Feedback Explanation Card */}
                  {isAnswerSubmitted && (
                    <Alert
                      variant="light"
                      color={selectedAnswer === currentQuizScenario.quiz.correctAnswer ? 'teal' : 'red'}
                      title={
                        selectedAnswer === currentQuizScenario.quiz.correctAnswer
                          ? 'Correct!'
                          : `Incorrect — The answer is "${currentQuizScenario.quiz.correctAnswer}"`
                      }
                      icon={
                        selectedAnswer === currentQuizScenario.quiz.correctAnswer ? (
                          <IconCheck size={16} />
                        ) : (
                          <IconX size={16} />
                        )
                      }
                    >
                      <Text size="xs" mt={2}>
                        {currentQuizScenario.quiz.explanation}
                      </Text>
                    </Alert>
                  )}
                </Stack>
              </SimpleGrid>
            </Stack>
          </Tabs.Panel>
        </Tabs>
      </Stack>
    </Container>
  );
};

export default SpatialSandboxPage;
