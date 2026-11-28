import { ConfigService } from '@nestjs/config';

// Which issue tracker the PM bot reads. One at a time: both number their
// tickets PROJECT-N, and after a migration the same key can mean a
// different ticket in each, so the other tracker's readers switch off
// instead of answering with the wrong ticket.
export type Tracker = 'jira' | 'plane';

export const trackerOf = (config: ConfigService): Tracker =>
  (config.get<string>('PM_TRACKER') ?? '').trim().toLowerCase() === 'plane'
    ? 'plane'
    : 'jira';

const csv = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);

const httpsOrigin = (value: string | undefined): string | null => {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
};

const planeWorkspace = (config: ConfigService): string => {
  const slug = (config.get<string>('PLANE_WORKSPACE') ?? '').trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(slug) ? slug : '';
};

// Project identifiers whose tickets the bot reads and links (ABC, XYZ)
export const trackerProjects = (config: ConfigService): string[] =>
  csv(
    config.get<string>(
      trackerOf(config) === 'plane' ? 'PM_PLANE_PROJECTS' : 'PM_JIRA_PROJECTS',
    ),
  );

// What a ticket link starts with: `${base}/browse/${key}` opens the ticket
// in both trackers (Plane: https://host/<workspace>/browse/ABC-1)
export const trackerLinkBase = (config: ConfigService): string | null => {
  if (trackerOf(config) === 'plane') {
    const origin = httpsOrigin(config.get<string>('PLANE_BASE_URL'));
    const workspace = planeWorkspace(config);
    return origin && workspace ? `${origin}/${workspace}` : null;
  }
  return httpsOrigin(
    config.get<string>('PM_ATLASSIAN_BASE_URL') ||
      config.get<string>('JIRA_BASE_URL'),
  );
};

export const planeSettings = (config: ConfigService) => ({
  baseUrl: httpsOrigin(config.get<string>('PLANE_BASE_URL')) ?? '',
  apiKey: (config.get<string>('PLANE_API_KEY') ?? '').trim(),
  workspace: planeWorkspace(config),
});
