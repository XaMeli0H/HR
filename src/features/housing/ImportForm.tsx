'use client';

import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button, Field, FormError, Input, Table, Td, Th } from '@/components/ui';
import { importHousingAction } from './actions';
import type { ImportError, ImportSummary, Mismatch } from './csvImport';
import { MAX_IMPORT_CHARS } from './schema';

type Outcome = { applied: boolean; summary: ImportSummary; errors: ImportError[]; mismatches: Mismatch[] };

/** Upload → check (nothing written) → apply (all or nothing) → file vs database check. */
export function ImportForm({ template }: { template: string }) {
  const t = useTranslations('housing');
  const tAll = useTranslations();
  const [csv, setCsv] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const column = (field?: string) =>
    field
      ? field
          .split(', ')
          .map((f) => (t.has(`import.col.${f}`) ? t(`import.col.${f}` as 'import.col.bed') : f))
          .join(', ')
      : '';
  const message = (key: string) => (tAll.has(key) ? tAll(key as never) : key);

  const run = (apply: boolean) => {
    if (csv === null) return;
    startTransition(async () => {
      setError(undefined);
      const result = await importHousingAction({ csv, apply });
      if (result.ok) setOutcome(result.data);
      else setError(message(result.error));
    });
  };

  const onFile = async (file: File | undefined) => {
    setOutcome(null);
    setError(undefined);
    setCsv(null);
    if (!file) return;
    if (file.size > MAX_IMPORT_CHARS) {
      setError(t('import.tooBig'));
      return;
    }
    setCsv(await file.text());
  };

  const clean = outcome !== null && outcome.errors.length === 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('import.file')} htmlFor="import-file">
          <Input id="import-file" type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} disabled={pending} />
        </Field>
        <Button type="button" variant="secondary" disabled={csv === null || pending} onClick={() => run(false)}>
          {t('import.check')}
        </Button>
        {clean && !outcome.applied && (
          <Button type="button" disabled={pending} onClick={() => run(true)}>
            {t('import.apply')}
          </Button>
        )}
        <a
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`}
          download="housing-import.csv"
          className="text-accent inline-flex items-center gap-1 text-sm hover:underline"
        >
          <Download className="size-4" aria-hidden />
          {t('import.template')}
        </a>
      </div>
      <FormError message={error} />

      {outcome && (
        <div className="flex flex-col gap-3 text-sm" aria-live="polite">
          {outcome.errors.length > 0 ? (
            <>
              <p className="text-danger font-medium">{t('import.hasErrors', { count: outcome.errors.length })}</p>
              <Table>
                <thead>
                  <tr>
                    <Th>{t('import.line')}</Th>
                    <Th>{t('import.column')}</Th>
                    <Th>{t('import.problem')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {outcome.errors.map((e, i) => (
                    <tr key={i}>
                      <Td className="tabular-nums">{e.line}</Td>
                      <Td label={t('import.column')}>{column(e.field)}</Td>
                      <Td label={t('import.problem')}>{message(e.error)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </>
          ) : (
            <p className={outcome.applied ? 'text-success font-medium' : ''}>
              {t(outcome.applied ? 'import.created' : 'import.willCreate', outcome.summary)}
            </p>
          )}
          {outcome.applied &&
            (outcome.mismatches.length === 0 ? (
              <p className="text-success">{t('import.verifyOk', { rows: outcome.summary.rows })}</p>
            ) : (
              <>
                <p className="text-danger font-medium">{t('import.verifyBad', { count: outcome.mismatches.length })}</p>
                <Table>
                  <thead>
                    <tr>
                      <Th>{t('import.line')}</Th>
                      <Th>{t('import.column')}</Th>
                      <Th>{t('import.inFile')}</Th>
                      <Th>{t('import.inDb')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {outcome.mismatches.map((m, i) => (
                      <tr key={i}>
                        <Td className="tabular-nums">{m.line}</Td>
                        <Td label={t('import.column')}>{column(m.field)}</Td>
                        <Td label={t('import.inFile')}>{m.file}</Td>
                        <Td label={t('import.inDb')}>{m.db || '—'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </>
            ))}
        </div>
      )}
    </div>
  );
}
