import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Card, Table, Td, Th } from '@/components/ui';
import type { RecruitmentDirection } from '@/db/enums';
import { cn } from '@/lib/cn';
import { formatDate, formatDateTime } from '@/lib/dates';
import { STAGES } from '@/lib/stages';
import type { ActivityItem, ControlCounts, PanelTask, RecruitingCounts, SalesCounts, TeamRow } from './panel';
import { PANEL_PERIODS, type PanelPeriod } from './rules';

/** Query string of a list link: empty values are left out. */
export function listHref(path: string, params: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) query.set(k, v);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

type PanelState = { direction?: RecruitmentDirection; period: PanelPeriod; scope: 'mine' | 'all' };

function stateHref(state: PanelState): string {
  return listHref('/', {
    direction: state.direction,
    period: state.period === 'week' ? undefined : state.period,
    tasks: state.scope === 'all' ? 'all' : undefined,
  });
}

function Switch({ items }: { items: { key: string; label: string; href: string; active: boolean }[] }) {
  return (
    <div className="bg-surface inline-flex rounded-md border p-0.5 text-sm">
      {items.map((i) => (
        <Link
          key={i.key}
          href={i.href}
          aria-current={i.active ? 'true' : undefined}
          className={cn('rounded px-3 py-1', i.active ? 'bg-bg font-medium shadow-sm' : 'text-muted hover:text-fg')}
        >
          {i.label}
        </Link>
      ))}
    </div>
  );
}

/** Direction, period and «mine / whole team» switches; the state lives in the URL. */
export function PanelSwitches(state: PanelState) {
  const t = useTranslations('dashboard.panel');
  const directions = [undefined, 'local', 'foreign'] as const;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Switch
        items={directions.map((d) => ({
          key: d ?? 'all',
          label: t(`directions.${d ?? 'all'}`),
          href: stateHref({ ...state, direction: d }),
          active: state.direction === d,
        }))}
      />
      <Switch
        items={PANEL_PERIODS.map((p) => ({
          key: p,
          label: t(`periods.${p}`),
          href: stateHref({ ...state, period: p }),
          active: state.period === p,
        }))}
      />
      <Switch
        items={(['mine', 'all'] as const).map((s) => ({
          key: s,
          label: t(`scopes.${s}`),
          href: stateHref({ ...state, scope: s }),
          active: state.scope === s,
        }))}
      />
    </div>
  );
}

const TASKS_LIMIT = 30;

export function MyTasksBlock({ tasks, scope }: { tasks: PanelTask[]; scope: 'mine' | 'all' }) {
  const t = useTranslations('dashboard.panel');
  const shown = tasks.slice(0, TASKS_LIMIT);
  return (
    <Card
      title={t(scope === 'mine' ? 'tasks.titleMine' : 'tasks.titleAll')}
      actions={<span className="text-sm font-medium">{t('tasks.count', { count: tasks.length })}</span>}
    >
      {tasks.length === 0 ? (
        <p className="text-muted text-sm">{t('tasks.empty')}</p>
      ) : (
        <>
          <Table label={t('tasks.titleMine')}>
            <thead>
              <tr>
                <Th>{t('tasks.what')}</Th>
                <Th>{t('tasks.who')}</Th>
                <Th>{t('tasks.when')}</Th>
                <Th>{t('tasks.responsible')}</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((task, i) => (
                <tr key={`${task.kind}-${task.href}-${i}`} className="hover:bg-surface-hover">
                  <Td label={t('tasks.what')} className="whitespace-nowrap">
                    {t(`kinds.${task.kind}`)}
                  </Td>
                  <Td label={t('tasks.who')}>
                    <Link href={task.href} className="hover:text-accent font-medium">
                      {task.title}
                    </Link>
                    {task.detail && <span className="text-muted"> · {task.detail}</span>}
                  </Td>
                  <Td label={t('tasks.when')} className={cn('whitespace-nowrap', task.overdue && 'text-danger font-medium')}>
                    {task.date ? formatDate(task.date) : t('tasks.noDate')}
                    {task.time && ` ${task.time}`}
                    {task.overdue && ` · ${t('tasks.overdue')}`}
                  </Td>
                  <Td label={t('tasks.responsible')} className="text-muted">
                    {task.responsibleName ?? t('nobody')}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          {tasks.length > shown.length && (
            <p className="text-muted mt-2 text-sm">{t('tasks.more', { count: tasks.length - shown.length })}</p>
          )}
        </>
      )}
    </Card>
  );
}

/** One line of a counts block: the label and the number as a link to the list behind it. */
function CountRow({ label, value, href, tone }: { label: ReactNode; value: number; href: string; tone?: 'danger' }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-1">
      <span className="text-sm">{label}</span>
      <Link
        href={href}
        className={cn(
          'hover:text-accent text-lg font-semibold tabular-nums hover:underline',
          tone === 'danger' && value > 0 && 'text-danger',
        )}
      >
        {value}
      </Link>
    </li>
  );
}

export type PanelLinks = { direction?: RecruitmentDirection; from: string; to: string };

export function SalesBlock({ sales, links }: { sales: SalesCounts; links: PanelLinks }) {
  const t = useTranslations('dashboard.panel');
  const d = links.direction;
  const report = listHref('/reports', { tab: 'sales', from: links.from, to: links.to });
  return (
    <Card title={t('sales.title')}>
      <ul className="divide-y">
        <CountRow label={t('sales.newEmployers')} value={sales.newEmployers} href={listHref('/employers', { status: 'new', direction: d })} />
        <CountRow label={t('sales.contacted')} value={sales.contacted} href={report} />
        <CountRow label={t('sales.offersSent')} value={sales.offersSent} href={report} />
        <CountRow label={t('sales.waiting')} value={sales.waiting} href={listHref('/employers', { show: 'waiting', direction: d })} />
        <CountRow label={t('sales.interested')} value={sales.interested} href={listHref('/employers', { status: 'interested', direction: d })} />
        <CountRow label={t('sales.callback')} value={sales.callback} href={listHref('/employers', { status: 'callback', direction: d })} />
        <CountRow label={t('sales.prospect')} value={sales.prospect} href={listHref('/employers', { status: 'prospect', direction: d })} />
        <CountRow
          label={t('sales.vacanciesReceived')}
          value={sales.vacanciesReceived}
          href={listHref('/vacancies', { from: links.from, to: links.to, direction: d })}
        />
      </ul>
      <p className="text-muted mt-2 text-xs">{t('periodNote')}</p>
    </Card>
  );
}

export function RecruitingBlock({ recruiting, links }: { recruiting: RecruitingCounts; links: PanelLinks }) {
  const t = useTranslations('dashboard.panel');
  const ts = useTranslations('stages');
  const d = links.direction;
  return (
    <Card title={t('recruiting.title')}>
      <ul className="divide-y">
        <CountRow
          label={t('recruiting.newVacancies')}
          value={recruiting.newVacancies}
          href={listHref('/vacancies', { from: links.from, to: links.to, direction: d })}
        />
        <CountRow label={t('recruiting.notHanded')} value={recruiting.notHanded} href={listHref('/vacancies', { status: 'new', direction: d })} />
        <CountRow
          label={t('recruiting.noResponsible')}
          value={recruiting.noResponsible}
          href={listHref('/vacancies', { unassigned: '1', direction: d })}
          tone="danger"
        />
        <CountRow label={t('recruiting.inProgress')} value={recruiting.inProgress} href={listHref('/vacancies', { status: 'in_progress', direction: d })} />
        <CountRow label={t('recruiting.urgent')} value={recruiting.urgent} href={listHref('/vacancies', { urgent: '1', direction: d })} tone="danger" />
        <CountRow
          label={t('recruiting.waitingFeedback')}
          value={recruiting.waitingFeedback}
          href={listHref('/candidates', { pipeline: 'waiting', direction: d })}
        />
        <CountRow label={t('recruiting.ready')} value={recruiting.ready} href={listHref('/candidates', { pipeline: 'ready', direction: d })} />
      </ul>
      <h3 className="text-muted mt-3 mb-1 text-xs font-medium uppercase">{t('recruiting.byStage')}</h3>
      <ul className="divide-y">
        {STAGES.map((s) => (
          <CountRow key={s} label={ts(s)} value={recruiting.stages[s]} href={listHref('/candidates', { stage: s, direction: d })} />
        ))}
      </ul>
    </Card>
  );
}

export function ControlBlock({ control, links }: { control: ControlCounts; links: PanelLinks }) {
  const t = useTranslations('dashboard.panel');
  const d = links.direction;
  return (
    <Card title={t('control.title')}>
      <ul className="divide-y">
        <CountRow label={t('control.callClients')} value={control.callClients} href={listHref('/employers', { show: 'call', direction: d })} tone="danger" />
        <CountRow
          label={t('control.contactCandidates')}
          value={control.contactCandidates}
          href={listHref('/candidates', { followup: '1', direction: d })}
          tone="danger"
        />
        <CountRow label={t('control.staleVacancies')} value={control.staleVacancies} href="#stale" tone="danger" />
        <CountRow label={t('control.overdueTasks')} value={control.overdueTasks} href="/deadlines?source=manual" tone="danger" />
        <CountRow
          label={t('control.waitingAfterOffer')}
          value={control.waitingAfterOffer}
          href={listHref('/employers', { show: 'late', direction: d })}
          tone="danger"
        />
      </ul>
    </Card>
  );
}

const TEAM_COLUMNS = ['calls', 'offers', 'newClients', 'vacancies', 'candidates', 'hired', 'openVacancies', 'activeCandidates'] as const;

export function TeamBlock({ team, links }: { team: TeamRow[]; links: PanelLinks }) {
  const t = useTranslations('dashboard.panel');
  const total = Object.fromEntries(TEAM_COLUMNS.map((c) => [c, team.reduce((sum, r) => sum + r[c], 0)])) as Record<
    (typeof TEAM_COLUMNS)[number],
    number
  >;
  return (
    <Card
      title={t('team.title')}
      actions={
        <Link href={listHref('/reports', { tab: 'sales', from: links.from, to: links.to })} className="text-accent text-sm hover:underline">
          {t('team.reports')}
        </Link>
      }
    >
      <Table label={t('team.title')}>
        <thead>
          <tr>
            <Th>{t('team.person')}</Th>
            {TEAM_COLUMNS.map((c) => (
              <Th key={c} className="text-right">
                {t(`team.${c}`)}
              </Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {team.map((r) => (
            <tr key={r.userId} className="hover:bg-surface-hover">
              <Td className="font-medium">{r.name}</Td>
              {TEAM_COLUMNS.map((c) => (
                <Td key={c} label={t(`team.${c}`)} className="text-right tabular-nums">
                  {r[c]}
                </Td>
              ))}
            </tr>
          ))}
          <tr className="font-semibold">
            <Td>{t('team.total')}</Td>
            {TEAM_COLUMNS.map((c) => (
              <Td key={c} label={t(`team.${c}`)} className="text-right tabular-nums">
                {total[c]}
              </Td>
            ))}
          </tr>
        </tbody>
      </Table>
    </Card>
  );
}

export function ActivityBlock({ items }: { items: ActivityItem[] }) {
  const t = useTranslations('dashboard.panel');
  return (
    <Card title={t('activity.title')}>
      {items.length === 0 ? (
        <p className="text-muted text-sm">{t('activity.empty')}</p>
      ) : (
        <ul className="divide-y">
          {items.map((a, i) => (
            <li key={`${a.kind}-${a.href}-${a.at}-${i}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5 text-sm">
              <span className="text-muted w-32 shrink-0 tabular-nums">{a.at ? formatDateTime(a.at) : ''}</span>
              <span className="font-medium">{t(`activity.kinds.${a.kind}`)}</span>
              <Link href={a.href} className="hover:text-accent">
                {a.title}
              </Link>
              {a.detail && <span className="text-muted">· {a.detail}</span>}
              <span className="text-muted ml-auto">{a.userName ?? t('nobody')}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
