import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { AppStateProvider, type AppStateProviderOverrides } from '../../src/renderer/app/state';
import type { StartupInfo } from '../../src/shared/domain/system';
import { settingsDefault } from '../../src/shared/domain/settings';

export function makeStartup(overrides: Partial<StartupInfo> = {}): StartupInfo {
  return {
    has_users: true,
    role_review_pending: false,
    treasury_initialized: true,
    settings: settingsDefault(),
    clock_anomaly: null,
    ledger_mismatches: [],
    ...overrides,
  };
}

export function renderWithState(
  ui: ReactElement,
  options: {
    startup?: Partial<StartupInfo>;
    overrides?: AppStateProviderOverrides;
    withRouter?: boolean;
  } = {},
): RenderResult {
  const startup = makeStartup(options.startup);
  const content = options.withRouter ? <MemoryRouter>{ui}</MemoryRouter> : ui;
  return render(
    <AppStateProvider startup={startup} overrides={options.overrides}>
      {content}
    </AppStateProvider>,
  );
}
