import type { Job } from '../job';
import { refineCasesJob } from './refine-cases/job';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const JOBS: Record<string, Job<any>> = {
  'refine-cases': refineCasesJob,
};
