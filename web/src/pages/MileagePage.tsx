import {
  ActionIcon,
  Alert,
  Autocomplete,
  Badge,
  Button,
  Checkbox,
  Group,
  Modal,
  NumberInput,
  Paper,
  PasswordInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconAlertTriangle, IconFileImport, IconMapPin, IconPlus, IconRoute, IconTrash } from '@tabler/icons-react';
import { useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { Money, PageHeader } from '../components/bits';
import { ClientSelect } from '../components/PartySelects';
import { plural, shortDate, toIso } from '../format';
import { notifyError, showUndoToast, useRefreshAll } from '../hooks';

export type DriveClass = 'business' | 'personal' | 'commute';

export interface Drive {
  id: number;
  date: string;
  startTime: string | null;
  endTime: string | null;
  fromPlaceId: number | null;
  toPlaceId: number | null;
  from: string | null;
  to: string | null;
  start: { lat: number; lng: number } | null;
  end: { lat: number; lng: number } | null;
  miles: number;
  classification: DriveClass | null;
  status: 'unreviewed' | 'reviewed';
  reviewReason: string | null;
  purpose: string | null;
  tripId: number | null;
  clientId: number | null;
  notes: string | null;
}

interface Place {
  id: number;
  name: string;
  kind: 'home' | 'office' | 'client' | 'other';
  defaultClassification: DriveClass | null;
  defaultPurpose: string | null;
  clientId: number | null;
  radiusM: number;
  driveCount: number;
}

interface Summary {
  year: number;
  businessMiles: number;
  personalMiles: number;
  commuteMiles: number;
  deductionCents: number;
  unreviewed: number;
  needsCheck: number;
}

interface MileageSettings {
  hasKey: boolean;
  monthlyCap: number;
  usedThisMonth: number;
  homeOfficePrincipal: boolean;
}

const CLASS_OPTIONS = [
  { value: 'business', label: 'Business' },
  { value: 'personal', label: 'Personal' },
  { value: 'commute', label: 'Commute' },
];
const KIND_LABEL = { home: 'Home', office: 'Regular office', client: 'Client / job site', other: 'Other' };

/** The clock time where the drive happened (timestamps carry their own UTC offset). */
const time = (iso: string | null) => {
  if (!iso) return '';
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  if (m && /[+-]\d{2}:?\d{2}$/.test(iso)) {
    const h = Number(m[1]);
    return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
  }
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};

export function useDriveReviewCount() {
  return useQuery({ queryKey: ['drives', 'review-count'], queryFn: () => api.get<{ count: number }>('/api/drives/review-count') });
}

function useUndoDrive() {
  const refresh = useRefreshAll();
  return (undoId: number) =>
    api
      .post(`/api/drives/undo/${undoId}`)
      .then(() => {
        refresh();
        notifications.show({ color: 'gray', message: 'Undone' });
      })
      .catch(notifyError);
}

export function MileagePage() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const [view, setView] = useState('review');
  const [tab, setTab] = useState<string | null>('drives');
  const [adding, setAdding] = useState(false);
  const [naming, setNaming] = useState<{ drive: Drive; end: 'start' | 'end' } | null>(null);

  const summary = useQuery({ queryKey: ['mileage', 'summary', year], queryFn: () => api.get<Summary>(`/api/mileage/summary?year=${year}`) });
  const settings = useQuery({ queryKey: ['mileage', 'settings'], queryFn: () => api.get<MileageSettings>('/api/mileage/settings') });
  const filter =
    view === 'review' ? 'status=unreviewed' : view === 'all' ? '' : `classification=${view}&status=reviewed`;
  const drives = useQuery({
    queryKey: ['drives', year, view],
    queryFn: () => api.get<Drive[]>(`/api/drives?from=${year}-01-01&to=${year}-12-31&${filter}`),
  });

  const s = summary.data;
  return (
    <>
      <PageHeader
        title="Mileage"
        description="Business drives at the IRS standard rate. Drives come from your Google Maps Timeline, the phone's Start/End drive buttons, or typed in here."
        right={
          <Group gap="xs">
            <Select w={100} data={[thisYear - 1, thisYear, thisYear + 1].map(String)} value={year} onChange={(v) => v && setYear(v)} aria-label="Year" />
            <TimelineImport />
            <Button leftSection={<IconPlus size={16} />} onClick={() => setAdding(true)}>
              Add a drive
            </Button>
          </Group>
        }
      />
      <SimpleGrid cols={{ base: 2, md: 4 }} mb="md">
        <Stat label="Business miles" value={s ? s.businessMiles.toLocaleString() : '…'} />
        <Stat label="Deduction (standard rate)" value={s ? <Money cents={s.deductionCents} fz="xl" fw={700} /> : '…'} hint="Goes to Schedule C line 9" />
        <Stat label="Commute / personal miles" value={s ? `${s.commuteMiles.toLocaleString()} / ${s.personalMiles.toLocaleString()}` : '…'} hint="Not deductible" />
        <Stat label="Drives to review" value={s ? String(s.unreviewed) : '…'} hint={s?.needsCheck ? `${s.needsCheck} with miles to check` : 'Only reviewed drives count'} />
      </SimpleGrid>

      <Tabs value={tab} onChange={setTab}>
        <Tabs.List mb="sm">
          <Tabs.Tab value="drives">Drives</Tabs.Tab>
          <Tabs.Tab value="places">Saved places</Tabs.Tab>
          <Tabs.Tab value="settings">Route lookup & rules</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="drives">
          <SegmentedControl
            mb="sm"
            value={view}
            onChange={setView}
            data={[
              { value: 'review', label: `To review${s?.unreviewed ? ` (${s.unreviewed})` : ''}` },
              { value: 'business', label: 'Business' },
              { value: 'commute', label: 'Commute' },
              { value: 'personal', label: 'Personal' },
              { value: 'all', label: 'All' },
            ]}
          />
          <DriveTable drives={drives.data ?? []} canLookup={!!settings.data?.hasKey} onName={(drive, end) => setNaming({ drive, end })} reviewMode={view === 'review'} />
        </Tabs.Panel>
        <Tabs.Panel value="places">
          <PlacesList />
        </Tabs.Panel>
        <Tabs.Panel value="settings">{settings.data && <MileageSettingsCard s={settings.data} />}</Tabs.Panel>
      </Tabs>
      {adding && <AddDrive canLookup={!!settings.data?.hasKey} onClose={() => setAdding(false)} />}
      {naming && <NamePlace drive={naming.drive} end={naming.end} onClose={() => setNaming(null)} />}
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <Paper withBorder p="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {typeof value === 'string' ? (
        <Text fz="xl" fw={700}>
          {value}
        </Text>
      ) : (
        value
      )}
      {hint && (
        <Text size="xs" c="dimmed">
          {hint}
        </Text>
      )}
    </Paper>
  );
}

function TimelineImport() {
  const ref = useRef<HTMLInputElement>(null);
  const refresh = useRefreshAll();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ added: number; duplicates: number; flagged: number; importId: number | null } | null>(null);
  const undo = useMutation({
    mutationFn: (id: number) => api.del(`/api/drive-imports/${id}`),
    onSuccess: () => {
      refresh();
      setResult(null);
    },
  });
  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const content = await file.text();
      const r = await api.post<{ added: number; duplicates: number; flagged: number; importId: number | null }>('/api/drives/import-timeline', {
        fileName: file.name,
        content,
      });
      setResult(r);
      refresh();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button variant="light" leftSection={<IconFileImport size={16} />} loading={busy} onClick={() => ref.current?.click()}>
        Import Timeline
      </Button>
      <input ref={ref} type="file" accept=".json,application/json" hidden data-testid="timeline-input" onChange={(e) => { void onFile(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
      <Modal opened={!!result} onClose={() => setResult(null)} title="Timeline imported">
        {result && (
          <Stack gap="xs">
            <Text size="sm">
              {plural(result.added, 'new drive')} added{result.duplicates ? `, ${plural(result.duplicates, 'drive')} already here (skipped)` : ''}.
              {result.flagged ? ` ${plural(result.flagged, 'drive')} with a distance that looks wrong — check those first.` : ''}
            </Text>
            <Text size="xs" c="dimmed">
              New drives wait under “To review”. Name the places you visit often (Home, clients) and the app fills in business/personal for you.
              On iPhone: Google Maps → your picture → Your Timeline → ⋯ → Location & privacy settings → Export Timeline data.
            </Text>
            <Group justify="flex-end">
              {result.importId && (
                <Button variant="subtle" color="red" onClick={() => undo.mutate(result.importId!)}>
                  Undo this import
                </Button>
              )}
              <Button onClick={() => setResult(null)}>OK</Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  );
}

function DriveTable({ drives, canLookup, onName, reviewMode }: { drives: Drive[]; canLookup: boolean; onName: (d: Drive, end: 'start' | 'end') => void; reviewMode: boolean }) {
  const refresh = useRefreshAll();
  const undo = useUndoDrive();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: number; body: Record<string, unknown> }) => api.patch<{ undoId: number }>(`/api/drives/${id}`, body),
    onSuccess: (r) => {
      refresh();
      showUndoToast('Drive saved', r.undoId, (id) => void undo(id));
    },
    onError: notifyError,
  });
  const bulk = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<{ updated: number; skipped: number; undoId: number }>('/api/drives/bulk', { ids: [...selected], ...body }),
    onSuccess: (r) => {
      refresh();
      setSelected(new Set());
      showUndoToast(`${plural(r.updated, 'drive')} updated${r.skipped ? ` · ${r.skipped} need a closer look first` : ''}`, r.undoId, (id) => void undo(id));
    },
    onError: notifyError,
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del<{ undoId: number }>(`/api/drives/${id}`),
    onSuccess: (r) => {
      refresh();
      showUndoToast('Drive deleted', r.undoId, (id) => void undo(id));
    },
    onError: notifyError,
  });
  const recalc = useMutation({
    mutationFn: (id: number) => api.post<{ undoId: number; previousMiles: number; drive: Drive }>(`/api/drives/${id}/recalculate`),
    onSuccess: (r) => {
      refresh();
      showUndoToast(`Google route: ${r.drive.miles} miles (was ${r.previousMiles})`, r.undoId, (id) => void undo(id));
    },
    onError: notifyError,
  });

  const days = useMemo(() => {
    const m = new Map<string, Drive[]>();
    for (const d of drives) m.set(d.date, [...(m.get(d.date) ?? []), d]);
    return [...m.entries()];
  }, [drives]);
  const toggle = (id: number) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  if (drives.length === 0) {
    return (
      <Paper withBorder p="xl">
        <Text c="dimmed" ta="center" size="sm">
          {reviewMode ? 'Nothing to review. Import a Timeline file, log drives on your phone, or add one by hand.' : 'No drives here for this year.'}
        </Text>
      </Paper>
    );
  }
  return (
    <Stack gap="xs">
      {selected.size > 0 && (
        <Paper withBorder p="xs" className="bulk-bar">
          <Group gap="xs">
            <Text size="sm" fw={500}>
              {selected.size} selected
            </Text>
            <Button size="xs" onClick={() => bulk.mutate({ approve: true })}>
              Approve as shown
            </Button>
            <Button size="xs" variant="light" onClick={() => bulk.mutate({ classification: 'business' })}>
              Business
            </Button>
            <Button size="xs" variant="light" color="gray" onClick={() => bulk.mutate({ classification: 'personal' })}>
              Personal
            </Button>
            <Button size="xs" variant="light" color="grape" onClick={() => bulk.mutate({ classification: 'commute' })}>
              Commute
            </Button>
            <Button size="xs" variant="subtle" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </Group>
        </Paper>
      )}
      <Paper withBorder>
        <Table.ScrollContainer minWidth={860}>
          <Table verticalSpacing={6} fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={32}>
                  <Checkbox
                    aria-label="Select all drives"
                    checked={selected.size === drives.length}
                    indeterminate={selected.size > 0 && selected.size < drives.length}
                    onChange={() => setSelected(selected.size === drives.length ? new Set() : new Set(drives.map((d) => d.id)))}
                  />
                </Table.Th>
                <Table.Th>Drive</Table.Th>
                <Table.Th w={110}>Miles</Table.Th>
                <Table.Th w={260}>Type</Table.Th>
                <Table.Th>Business purpose</Table.Th>
                <Table.Th w={70} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {days.map(([day, list]) => [
                <Table.Tr key={day} bg="var(--mantine-color-gray-light)">
                  <Table.Td colSpan={6}>
                    <Text size="xs" fw={700}>
                      {new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}
                    </Text>
                  </Table.Td>
                </Table.Tr>,
                ...list.map((d) => (
                  <Table.Tr key={d.id} data-testid={`drive-${d.id}`}>
                    <Table.Td>
                      <Checkbox aria-label={`Select drive ${d.id}`} checked={selected.has(d.id)} onChange={() => toggle(d.id)} />
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} wrap="nowrap">
                        <PlaceLabel name={d.from} known={!!d.fromPlaceId} canName={!!d.start} onName={() => onName(d, 'start')} />
                        <Text c="dimmed">→</Text>
                        <PlaceLabel name={d.to} known={!!d.toPlaceId} canName={!!d.end} onName={() => onName(d, 'end')} />
                      </Group>
                      <Text size="xs" c="dimmed">
                        {d.startTime ? `${time(d.startTime)}–${time(d.endTime)}` : d.notes ?? ''}
                      </Text>
                      {d.reviewReason && (
                        <Badge mt={2} size="xs" color="orange" variant="light" leftSection={<IconAlertTriangle size={10} />}>
                          {d.reviewReason}
                        </Badge>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={2} wrap="nowrap">
                        <NumberInput
                          key={`${d.id}-${d.miles}`}
                          size="xs"
                          w={74}
                          min={0}
                          max={1999}
                          decimalScale={1}
                          hideControls
                          aria-label={`Miles for drive ${d.id}`}
                          defaultValue={d.miles}
                          onBlur={(e) => {
                            const v = Number(e.currentTarget.value);
                            if (Number.isFinite(v) && v !== d.miles) patch.mutate({ id: d.id, body: { miles: v } });
                          }}
                        />
                        {canLookup && (d.start || d.fromPlaceId || d.from) && (
                          <Tooltip label="Recalculate with Google (driving route)">
                            <ActionIcon variant="subtle" size="sm" aria-label="Recalculate with Google" loading={recalc.isPending && recalc.variables === d.id} onClick={() => recalc.mutate(d.id)}>
                              <IconRoute size={14} />
                            </ActionIcon>
                          </Tooltip>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <SegmentedControl
                        size="xs"
                        data={CLASS_OPTIONS}
                        value={d.classification ?? ''}
                        color={d.status === 'reviewed' ? 'blue' : 'gray'}
                        onChange={(v) => patch.mutate({ id: d.id, body: { classification: v } })}
                        aria-label={`Type of drive ${d.id}`}
                      />
                      {d.status === 'unreviewed' && d.classification && !d.reviewReason && (
                        <Button size="compact-xs" variant="subtle" ml={4} onClick={() => patch.mutate({ id: d.id, body: { status: 'reviewed' } })}>
                          OK
                        </Button>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <TextInput
                        key={`${d.id}-${d.purpose}`}
                        size="xs"
                        placeholder={d.classification === 'business' ? 'e.g. Client meeting at Acme' : ''}
                        defaultValue={d.purpose ?? ''}
                        aria-label={`Purpose for drive ${d.id}`}
                        error={d.classification === 'business' && d.status === 'reviewed' && !d.purpose ? 'Add a purpose' : undefined}
                        onBlur={(e) => {
                          const v = e.currentTarget.value.trim();
                          if (v !== (d.purpose ?? '')) patch.mutate({ id: d.id, body: { purpose: v, status: d.status } });
                        }}
                      />
                    </Table.Td>
                    <Table.Td>
                      <ActionIcon variant="subtle" color="red" aria-label="Delete drive" onClick={() => remove.mutate(d.id)}>
                        <IconTrash size={14} />
                      </ActionIcon>
                    </Table.Td>
                  </Table.Tr>
                )),
              ])}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Paper>
    </Stack>
  );
}

function PlaceLabel({ name, known, canName, onName }: { name: string | null; known: boolean; canName: boolean; onName: () => void }) {
  if (known) return <Text fw={500} size="sm">{name}</Text>;
  return (
    <Group gap={2} wrap="nowrap">
      <Text size="sm" c={name ? undefined : 'dimmed'}>
        {name ?? 'Unnamed place'}
      </Text>
      {canName && (
        <Tooltip label="Name this place — future drives there are labeled automatically">
          <ActionIcon size="xs" variant="subtle" aria-label={`Name place ${name ?? ''}`.trim()} onClick={onName}>
            <IconMapPin size={12} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );
}

function PlaceFields({
  v,
  set,
}: {
  v: { name: string; kind: string; defaultClassification: string | null; defaultPurpose: string; clientId: number | null };
  set: (p: Partial<typeof v>) => void;
}) {
  return (
    <>
      <TextInput label="Name" value={v.name} onChange={(e) => set({ name: e.currentTarget.value })} data-autofocus required />
      <Select label="What is it?" data={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))} value={v.kind} onChange={(k) => set({ kind: k ?? 'other' })} />
      {v.kind === 'client' && <ClientSelect value={v.clientId} onChange={(id) => set({ clientId: id })} label="Client (optional)" />}
      <Select
        label="Drives to or from here are…"
        description="Leave empty to decide each time. Home ↔ regular office follows the rule in Route lookup & rules."
        clearable
        data={CLASS_OPTIONS}
        value={v.defaultClassification}
        onChange={(c) => set({ defaultClassification: c })}
      />
      <TextInput label="Usual business purpose" placeholder="e.g. Client site visit" value={v.defaultPurpose} onChange={(e) => set({ defaultPurpose: e.currentTarget.value })} />
    </>
  );
}

function NamePlace({ drive, end, onClose }: { drive: Drive; end: 'start' | 'end'; onClose: () => void }) {
  const refresh = useRefreshAll();
  const [v, setV] = useState({ name: (end === 'start' ? drive.from : drive.to) ?? '', kind: 'other', defaultClassification: null as string | null, defaultPurpose: '', clientId: null as number | null });
  const save = useMutation({
    mutationFn: () => api.post<{ rematched: number }>('/api/places', { driveId: drive.id, end, ...v }),
    onSuccess: (r) => {
      refresh();
      notifications.show({ color: 'teal', message: `Saved “${v.name}”. ${plural(r.rematched, 'drive')} updated.` });
      onClose();
    },
    onError: notifyError,
  });
  return (
    <Modal opened onClose={onClose} title="Name this place">
      <Stack gap="xs">
        <Text size="xs" c="dimmed">
          Drives that start or end within about 150 m of this spot will use this name from now on, including ones already imported.
        </Text>
        <PlaceFields v={v} set={(p) => setV((cur) => ({ ...cur, ...p }))} />
        <Group justify="flex-end">
          <Button onClick={() => save.mutate()} disabled={!v.name.trim()} loading={save.isPending}>
            Save place
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function PlacesList() {
  const refresh = useRefreshAll();
  const places = useQuery({ queryKey: ['places'], queryFn: () => api.get<Place[]>('/api/places') });
  const [editing, setEditing] = useState<Place | null>(null);
  const remove = useMutation({ mutationFn: (id: number) => api.del(`/api/places/${id}`), onSuccess: refresh, onError: notifyError });
  return (
    <Paper withBorder>
      <Table fz="sm" verticalSpacing={6}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Place</Table.Th>
            <Table.Th>Kind</Table.Th>
            <Table.Th>Drives here are</Table.Th>
            <Table.Th ta="right">Drives</Table.Th>
            <Table.Th w={90} />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {(places.data ?? []).map((p) => (
            <Table.Tr key={p.id}>
              <Table.Td fw={500}>{p.name}</Table.Td>
              <Table.Td>{KIND_LABEL[p.kind]}</Table.Td>
              <Table.Td>
                {p.defaultClassification ?? <Text span c="dimmed" size="sm">decide each time</Text>}
                {p.defaultPurpose ? ` — ${p.defaultPurpose}` : ''}
              </Table.Td>
              <Table.Td ta="right">{p.driveCount}</Table.Td>
              <Table.Td>
                <Group gap={2} justify="flex-end">
                  <Button size="compact-xs" variant="subtle" onClick={() => setEditing(p)}>
                    Edit
                  </Button>
                  <ActionIcon variant="subtle" color="red" aria-label="Delete place" onClick={() => remove.mutate(p.id)}>
                    <IconTrash size={14} />
                  </ActionIcon>
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
          {places.data?.length === 0 && (
            <Table.Tr>
              <Table.Td colSpan={5}>
                <Text c="dimmed" ta="center" size="sm" py="md">
                  No saved places yet. In the drive list, click the pin next to “Unnamed place” to name it.
                </Text>
              </Table.Td>
            </Table.Tr>
          )}
        </Table.Tbody>
      </Table>
      {editing && <EditPlace place={editing} onClose={() => setEditing(null)} />}
    </Paper>
  );
}

function EditPlace({ place, onClose }: { place: Place; onClose: () => void }) {
  const refresh = useRefreshAll();
  const [v, setV] = useState({ name: place.name, kind: place.kind as string, defaultClassification: place.defaultClassification as string | null, defaultPurpose: place.defaultPurpose ?? '', clientId: place.clientId });
  const save = useMutation({
    mutationFn: () => api.patch(`/api/places/${place.id}`, v),
    onSuccess: () => {
      refresh();
      onClose();
    },
    onError: notifyError,
  });
  return (
    <Modal opened onClose={onClose} title={`Edit ${place.name}`}>
      <Stack gap="xs">
        <PlaceFields v={v} set={(p) => setV((cur) => ({ ...cur, ...p }))} />
        <Group justify="flex-end">
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Save
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function AddDrive({ canLookup, onClose }: { canLookup: boolean; onClose: () => void }) {
  const refresh = useRefreshAll();
  const places = useQuery({ queryKey: ['places'], queryFn: () => api.get<Place[]>('/api/places') });
  const placeByName = new Map((places.data ?? []).map((p) => [p.name.toLowerCase(), p.id]));
  const [date, setDate] = useState<string | null>(toIso(new Date()) ?? null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [miles, setMiles] = useState<number | string>('');
  const [roundTrip, setRoundTrip] = useState(false);
  const [cls, setCls] = useState<DriveClass>('business');
  const [purpose, setPurpose] = useState('');
  /** A saved place's name becomes its id; anything else is an address/name typed in. */
  const end = (v: string) => {
    const id = placeByName.get(v.trim().toLowerCase());
    return id ? { placeId: id, text: undefined } : { placeId: undefined, text: v.trim() };
  };
  const lookup = useMutation({
    mutationFn: () => {
      const f = end(from);
      const t = end(to);
      return api.post<{ miles: number; usedThisMonth: number; monthlyCap: number }>('/api/mileage/route', {
        fromPlaceId: f.placeId, from: f.text, toPlaceId: t.placeId, to: t.text,
      });
    },
    onSuccess: (r) => {
      setMiles(r.miles);
      notifications.show({ color: 'gray', message: `Google: ${r.miles} miles one way (${r.usedThisMonth} of ${r.monthlyCap} lookups used this month)` });
    },
    onError: notifyError,
  });
  const save = useMutation({
    mutationFn: () => {
      const f = end(from);
      const t = end(to);
      return api.post('/api/drives', {
        date, fromPlaceId: f.placeId, from: f.text, toPlaceId: t.placeId, to: t.text,
        miles: Number(miles), roundTrip, classification: cls, purpose,
      });
    },
    onSuccess: () => {
      refresh();
      onClose();
    },
    onError: notifyError,
  });
  const names = (places.data ?? []).map((p) => p.name);
  return (
    <Modal opened onClose={onClose} title="Add a drive">
      <Stack gap="xs">
        <DateInput label="Date" value={date} onChange={(d) => setDate(d ? toIso(d) ?? null : null)} valueFormat="MMM D, YYYY" />
        <Autocomplete label="From" placeholder="Saved place or address" data={names} value={from} onChange={setFrom} />
        <Autocomplete label="To" placeholder="Saved place or address" data={names} value={to} onChange={setTo} />
        <Group align="flex-end" gap="xs">
          <NumberInput label="Miles (one way)" value={miles} onChange={setMiles} min={0} max={1999} decimalScale={1} w={140} />
          {canLookup && (
            <Button variant="light" leftSection={<IconRoute size={14} />} disabled={!from || !to} loading={lookup.isPending} onClick={() => lookup.mutate()}>
              Look up with Google
            </Button>
          )}
        </Group>
        <Switch label="Round trip (counts the miles twice)" checked={roundTrip} onChange={(e) => setRoundTrip(e.currentTarget.checked)} />
        <SegmentedControl data={CLASS_OPTIONS} value={cls} onChange={(v) => setCls(v as DriveClass)} />
        <TextInput label="Business purpose" placeholder="e.g. Deliver prints to Acme Corp" value={purpose} onChange={(e) => setPurpose(e.currentTarget.value)} required={cls === 'business'} />
        <Group justify="flex-end">
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!date || !from || !to || miles === ''}>
            Save drive
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function MileageSettingsCard({ s }: { s: MileageSettings }) {
  const qc = useQueryClient();
  const refresh = useRefreshAll();
  const [key, setKey] = useState('');
  const [cap, setCap] = useState<number | string>(s.monthlyCap);
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.put<MileageSettings>('/api/mileage/settings', body),
    onSuccess: (r) => {
      qc.setQueryData(['mileage', 'settings'], r);
      refresh();
      setKey('');
      notifications.show({ color: 'teal', message: 'Saved' });
    },
    onError: notifyError,
  });
  return (
    <SimpleGrid cols={{ base: 1, md: 2 }}>
      <Paper withBorder p="md">
        <Title order={5} mb={4}>
          Google route lookup (optional)
        </Title>
        <Text size="sm" mb="xs">
          With your own Google Maps key, “Recalculate with Google” and “Look up with Google” use real driving distances. Only the two ends of the
          drive are sent to Google — never your bank data. Google gives about 10,000 free route lookups a month; the limit below keeps you far
          under that, so it stays free.
        </Text>
        <Stack gap="xs">
          <Text size="sm">
            Key: {s.hasKey ? <Badge color="teal" variant="light">saved</Badge> : <Badge color="gray" variant="light">none</Badge>} · used{' '}
            {s.usedThisMonth} of {s.monthlyCap} this month
          </Text>
          <PasswordInput label={s.hasKey ? 'Replace key' : 'Google Maps API key'} placeholder="AIza…" value={key} onChange={(e) => setKey(e.currentTarget.value)} />
          <NumberInput label="Most lookups per month" value={cap} onChange={setCap} min={0} max={10000} w={200} />
          <Group>
            <Button size="xs" onClick={() => save.mutate({ ...(key ? { googleApiKey: key } : {}), monthlyCap: Number(cap) })}>
              Save
            </Button>
            {s.hasKey && (
              <Button size="xs" variant="subtle" color="red" onClick={() => save.mutate({ googleApiKey: '' })}>
                Remove key
              </Button>
            )}
          </Group>
          <Alert color="gray" p="xs">
            <Text size="xs">
              Getting a key: console.cloud.google.com → create a project → enable “Routes API” → Credentials → Create API key → restrict it to the
              Routes API. Google asks for a card on file but doesn't charge within the free allowance.
            </Text>
          </Alert>
        </Stack>
      </Paper>
      <Paper withBorder p="md">
        <Title order={5} mb={4}>
          Home office and commuting
        </Title>
        <Switch
          checked={s.homeOfficePrincipal}
          onChange={(e) => save.mutate({ homeOfficePrincipal: e.currentTarget.checked })}
          label="My home office is my main place of business"
          description="Then drives from home to a client or your other work locations are business. If off, home ↔ your regular office is commuting (not deductible)."
        />
      </Paper>
    </SimpleGrid>
  );
}
