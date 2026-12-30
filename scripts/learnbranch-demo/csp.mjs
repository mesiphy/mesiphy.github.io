// Initialize before importing any plugin schemas. Zod's normal JIT feature
// probe attempts to generate code, which a static demo should never need.
import { config } from 'zod';
config({ jitless: true });
