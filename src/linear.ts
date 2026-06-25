import { log } from './logger.js';

const LINEAR_API = 'https://api.linear.app/graphql';

export interface LinearLabel {
  id: string;
  name: string;
  color: string | null;
  description: string | null;
  isGroup: boolean;
  parent: { id: string; name: string } | null;
  team: { id: string; key: string } | null;
}

export class LinearClient {
  constructor(private readonly apiKey: string) {}

  private async gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = await fetch(LINEAR_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: this.apiKey },
      body: JSON.stringify({ query, variables }),
    });
    const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
    if (!res.ok || body.errors?.length) {
      const detail = body.errors?.map((e) => e.message).join('; ') ?? `HTTP ${res.status}`;
      throw new Error(`Linear API error: ${detail}`);
    }
    return body.data as T;
  }

  /** Fetch every issue label in the workspace (paginated). */
  async listLabels(): Promise<LinearLabel[]> {
    const out: LinearLabel[] = [];
    let after: string | null = null;
    const query = `
      query Labels($after: String) {
        issueLabels(first: 250, after: $after) {
          nodes { id name color description isGroup parent { id name } team { id key } }
          pageInfo { hasNextPage endCursor }
        }
      }`;
    do {
      const data: { issueLabels: { nodes: LinearLabel[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } =
        await this.gql(query, { after });
      out.push(...data.issueLabels.nodes);
      after = data.issueLabels.pageInfo.hasNextPage ? data.issueLabels.pageInfo.endCursor : null;
    } while (after);
    return out;
  }

  async createLabel(input: {
    name: string;
    color?: string;
    description?: string;
    parentId?: string;
    teamId?: string;
  }): Promise<LinearLabel> {
    const mutation = `
      mutation Create($input: IssueLabelCreateInput!) {
        issueLabelCreate(input: $input) {
          success
          issueLabel { id name color description isGroup parent { id name } team { id key } }
        }
      }`;
    const data: { issueLabelCreate: { success: boolean; issueLabel: LinearLabel } } = await this.gql(
      mutation,
      { input },
    );
    if (!data.issueLabelCreate.success) throw new Error(`Linear: failed to create label "${input.name}"`);
    return data.issueLabelCreate.issueLabel;
  }

  async updateLabel(id: string, input: { color?: string; description?: string }): Promise<void> {
    const mutation = `
      mutation Update($id: String!, $input: IssueLabelUpdateInput!) {
        issueLabelUpdate(id: $id, input: $input) { success }
      }`;
    const data: { issueLabelUpdate: { success: boolean } } = await this.gql(mutation, { id, input });
    if (!data.issueLabelUpdate.success) throw new Error(`Linear: failed to update label ${id}`);
  }

  async deleteLabel(id: string): Promise<void> {
    const mutation = `mutation Delete($id: String!) { issueLabelDelete(id: $id) { success } }`;
    const data: { issueLabelDelete: { success: boolean } } = await this.gql(mutation, { id });
    if (!data.issueLabelDelete.success) throw new Error(`Linear: failed to delete label ${id}`);
  }

  /** Resolve a team key (e.g. "ENG") to its id, or undefined if not found. */
  async resolveTeamId(key: string): Promise<string | undefined> {
    const data: { teams: { nodes: { id: string; key: string }[] } } = await this.gql(
      `query { teams(first: 250) { nodes { id key } } }`,
    );
    const team = data.teams.nodes.find((t) => t.key.toLowerCase() === key.toLowerCase());
    if (!team) log.warn(`Linear team key "${key}" not found; falling back to workspace-shared labels`);
    return team?.id;
  }
}
