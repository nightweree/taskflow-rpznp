import { createAuthService } from './auth.js';
import { createHealthService } from './health.js';
import { createProjectsService } from './projects.js';
import { createTagsService } from './tags.js';
import { createTasksService } from './tasks.js';

export function createServices({ repos }) {
  return {
    auth: createAuthService({ repos }),
    health: createHealthService({ repos }),
    projects: createProjectsService({ repos }),
    tags: createTagsService({ repos }),
    tasks: createTasksService({ repos }),
  };
}
