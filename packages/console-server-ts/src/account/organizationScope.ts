import type { ConsoleOrgProjectContext, ConsoleOrgProjectService } from '../orgProjectEnv/service';
import type { ConsoleProject } from '../orgProjectEnv/types';
import type { ActiveOrganizationAuthorization } from '../teamRbac/types';
import type { ConsoleAccountIdentityContext } from './service';

/** The states of a project's service. The Console opens them in this order. */
const SERVICE_STATES = ['enabled', 'disabled', 'archived'] as const;

export type ProjectServiceState = (typeof SERVICE_STATES)[number];

/** Tells which projects of an organization have a service. */
export interface ServiceProjectDirectory {
  /** The service state of each ACTIVE project that has a service, by project id. */
  listServiceStates(orgId: string): Promise<ReadonlyMap<string, ProjectServiceState>>;
}

/** For compositions that keep no services. */
export const NO_SERVICE_PROJECTS: ServiceProjectDirectory = {
  async listServiceStates() {
    return new Map();
  },
};

export type ConsoleProjectAccess = ActiveOrganizationAuthorization['projectAccess'];

export interface AccountOrganizationScope {
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly onboardingComplete: boolean;
}

export function toOrgProjectEnvContext(
  ctx: ConsoleAccountIdentityContext,
  orgId: string,
): ConsoleOrgProjectContext {
  return {
    orgId,
    actorUserId: ctx.userId,
    ...(ctx.projectId ? { projectId: ctx.projectId } : {}),
  };
}

/* A member opens only the assigned projects. A member without one keeps the whole list: the
   dashboard then says that it cannot open the project. */
function listOpenableProjects(
  projects: readonly ConsoleProject[],
  access: ConsoleProjectAccess,
): readonly ConsoleProject[] {
  if (access.kind === 'all') return projects;
  const assigned = projects.filter((project) =>
    access.assignments.some((assignment) => assignment.projectId === project.id),
  );
  return assigned.length > 0 ? assigned : projects;
}

/**
 * The project that the Console opens when the user names none: after a sign-in, or after a
 * switch to another organization. A Wallet page sets up the Wallet of the project that it
 * opens, so a project with a service comes before one without, and this choice never sets up
 * a second project that nobody opened. The session's project is an earlier choice of this
 * same function and not a selection of the user, so it decides only between equals.
 */
export async function resolveOpeningProject(input: {
  readonly orgId: string;
  readonly projects: readonly ConsoleProject[];
  readonly projectAccess: ConsoleProjectAccess;
  readonly sessionProjectId: string | null;
  readonly serviceProjects: ServiceProjectDirectory;
}): Promise<ConsoleProject | null> {
  const openable = listOpenableProjects(input.projects, input.projectAccess);
  const session = openable.find((project) => project.id === input.sessionProjectId);
  const ordered = session ? [session, ...openable] : openable;
  if (openable.length > 1) {
    const states = await input.serviceProjects.listServiceStates(input.orgId);
    for (const state of SERVICE_STATES) {
      const project = ordered.find((entry) => states.get(entry.id) === state);
      if (project) return project;
    }
  }
  return ordered[0] ?? null;
}

export async function resolveOrganizationScope(input: {
  readonly ctx: ConsoleAccountIdentityContext;
  readonly authorization: ActiveOrganizationAuthorization;
  readonly orgProjectEnv: ConsoleOrgProjectService;
  readonly serviceProjects: ServiceProjectDirectory;
}): Promise<AccountOrganizationScope> {
  const { orgId, projectAccess } = input.authorization;
  const projects = await input.orgProjectEnv.listProjects(
    toOrgProjectEnvContext(input.ctx, orgId),
    { status: 'ACTIVE' },
  );
  const project = await resolveOpeningProject({
    orgId,
    projects,
    projectAccess,
    sessionProjectId: input.ctx.projectId,
    serviceProjects: input.serviceProjects,
  });
  return {
    projectId: project?.id ?? null,
    projectName: project?.name.trim() || null,
    onboardingComplete: project !== null,
  };
}
