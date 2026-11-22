import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectRepository, lowerBound, normalizeVersion } from '../src/detect.ts';
import { repoRoot } from '../src/paths.ts';
import { fixtures } from './helpers.ts';

const techs = (dir: string) => Object.fromEntries(detectRepository(dir).technologies.map((t) => [t.name, t.version]));

describe('repository detection', () => {
  it('reads exact versions from Gemfile.lock and .ruby-version', () => {
    expect(techs(join(fixtures, 'rails-app'))).toEqual({ postgresql: null, rails: '8.1.4', ruby: '3.4.13' });
    expect(detectRepository(join(fixtures, 'rails-app')).projectTypes).toEqual(['service']);
  });

  it('reads declared versions from package.json', () => {
    expect(techs(join(fixtures, 'react-app'))).toEqual({ node: '26.0.0', react: '19.3.1', typescript: '6.0.3', vite: '8.3.8' });
    expect(detectRepository(join(fixtures, 'react-app')).projectTypes).toEqual(['web_app']);
  });

  it('reads Python and Rust manifests', () => {
    expect(techs(join(fixtures, 'python-app'))).toEqual({ python: '3.13.0' });
    expect(techs(join(fixtures, 'rust-crate'))).toEqual({ rust: '1.98.0' });
  });

  it('detects the AEOS services themselves', () => {
    expect(techs(join(repoRoot, 'services/core-api'))).toMatchObject({ rails: '8.1.4', ruby: '3.4.13', postgresql: null });
    expect(techs(join(repoRoot, 'apps/manager-web'))).toMatchObject({ react: '19.3.1', typescript: '6.0.3' });
  });

  it('normalizes versions', () => {
    expect(normalizeVersion('8.1.4.1')).toBe('8.1.4');
    expect(normalizeVersion('26')).toBe('26.0.0');
    expect(lowerBound('^19.3.1')).toBe('19.3.1');
    expect(lowerBound('>=3.13')).toBe('3.13.0');
  });
});
