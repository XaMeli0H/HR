import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { searchAi } from '../ai';
import type { SearchAi } from '../ai/types';
import { MICRO_PER_USD } from '../const';
import { measure, startMeasurement, type Options, type Progress } from './measure';
import { PROBE_SETS } from './probe';
import { formatReport, STEPS, usd } from './report';

/*
 * `pnpm probe:search [--usd 5] [--set house] [--when-asked]`: the probe sets through the real model. It costs money.
 * With `--when-asked` it runs only when ordered by the file `data/probe-asked`, so that running all
 * the checks of the project does not pay every time.
 */

const DEFAULT_USD = '2';
const ORDER_FILE = join('data', 'probe-asked');

type Out = { log: (line: string) => void; error: (line: string) => void };

/** Takes the order for a paid run: one file, one run. */
export async function takeAsked(path: string = ORDER_FILE): Promise<boolean> {
  try {
    await unlink(path);
    return true;
  } catch (error) {
    // An order that cannot be removed would pay again on every run: let the error out.
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}

function readOptions(args: string[]): { whenAsked: boolean; options: Options } | null {
  try {
    const { values } = parseArgs({
      // pnpm hands the `--` before the parameters on to the script
      args: args.filter((arg) => arg !== '--'),
      options: {
        usd: { type: 'string', default: DEFAULT_USD },
        set: { type: 'string' },
        'when-asked': { type: 'boolean', default: false },
      },
    });
    const usd = /^\d+([.,]\d+)?$/.test(values.usd) ? Number(values.usd.replace(',', '.')) : 0;
    if (usd <= 0) return null;
    if (values.set !== undefined && !PROBE_SETS.some(({ name }) => name === values.set)) return null;
    const options = { limitMicroUsd: Math.round(usd * MICRO_PER_USD), only: values.set };
    return { whenAsked: values['when-asked'], options };
  } catch {
    return null;
  }
}

const progressLine = ({ step, set, number, total, spentMicroUsd }: Progress) =>
  `${STEPS[step]} ${set} ${number} из ${total}, потрачено ${usd(spentMicroUsd)}`;

/**
 * Returns the exit code; the quality of the answers does not change it. Once `interrupted`
 * resolves, what has been counted so far is printed.
 */
export async function run(
  args: string[],
  ai: SearchAi,
  out: Out,
  interrupted: Promise<void> = new Promise<void>(() => {}),
  takeOrder: () => Promise<boolean> = takeAsked,
): Promise<number> {
  const read = readOptions(args);
  if (!read) {
    const sets = PROBE_SETS.map(({ name }) => name).join(', ');
    out.error(`Непонятный параметр. Можно: --usd 5 (предел расхода в долларах, больше нуля), --set с одним из: ${sets} и --when-asked (только по заказу, файл data/probe-asked).`);
    return 1;
  }
  const { whenAsked, options } = read;
  if (whenAsked && !(await takeOrder())) {
    out.log('Не заказано (нет файла data/probe-asked): ничего не запущено и не потрачено.');
    return 0;
  }
  if (!ai.configured) {
    out.error('Нет ключа ИИ (переменная ANTHROPIC_API_KEY): ничего не запущено и не потрачено.');
    return 1;
  }
  const measurement = startMeasurement(options);
  const onStep = (progress: Progress) => out.error(progressLine(progress));
  await Promise.race([
    measure(ai, { ...options, onStep }, measurement),
    interrupted.then(() => {
      measurement.stop = 'interrupted';
    }),
  ]);
  out.log(formatReport(measurement));
  return measurement.stop ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const interrupted = new Promise<void>((resolve) => {
    // `on`, not `once`: a signal passed on twice must not kill the process before the report is out.
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => resolve());
  });
  const code = await run(process.argv.slice(2), searchAi(), console, interrupted);
  // A call still in flight would keep the process alive: leave once the report is written.
  process.stdout.write('', () => process.exit(code));
}
