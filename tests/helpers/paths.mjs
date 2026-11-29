import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Where the repository and the skill are, computed from this file so a test works from any working directory.
export const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
export const skillDirectory = path.join(repoRoot, 'skills', 'explore');
