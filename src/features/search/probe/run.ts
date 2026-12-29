import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { searchAi } from '../ai';
import type { SearchAi } from '../ai/types';
import { MICRO_PER_USD } from '../const';
import { measure, startMeasurement, type Options, type Progress } from './measure';
import { PROBE_SETS } from './probe';
import { formatReport, STEPS, usd } from './report';

/*
 * `pnpm probe:search [--usd 5] [--set house]`: the probe sets through the real model. It costs money.
 */

const DEFAULT_USD = '2';

type Out = { log: (line: string) => void; error: (line: string) => void };

function readOptions(args: string[]): Options | null {
  try {
    const { values } = parseArgs({
      // pnpm hands the `--` before the parameters on to the script
      args: args.filter((arg) => arg !== '--'),
      options: { usd: { type: 'string', default: DEFAULT_USD }, set: { type: 'string' } },
    });
    const usd = /^\d+([.,]\d+)?$/.test(values.usd) ? Number(values.usd.replace(',', '.')) : 0;
    if (usd <= 0) return null;
    if (values.set !== undefined && !PROBE_SETS.some(({ name }) => name === values.set)) return null;
    return { limitMicroUsd: Math.round(usd * MICRO_PER_USD), only: values.set };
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
): Promise<number> {
  const options = readOptions(args);
  if (!options) {
    const sets = PROBE_SETS.map(({ name }) => name).join(', ');
    out.error(`Непонятный параметр. Можно: --usd 5 (предел расхода в долларах, больше нуля) и --set с одним из: ${sets}.`);
    return 1;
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
