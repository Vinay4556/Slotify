import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// Every test starts with an empty page, so one test never sees another's screen.
afterEach(() => { cleanup(); });
