export interface GitLabLabel {
  id: number;
  name: string;
  color: string;
  description: string | null;
}

export class GitLabClient {
  private readonly groupPath: string;

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    group: string,
  ) {
    this.groupPath = encodeURIComponent(group);
  }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}/api/v4${path}`, {
      method,
      headers: {
        'PRIVATE-TOKEN': this.token,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GitLab API ${method} ${path} failed: HTTP ${res.status} ${text}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  /** List the group's labels (paginated). */
  async listLabels(includeAncestorGroups: boolean): Promise<GitLabLabel[]> {
    const out: GitLabLabel[] = [];
    for (let page = 1; ; page++) {
      const batch = await this.req<GitLabLabel[]>(
        'GET',
        `/groups/${this.groupPath}/labels?per_page=100&page=${page}` +
          `&include_ancestor_groups=${includeAncestorGroups}&with_counts=false`,
      );
      out.push(...batch);
      if (batch.length < 100) break;
    }
    return out;
  }

  async createLabel(input: { name: string; color: string; description?: string }): Promise<void> {
    await this.req('POST', `/groups/${this.groupPath}/labels`, input);
  }

  /** GitLab updates group labels by label id. */
  async updateLabel(id: number, input: { color?: string; description?: string }): Promise<void> {
    await this.req('PUT', `/groups/${this.groupPath}/labels/${id}`, input);
  }

  async deleteLabel(id: number): Promise<void> {
    await this.req('DELETE', `/groups/${this.groupPath}/labels/${id}`);
  }
}
