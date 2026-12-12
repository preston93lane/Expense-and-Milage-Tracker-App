import { Alert, Badge, Button, Checkbox, Group, Modal, Select, Stack, Table, Tabs, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { Money } from './bits';
import { useCategoryOptions } from './CategorySelect';
import { shortDate } from '../format';
import { notifyError, useRefreshAll } from '../hooks';

interface Suggestion {
  merchant: string;
  classification: 'business' | 'personal' | 'transfer';
  categoryId: number | null;
  count: number;
  total: number;
  amountCents: number;
  lastDate: string;
  label: string;
}

interface ParsedLine {
  line: number;
  text: string;
  op: 'contains' | 'equals' | 'starts_with';
  categoryLabel: string;
  classification: 'business' | 'personal' | 'transfer' | null;
  categoryId: number | null;
  error?: string;
}

interface Row {
  key: string;
  field: 'merchant' | 'description';
  op: 'contains' | 'equals' | 'starts_with';
  value: string;
  /** "personal", "transfer" or a category id as text. */
  choice: string | null;
  checked: boolean;
}

const OP_LABEL = { contains: 'contains', equals: 'is', starts_with: 'starts with' } as const;

function choiceOf(classification: string | null, categoryId: number | null): string | null {
  if (classification === 'personal' || classification === 'transfer') return classification;
  return categoryId ? String(categoryId) : null;
}

function toRule(r: Row) {
  const special = r.choice === 'personal' || r.choice === 'transfer';
  return {
    field: r.field,
    op: r.op,
    value: r.value,
    classification: special ? r.choice : 'business',
    categoryId: special ? null : Number(r.choice),
  };
}

function useChoiceOptions() {
  const cats = useCategoryOptions();
  return useMemo(
    () => [
      { group: 'Not business', items: [{ value: 'personal', label: 'Personal' }, { value: 'transfer', label: 'Transfer (moving your own money)' }] },
      ...cats,
    ],
    [cats],
  );
}

/** Rules table with a checkbox and a category picker per row. */
function RuleRows({ rows, setRows, extra }: { rows: Row[]; setRows: (r: Row[]) => void; extra?: (r: Row) => React.ReactNode }) {
  const options = useChoiceOptions();
  const set = (key: string, patch: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const allChecked = rows.length > 0 && rows.every((r) => r.checked);
  return (
    <Table.ScrollContainer minWidth={560} mah={380}>
      <Table fz="sm" verticalSpacing={4} stickyHeader>
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={36}>
              <Checkbox aria-label="Select all" checked={allChecked} onChange={() => setRows(rows.map((r) => ({ ...r, checked: !allChecked })))} />
            </Table.Th>
            <Table.Th>When the bank text…</Table.Th>
            <Table.Th w={260}>…put it in</Table.Th>
            {extra && <Table.Th>Based on</Table.Th>}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => (
            <Table.Tr key={r.key}>
              <Table.Td>
                <Checkbox aria-label={`Use ${r.value}`} checked={r.checked} onChange={(e) => set(r.key, { checked: e.currentTarget.checked })} />
              </Table.Td>
              <Table.Td>
                <Text size="sm">
                  <Text span c="dimmed" size="xs">
                    {r.field === 'merchant' ? 'merchant' : 'description'} {OP_LABEL[r.op]}{' '}
                  </Text>
                  <b>{r.value}</b>
                </Text>
              </Table.Td>
              <Table.Td>
                <Select
                  size="xs"
                  searchable
                  placeholder="Pick a category"
                  aria-label={`Category for ${r.value}`}
                  data={options}
                  value={r.choice}
                  error={r.checked && !r.choice}
                  onChange={(v) => set(r.key, { choice: v, checked: v ? true : r.checked })}
                  comboboxProps={{ withinPortal: true }}
                />
              </Table.Td>
              {extra && <Table.Td>{extra(r)}</Table.Td>}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

/**
 * "Bring rules over" — QuickBooks Self-Employed has no rules export, so this
 * builds rules two ways: from how you already categorized things (an imported
 * QuickBooks history counts), or from a list you type or paste.
 */
export function BringRulesOver({ onClose }: { onClose: () => void }) {
  const refresh = useRefreshAll();
  const [tab, setTab] = useState<string | null>('history');
  const { data: suggestions, isLoading } = useQuery({
    queryKey: ['rules', 'suggestions'],
    queryFn: () => api.get<Suggestion[]>('/api/rules/suggestions'),
  });
  const [historyRows, setHistoryRows] = useState<Row[]>([]);
  const byMerchant = useMemo(() => new Map((suggestions ?? []).map((s) => [s.merchant, s])), [suggestions]);
  useEffect(() => {
    setHistoryRows(
      (suggestions ?? []).map((s) => ({
        key: s.merchant, field: 'merchant', op: 'equals', value: s.merchant,
        choice: choiceOf(s.classification, s.categoryId), checked: true,
      })),
    );
  }, [suggestions]);

  const [text, setText] = useState('');
  const [listRows, setListRows] = useState<Row[]>([]);
  const [problems, setProblems] = useState<ParsedLine[]>([]);
  const parse = useMutation({
    mutationFn: () => api.post<ParsedLine[]>('/api/rules/parse-list', { text }),
    onSuccess: (lines) => {
      setListRows(
        lines
          .filter((l) => l.text.length >= 2 && !/text -> category/.test(l.error ?? ''))
          .map((l) => ({
            key: `${l.line}`, field: 'description', op: l.op, value: l.text,
            choice: choiceOf(l.classification, l.categoryId), checked: !l.error,
          })),
      );
      setProblems(lines.filter((l) => l.error));
    },
    onError: notifyError,
  });

  const create = useMutation({
    mutationFn: (rows: Row[]) => api.post<{ created: number; skipped: number; applied: number }>('/api/rules/bulk', { rules: rows.map(toRule) }),
    onSuccess: (r) => {
      refresh();
      notifications.show({
        color: 'teal',
        message: `Created ${r.created} rule${r.created === 1 ? '' : 's'}${r.skipped ? ` (${r.skipped} already existed)` : ''}. ${r.applied} undecided transaction${r.applied === 1 ? '' : 's'} updated.`,
      });
      onClose();
    },
    onError: notifyError,
  });

  const rows = tab === 'history' ? historyRows : listRows;
  const chosen = rows.filter((r) => r.checked);
  const missing = chosen.filter((r) => !r.choice).length;

  return (
    <Modal opened onClose={onClose} title="Bring your QuickBooks rules over" size="xl">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          QuickBooks Self-Employed can't export its rules, so there are two ways to rebuild them here. Nothing is saved until you
          press Create.
        </Text>
        <Tabs value={tab} onChange={setTab}>
          <Tabs.List>
            <Tabs.Tab value="history">From how you already categorized</Tabs.Tab>
            <Tabs.Tab value="list">Type or paste a list</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="history" pt="sm">
            <Stack gap="xs">
              <Text size="sm">
                Merchants you've categorized the same way at least twice (including your imported QuickBooks history) and that no
                rule handles yet. Import your QuickBooks transactions on the Import page with “This file has my own categories” first
                for the best list.
              </Text>
              {isLoading ? null : historyRows.length === 0 ? (
                <Alert color="gray">No suggestions right now — every merchant you've categorized consistently already has a rule.</Alert>
              ) : (
                <RuleRows
                  rows={historyRows}
                  setRows={setHistoryRows}
                  extra={(r) => {
                    const s = byMerchant.get(r.value);
                    if (!s) return null;
                    return (
                      <Text size="xs" c="dimmed">
                        {s.count} of {s.total} times · <Money cents={-s.amountCents} /> · last {shortDate(s.lastDate)}
                      </Text>
                    );
                  }}
                />
              )}
            </Stack>
          </Tabs.Panel>
          <Tabs.Panel value="list" pt="sm">
            <Stack gap="xs">
              <Text size="sm">
                One rule per line: the text to look for, an arrow, then the category. You can copy them from QuickBooks
                (Transactions → Rules) or paste two columns from a spreadsheet. Use “Personal” or “Transfer” for non-business.
              </Text>
              <Textarea
                aria-label="Rule list"
                autosize
                minRows={4}
                maxRows={10}
                placeholder={'Delta -> Airfare\nAdobe -> Software\nUber -> Travel\nNetflix -> Personal'}
                value={text}
                onChange={(e) => setText(e.currentTarget.value)}
              />
              <Group>
                <Button variant="light" onClick={() => parse.mutate()} disabled={!text.trim()} loading={parse.isPending}>
                  Read my list
                </Button>
              </Group>
              {problems.length > 0 && (
                <Alert color="yellow" title={`${problems.length} line${problems.length === 1 ? '' : 's'} need a look`}>
                  {problems.map((p) => (
                    <Text size="xs" key={p.line}>
                      Line {p.line}: {p.error}
                    </Text>
                  ))}
                </Alert>
              )}
              {listRows.length > 0 && <RuleRows rows={listRows} setRows={setListRows} />}
            </Stack>
          </Tabs.Panel>
        </Tabs>
        <Group justify="space-between">
          <Text size="sm" c={missing ? 'red' : 'dimmed'}>
            {missing ? `Pick a category for ${missing} selected rule${missing === 1 ? '' : 's'}` : (
              <>
                <Badge variant="light" mr={6}>{chosen.length}</Badge>selected
              </>
            )}
          </Text>
          <Group>
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={chosen.length === 0 || missing > 0} loading={create.isPending} onClick={() => create.mutate(chosen)}>
              Create {chosen.length} rule{chosen.length === 1 ? '' : 's'}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
