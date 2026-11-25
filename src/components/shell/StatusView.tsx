import type { ReactNode } from 'react';

/** Body of the not-found and error pages: an icon, a title, a short text and the way back. */
export function StatusView({
  icon,
  title,
  text,
  actions,
  standalone = false,
}: {
  icon: ReactNode;
  title: ReactNode;
  text: ReactNode;
  actions: ReactNode;
  /** Outside the app shell (no sidebar): centred on the page background. */
  standalone?: boolean;
}) {
  const card = (
    <section className="bg-bg flex flex-col items-center gap-3 rounded-lg border px-6 py-10 text-center">
      <div className="text-muted">{icon}</div>
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="text-muted max-w-md text-sm">{text}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">{actions}</div>
    </section>
  );
  if (!standalone) return card;
  return (
    <div className="bg-surface flex min-h-dvh items-start justify-center px-4 pt-[10vh]">
      <div className="w-full max-w-md">{card}</div>
    </div>
  );
}
