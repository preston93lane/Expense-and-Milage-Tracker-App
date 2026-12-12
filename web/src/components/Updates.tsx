import { Alert, Anchor, Button, Collapse, Group, Loader, Modal, Paper, Stack, Switch, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconDownload, IconRefresh } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { notifyError } from '../hooks';

export interface UpdateStatus {
  currentVersion: string;
  enabled: boolean;
  available: boolean;
  canInstall: boolean;
  installed: boolean;
  releasesPage: string;
  latestVersion: string | null;
  notes: string | null;
  publishedAt: string | null;
  checkedAt: string | null;
  error: string | null;
}

export function useUpdateStatus() {
  return useQuery({ queryKey: ['update'], queryFn: () => api.get<UpdateStatus>('/api/update'), refetchInterval: 60 * 60 * 1000 });
}

const plainVersion = (v: string | null) => (v ?? '').replace(/^v/, '');

function useInstall() {
  const [installing, setInstalling] = useState<string | null>(null);
  const install = useMutation({
    mutationFn: () => api.post<{ version: string }>('/api/update/install'),
    onSuccess: (r) => setInstalling(plainVersion(r.version)),
    onError: notifyError,
  });
  // The installer closes this copy and starts the new one; reload once it answers.
  useEffect(() => {
    if (!installing) return;
    const id = setInterval(async () => {
      try {
        const meta = await api.get<{ version: string }>('/api/meta');
        if (meta.version === installing) window.location.reload();
      } catch {
        /* still restarting */
      }
    }, 3000);
    return () => clearInterval(id);
  }, [installing]);
  const modal = (
    <Modal opened={!!installing} onClose={() => undefined} withCloseButton={false} centered title="Updating Expense Tracker">
      <Group gap="sm" wrap="nowrap">
        <Loader size="sm" />
        <Text size="sm">
          Installing version {installing}. Your data was backed up first and isn't changed by updates. The app reopens by itself in
          about a minute.
        </Text>
      </Group>
    </Modal>
  );
  return { install, modal };
}

/** Shown at the top of every page when a newer version is out. */
export function UpdateBanner() {
  const { data } = useUpdateStatus();
  const { install, modal } = useInstall();
  const [showNotes, setShowNotes] = useState(false);
  const [hidden, setHidden] = useState(false);
  if (!data?.available || hidden) return modal;
  return (
    <>
      <Alert className="no-print" color="blue" mb="md" withCloseButton onClose={() => setHidden(true)} title={`Version ${plainVersion(data.latestVersion)} is ready`}>
        <Stack gap={6}>
          <Group gap="sm">
            {data.canInstall ? (
              <Button size="xs" leftSection={<IconDownload size={14} />} loading={install.isPending} onClick={() => install.mutate()}>
                Update now
              </Button>
            ) : (
              <Button size="xs" component="a" href={data.releasesPage} target="_blank" rel="noreferrer" leftSection={<IconDownload size={14} />}>
                Download the installer
              </Button>
            )}
            {data.notes && (
              <Anchor size="sm" component="button" onClick={() => setShowNotes((s) => !s)}>
                {showNotes ? 'Hide' : "What's new"}
              </Anchor>
            )}
            <Text size="xs" c="dimmed">
              You have {data.currentVersion}. {data.canInstall ? 'Takes about a minute; your data is backed up first.' : ''}
            </Text>
          </Group>
          <Collapse in={showNotes}>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
              {data.notes}
            </Text>
          </Collapse>
        </Stack>
      </Alert>
      {modal}
    </>
  );
}

/** Settings → Updates. */
export function UpdatesCard() {
  const qc = useQueryClient();
  const { data } = useUpdateStatus();
  const { install, modal } = useInstall();
  const set = (s: UpdateStatus) => qc.setQueryData(['update'], s);
  const toggle = useMutation({ mutationFn: (enabled: boolean) => api.put<UpdateStatus>('/api/update/settings', { enabled }), onSuccess: set, onError: notifyError });
  const check = useMutation({ mutationFn: () => api.post<UpdateStatus>('/api/update/check'), onSuccess: set, onError: notifyError });
  const quit = useMutation({ mutationFn: () => api.post('/api/system/quit'), onError: notifyError });
  if (!data) return null;
  return (
    <Paper withBorder p="md">
      <Group justify="space-between" mb="xs">
        <Group gap="xs">
          <IconRefresh size={18} />
          <Title order={5}>Updates</Title>
        </Group>
        <Text size="sm" c="dimmed">
          Version {data.currentVersion}
        </Text>
      </Group>
      <Stack gap="xs">
        <Switch
          checked={data.enabled}
          onChange={(e) => toggle.mutate(e.currentTarget.checked)}
          label="Check for a new version once a day"
          description="The app asks GitHub (where the app's code lives) whether a newer version is out. Nothing about you or your data is sent."
        />
        <Group gap="sm">
          <Button size="xs" variant="light" loading={check.isPending} onClick={() => check.mutate()}>
            Check now
          </Button>
          {data.available && data.canInstall && (
            <Button size="xs" loading={install.isPending} onClick={() => install.mutate()}>
              Update to {plainVersion(data.latestVersion)}
            </Button>
          )}
          {data.available && !data.canInstall && (
            <Button size="xs" component="a" href={data.releasesPage} target="_blank" rel="noreferrer">
              Download {plainVersion(data.latestVersion)}
            </Button>
          )}
        </Group>
        <Text size="xs" c={data.error ? 'orange' : 'dimmed'}>
          {data.checkedAt
            ? data.error
              ? `Couldn't check on ${new Date(data.checkedAt).toLocaleString()} (${data.error}). It'll try again later.`
              : data.available
                ? `Version ${plainVersion(data.latestVersion)} is available.`
                : `Up to date — last checked ${new Date(data.checkedAt).toLocaleString()}.`
            : 'Not checked yet.'}
        </Text>
        {data.installed && (
          <Group justify="space-between" mt="xs">
            <Text size="xs" c="dimmed">
              The app keeps running in the background after you close its window, so the next start is instant.
            </Text>
            <Button size="xs" variant="default" loading={quit.isPending} onClick={() => quit.mutate()}>
              Close the app completely
            </Button>
          </Group>
        )}
      </Stack>
      {modal}
    </Paper>
  );
}
