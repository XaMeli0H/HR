import { describe, expect, it } from 'vitest';
import { statusView } from './statusView';

describe('statusView', () => {
  it('an active candidate on the last stage is monitoring, in green', () => {
    expect(statusView('active', 'commission')).toEqual({ labelKey: 'monitoring', tone: 'success' });
  });

  it('an active candidate on any other stage keeps the usual label and tone', () => {
    expect(statusView('active', 'working')).toEqual({ labelKey: 'active', tone: 'accent' });
    expect(statusView('active', 'search')).toEqual({ labelKey: 'active', tone: 'accent' });
  });

  it('inactive statuses on the last stage are unchanged', () => {
    expect(statusView('archived', 'commission')).toEqual({ labelKey: 'archived', tone: 'neutral' });
    expect(statusView('rejected', 'commission')).toEqual({ labelKey: 'rejected', tone: 'danger' });
    expect(statusView('withdrawn', 'commission')).toEqual({ labelKey: 'withdrawn', tone: 'neutral' });
  });
});
