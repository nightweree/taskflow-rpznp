import { createAuthService } from './auth.js';
import { createProjectsService } from './projects.js';
import { createTagsService } from './tags.js';
import { createTasksService } from './tasks.js';

export function createServices({ repos }) {
  return {
    auth: createAuthService({ repos }),
    projects: createProjectsService({ repos }),
    tags: createTagsService({ repos }),
    tasks: createTasksService({ repos }),
  };
}
