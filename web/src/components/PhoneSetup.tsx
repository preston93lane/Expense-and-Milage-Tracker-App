import { ActionIcon, Alert, Badge, Button, Code, Group, List, Paper, PasswordInput, Stack, Switch, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconDeviceMobile, IconTrash } from '@tabler/icons-react';
import { useState } from 'react';
import { api } from '../api';
import { notifyError } from '../hooks';

interface WifiInfo {
  enabled: boolean;
  running: boolean;
  port: number;
  hasPasscode: boolean;
  addresses: string[];
  phones: { id: number; label: string; createdAt: string; lastSeen: string | null }[];
  certificateReady: boolean;
}

/** Settings → Phone & home Wi-Fi. */
export function PhoneSetupCard() {
  const qc = useQueryClient();
  const info = useQuery({ queryKey: ['wifi'], queryFn: () => api.get<WifiInfo>('/api/wifi') });
  const [passcode, setPasscode] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['wifi'] });
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<{ running: boolean }>('/api/wifi', body),
    onSuccess: (_r, body) => {
      refresh();
      if ('passcode' in body) {
        setPasscode('');
        notifications.show({ color: 'teal', message: 'Passcode saved. Phones paired before need the new one.' });
      }
    },
    onError: notifyError,
  });
  const forget = useMutation({ mutationFn: (id: number) => api.del(`/api/wifi/phones/${id}`), onSuccess: refresh, onError: notifyError });
  const w = info.data;
  if (!w) return null;
  const address = w.addresses[0];
  return (
    <Paper withBorder p="md">
      <Group gap="xs" mb="xs">
        <IconDeviceMobile size={18} />
        <Title order={5}>Phone & home Wi-Fi</Title>
        {w.running ? <Badge color="teal" variant="light">On</Badge> : <Badge color="gray" variant="light">Off</Badge>}
      </Group>
      <Text size="sm" mb="xs">
        Log drives on your iPhone with Start/End drive buttons. Drives are saved on the phone and sent to this laptop when you're home on
        the same Wi-Fi. Off by default: when on, the app also listens on your home network, protected by a passcode and encryption.
      </Text>
      <Stack gap="xs">
        <Group align="flex-end" gap="xs">
          <PasswordInput
            label={w.hasPasscode ? 'Change passcode' : 'Choose a passcode (6+ characters)'}
            value={passcode}
            onChange={(e) => setPasscode(e.currentTarget.value)}
            w={260}
          />
          <Button size="sm" variant="light" disabled={passcode.length < 6} onClick={() => save.mutate({ passcode })} loading={save.isPending}>
            Save passcode
          </Button>
        </Group>
        <Switch
          checked={w.enabled}
          disabled={!w.hasPasscode}
          onChange={(e) => save.mutate({ enabled: e.currentTarget.checked })}
          label="Let my phone connect over home Wi-Fi"
          description={w.hasPasscode ? undefined : 'Set a passcode first'}
        />
        {w.enabled && !w.running && <Alert color="orange">Switched on, but not running — see the message above or restart the app.</Alert>}
        {w.running && (
          <Alert color="blue" title="Set up your iPhone (once, about 3 minutes)">
            <List type="ordered" size="sm" spacing={4}>
              <List.Item>
                Connect the iPhone to the same Wi-Fi as this laptop. Windows may ask whether to allow the app on networks: choose{' '}
                <b>Private networks</b> only.
              </List.Item>
              <List.Item>
                In <b>Safari</b> on the iPhone, open <Code>{address ? `${address.replace(/\/phone$/, '')}/phone-setup/expense-tracker.crt` : '…'}</Code>.
                Safari warns the site isn't private (it doesn't know the app's certificate yet): tap <b>Show Details → visit this website</b>,
                then <b>Allow</b> to download the profile.
              </List.Item>
              <List.Item>
                iPhone Settings → <b>Profile Downloaded</b> → Install. Then Settings → General → About → <b>Certificate Trust Settings</b> → turn on
                “Expense Tracker on …”.
              </List.Item>
              <List.Item>
                Open <Code>{address ?? '…'}</Code> in Safari, enter your passcode, then Share → <b>Add to Home Screen</b>. Use the “Mileage” icon from
                now on (open it from the home screen and enter the passcode once more there).
              </List.Item>
            </List>
            {w.addresses.length > 1 && (
              <Text size="xs" mt="xs">
                Other addresses for this laptop: {w.addresses.slice(1).join(' · ')}. If the address changes after a router restart, reserve
                this laptop's address in your router settings (“DHCP reservation”).
              </Text>
            )}
            {w.addresses.length === 0 && <Text size="xs" mt="xs">This laptop doesn't seem to be on a home network right now.</Text>}
          </Alert>
        )}
        {w.phones.length > 0 && (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              Paired phones
            </Text>
            {w.phones.map((p) => (
              <Group key={p.id} justify="space-between">
                <Text size="sm">
                  {p.label} · paired {new Date(`${p.createdAt}Z`).toLocaleDateString()}
                  {p.lastSeen ? ` · last seen ${new Date(`${p.lastSeen}Z`).toLocaleString()}` : ''}
                </Text>
                <ActionIcon variant="subtle" color="red" aria-label={`Forget ${p.label}`} onClick={() => forget.mutate(p.id)}>
                  <IconTrash size={14} />
                </ActionIcon>
              </Group>
            ))}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
}
