import { Alert, Anchor, Badge, Button, Container, Group, NumberInput, Paper, PasswordInput, SegmentedControl, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconCar, IconCloudOff, IconLock, IconPlayerPlay, IconPlayerStop, IconRefresh } from '@tabler/icons-react';
import { useCallback, useEffect, useState } from 'react';

/**
 * The phone's Quick Log: Start drive / End drive. Each drive is saved on the
 * phone first, so it works anywhere; it's sent to the laptop the next time the
 * phone is on home Wi-Fi with the app open (or when you tap "Send now").
 */

interface Point {
  lat: number;
  lng: number;
  accuracy?: number;
}

interface PhoneDrive {
  id: string;
  startedAt: string;
  endedAt?: string;
  start?: Point;
  end?: Point;
  miles?: number;
  purpose?: string;
  classification?: 'business' | 'personal' | 'commute';
  synced?: boolean;
}

const QUEUE_KEY = 'et-phone-drives';
const ACTIVE_KEY = 'et-phone-active';

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: nothing more we can do here */
  }
}

function newId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Local time with its UTC offset, e.g. 2026-04-02T08:00:00-05:00, so the laptop files it under the right day. */
export function localIso(d = new Date()): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${off >= 0 ? '+' : '-'}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`;
}

function locate(): Promise<Point | undefined> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(undefined);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      () => resolve(undefined),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  });
}

async function call<T>(method: string, url: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T | null }> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, data: text ? (JSON.parse(text) as T) : null };
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

export function PhonePage() {
  const [drives, setDrives] = useState<PhoneDrive[]>(() => load(QUEUE_KEY, []));
  const [active, setActive] = useState<PhoneDrive | null>(() => load(ACTIVE_KEY, null));
  const [finishing, setFinishing] = useState<PhoneDrive | null>(null);
  const [state, setState] = useState<'checking' | 'paired' | 'pair' | 'offline'>('checking');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => save(QUEUE_KEY, drives.slice(0, 200)), [drives]);
  useEffect(() => save(ACTIVE_KEY, active), [active]);

  // Offline support (needs HTTPS, i.e. home Wi-Fi mode; also fine on the laptop).
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        const files = [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[rel="stylesheet"]')].map(
          (e) => (e as HTMLScriptElement).src || (e as HTMLLinkElement).href,
        );
        reg.active?.postMessage({ cache: files });
      })
      .catch(() => undefined);
  }, []);

  const sync = useCallback(async (list: PhoneDrive[]) => {
    const waiting = list.filter((d) => d.endedAt && !d.synced);
    try {
      const status = await call<{ paired: boolean }>('GET', '/api/phone/status');
      if (!status.ok) throw new Error();
      if (!status.data?.paired) {
        setState('pair');
        return;
      }
      setState('paired');
      if (!waiting.length) return;
      const res = await call<{ accepted: string[]; error?: string }>('POST', '/api/phone/drives', { entries: waiting });
      if (res.status === 401) return setState('pair');
      if (!res.ok) return setMessage(res.data?.error ?? 'The laptop could not save the drives');
      const ok = new Set(res.data?.accepted ?? []);
      setDrives((cur) => cur.map((d) => (ok.has(d.id) ? { ...d, synced: true } : d)));
      setMessage(`${ok.size} drive${ok.size === 1 ? '' : 's'} sent to your laptop`);
    } catch {
      setState('offline');
    }
  }, []);

  useEffect(() => {
    void sync(load(QUEUE_KEY, []));
    const again = () => void sync(load(QUEUE_KEY, []));
    window.addEventListener('online', again);
    const t = setInterval(again, 60_000);
    return () => {
      window.removeEventListener('online', again);
      clearInterval(t);
    };
  }, [sync]);

  async function start() {
    setBusy(true);
    const startPoint = await locate();
    const d: PhoneDrive = { id: newId(), startedAt: localIso(), start: startPoint, classification: 'business' };
    setActive(d);
    setBusy(false);
    setMessage(startPoint ? null : "Couldn't get your location — you'll type the miles at the end.");
  }

  async function end() {
    if (!active) return;
    setBusy(true);
    const endPoint = await locate();
    setFinishing({ ...active, endedAt: localIso(), end: endPoint, purpose: drives.find((d) => d.purpose)?.purpose ?? '' });
    setBusy(false);
  }

  function keep(d: PhoneDrive) {
    const next = [d, ...drives];
    setDrives(next);
    setActive(null);
    setFinishing(null);
    void sync(next);
  }

  const waiting = drives.filter((d) => !d.synced).length;

  return (
    <Container size={480} px="md" py="lg">
      <Group justify="space-between" mb="md">
        <Group gap={8}>
          <img src="/favicon.svg" width={28} height={28} alt="" />
          <Title order={3}>Mileage</Title>
        </Group>
        {state === 'paired' && <Badge color="teal" variant="light">Connected to laptop</Badge>}
        {state === 'offline' && (
          <Badge color="gray" variant="light" leftSection={<IconCloudOff size={12} />}>
            Away from home
          </Badge>
        )}
      </Group>

      {state === 'pair' && <Pair onDone={() => void sync(drives)} />}

      {state !== 'pair' && !finishing && (
        <Paper withBorder p="lg" radius="lg" mb="md">
          {active ? (
            <Stack align="center" gap="xs">
              <IconCar size={40} />
              <Text fw={600}>Driving since {clock(active.startedAt)}</Text>
              <Button size="xl" color="red" fullWidth leftSection={<IconPlayerStop />} onClick={() => void end()} loading={busy}>
                End drive
              </Button>
              <Anchor size="sm" c="dimmed" component="button" onClick={() => setActive(null)}>
                Cancel this drive
              </Anchor>
            </Stack>
          ) : (
            <Stack align="center" gap="xs">
              <Button size="xl" fullWidth leftSection={<IconPlayerPlay />} onClick={() => void start()} loading={busy}>
                Start drive
              </Button>
              <Text size="xs" c="dimmed" ta="center">
                Tap when you set off and again when you arrive. Your phone notes where you were; the laptop works out the miles.
              </Text>
            </Stack>
          )}
        </Paper>
      )}

      {finishing && <Finish drive={finishing} onSave={keep} onCancel={() => setFinishing(null)} />}

      {message && (
        <Alert color="gray" mb="md" withCloseButton onClose={() => setMessage(null)}>
          {message}
        </Alert>
      )}

      {state !== 'pair' && (
        <Stack gap={6}>
          <Group justify="space-between">
            <Text fw={600} size="sm">
              Recent drives
            </Text>
            {waiting > 0 && (
              <Button size="compact-sm" variant="light" leftSection={<IconRefresh size={14} />} onClick={() => void sync(drives)}>
                Send now ({waiting})
              </Button>
            )}
          </Group>
          {drives.slice(0, 15).map((d) => (
            <Paper key={d.id} withBorder p="xs">
              <Group justify="space-between" wrap="nowrap">
                <div>
                  <Text size="sm" fw={500}>
                    {day(d.startedAt)}, {clock(d.startedAt)}–{d.endedAt ? clock(d.endedAt) : ''}
                    {d.miles != null ? ` · ${d.miles} mi` : ''}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {d.classification}
                    {d.purpose ? ` — ${d.purpose}` : ''}
                  </Text>
                </div>
                <Badge size="sm" variant="light" color={d.synced ? 'teal' : 'orange'}>
                  {d.synced ? 'On laptop' : 'Waiting for home Wi-Fi'}
                </Badge>
              </Group>
            </Paper>
          ))}
          {drives.length === 0 && (
            <Text size="sm" c="dimmed">
              No drives logged on this phone yet.
            </Text>
          )}
          <Anchor href="/" size="sm" mt="sm">
            Open the full app
          </Anchor>
        </Stack>
      )}
    </Container>
  );
}

function Finish({ drive, onSave, onCancel }: { drive: PhoneDrive; onSave: (d: PhoneDrive) => void; onCancel: () => void }) {
  const [cls, setCls] = useState<PhoneDrive['classification']>(drive.classification ?? 'business');
  const [purpose, setPurpose] = useState(drive.purpose ?? '');
  const [miles, setMiles] = useState<number | string>('');
  const needMiles = !drive.start || !drive.end;
  return (
    <Paper withBorder p="lg" radius="lg" mb="md">
      <Stack gap="sm">
        <Text fw={600}>
          Drive {clock(drive.startedAt)}–{clock(drive.endedAt!)}
        </Text>
        <SegmentedControl
          fullWidth
          value={cls}
          onChange={(v) => setCls(v as PhoneDrive['classification'])}
          data={[
            { value: 'business', label: 'Business' },
            { value: 'personal', label: 'Personal' },
            { value: 'commute', label: 'Commute' },
          ]}
        />
        {cls === 'business' && (
          <TextInput label="What was it for?" placeholder="e.g. Shoot at Acme Corp" value={purpose} onChange={(e) => setPurpose(e.currentTarget.value)} />
        )}
        <NumberInput
          label={needMiles ? 'Miles (no location was recorded)' : 'Miles (optional — leave empty and the laptop works it out)'}
          value={miles}
          onChange={setMiles}
          min={0}
          max={1999}
          decimalScale={1}
          inputMode="decimal"
        />
        <Button
          size="lg"
          disabled={needMiles && miles === ''}
          onClick={() => onSave({ ...drive, classification: cls, purpose: cls === 'business' ? purpose.trim() : '', miles: miles === '' ? undefined : Number(miles) })}
        >
          Save drive
        </Button>
        <Anchor component="button" size="sm" c="dimmed" onClick={onCancel}>
          Back
        </Anchor>
      </Stack>
    </Paper>
  );
}

function Pair({ onDone }: { onDone: () => void }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function pair() {
    setBusy(true);
    setError(null);
    try {
      const res = await call<{ error?: string }>('POST', '/api/phone/pair', { passcode, label: navigator.userAgent.includes('iPad') ? 'iPad' : 'iPhone' });
      if (res.ok) onDone();
      else setError(res.data?.error ?? 'Could not pair');
    } catch {
      setError("Can't reach the laptop. Is it on, with the app open, on the same Wi-Fi?");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Paper withBorder p="lg" radius="lg" mb="md">
      <Stack gap="sm">
        <Group gap={6}>
          <IconLock size={18} />
          <Text fw={600}>Connect this phone</Text>
        </Group>
        <Text size="sm">Enter the passcode you chose on the laptop (Settings → Phone & home Wi-Fi). You only do this once.</Text>
        <PasswordInput label="Passcode" value={passcode} onChange={(e) => setPasscode(e.currentTarget.value)} error={error} />
        <Button onClick={() => void pair()} loading={busy} disabled={passcode.length < 6}>
          Connect
        </Button>
      </Stack>
    </Paper>
  );
}
