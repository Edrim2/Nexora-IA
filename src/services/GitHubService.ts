export interface GitHubFile {
  path: string;
  content: string;
  sha?: string;
  size?: number;
}

export interface GitHubRepo {
  owner: string;
  repo: string;
  branch: string;
}

export class GitHubService {
  private token: string;
  private baseUrl = "https://api.github.com";

  constructor(token: string) {
    this.token = token;
  }

  updateToken(token: string): void {
    this.token = token;
  }

  hasToken(): boolean {
    return this.token.length > 0;
  }

  private async request(
    method: string,
    path: string,
    body?: unknown
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };

    if (this.token) {
      headers["Authorization"] = `Bearer ${this.token}`;
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(
        error?.message || `GitHub API error: ${response.status}`
      );
    }

    return response.json();
  }

  // Get file content
  async getFile(repo: GitHubRepo, filePath: string): Promise<GitHubFile> {
    const data = await this.request(
      "GET",
      `/repos/${repo.owner}/${repo.repo}/contents/${filePath}?ref=${repo.branch}`
    ) as { content: string; sha: string; size: number };

    // Decode base64 content
    const content = atob(data.content.replace(/\n/g, ""));

    return {
      path: filePath,
      content,
      sha: data.sha,
      size: data.size
    };
  }

  // Create or update a file
  async putFile(
    repo: GitHubRepo,
    filePath: string,
    content: string,
    message: string,
    sha?: string
  ): Promise<{ commit: { sha: string } }> {
    const body: Record<string, unknown> = {
      message,
      content: btoa(unescape(encodeURIComponent(content))),
      branch: repo.branch
    };

    if (sha) {
      body.sha = sha;
    }

    return this.request(
      "PUT",
      `/repos/${repo.owner}/${repo.repo}/contents/${filePath}`,
      body
    ) as Promise<{ commit: { sha: string } }>;
  }

  // Delete a file
  async deleteFile(
    repo: GitHubRepo,
    filePath: string,
    message: string,
    sha: string
  ): Promise<void> {
    await this.request(
      "DELETE",
      `/repos/${repo.owner}/${repo.repo}/contents/${filePath}`,
      {
        message,
        sha,
        branch: repo.branch
      }
    );
  }

  // List directory contents
  async listDir(repo: GitHubRepo, dirPath: string = ""): Promise<Array<{ name: string; path: string; type: string }>> {
    const data = await this.request(
      "GET",
      `/repos/${repo.owner}/${repo.repo}/contents/${dirPath}?ref=${repo.branch}`
    );

    if (Array.isArray(data)) {
      return data.map((item: { name: string; path: string; type: string }) => ({
        name: item.name,
        path: item.path,
        type: item.type
      }));
    }

    return [];
  }

  // Create a branch
  async createBranch(repo: GitHubRepo, newBranch: string, fromBranch?: string): Promise<void> {
    const sourceBranch = fromBranch || repo.branch;
    
    // Get the SHA of the source branch
    const refData = await this.request(
      "GET",
      `/repos/${repo.owner}/${repo.repo}/git/ref/heads/${sourceBranch}`
    ) as { object: { sha: string } };

    await this.request(
      "POST",
      `/repos/${repo.owner}/${repo.repo}/git/refs`,
      {
        ref: `refs/heads/${newBranch}`,
        sha: refData.object.sha
      }
    );
  }

  // Create a commit (for multiple files)
  async createCommit(
    repo: GitHubRepo,
    files: Array<{ path: string; content: string }>,
    message: string
  ): Promise<string> {
    // Get current commit SHA
    const refData = await this.request(
      "GET",
      `/repos/${repo.owner}/${repo.repo}/git/ref/heads/${repo.branch}`
    ) as { object: { sha: string } };

    const currentCommitSha = refData.object.sha;

    // Get current tree
    const commitData = await this.request(
      "GET",
      `/repos/${repo.owner}/${repo.repo}/git/commits/${currentCommitSha}`
    ) as { tree: { sha: string } };

    const currentTreeSha = commitData.tree.sha;

    // Create blobs for each file
    const treeItems = await Promise.all(
      files.map(async file => {
        const blobData = await this.request(
          "POST",
          `/repos/${repo.owner}/${repo.repo}/git/blobs`,
          {
            content: file.content,
            encoding: "utf-8"
          }
        ) as { sha: string };

        return {
          path: file.path,
          mode: "100644",
          type: "blob",
          sha: blobData.sha
        };
      })
    );

    // Create new tree
    const newTree = await this.request(
      "POST",
      `/repos/${repo.owner}/${repo.repo}/git/trees`,
      {
        base_tree: currentTreeSha,
        tree: treeItems
      }
    ) as { sha: string };

    // Create commit
    const newCommit = await this.request(
      "POST",
      `/repos/${repo.owner}/${repo.repo}/git/commits`,
      {
        message,
        tree: newTree.sha,
        parents: [currentCommitSha]
      }
    ) as { sha: string };

    // Update branch ref
    await this.request(
      "PATCH",
      `/repos/${repo.owner}/${repo.repo}/git/refs/heads/${repo.branch}`,
      {
        sha: newCommit.sha
      }
    );

    return newCommit.sha;
  }

  // Get repo info
  async getRepoInfo(owner: string, repo: string): Promise<{ default_branch: string; description: string }> {
    return this.request("GET", `/repos/${owner}/${repo}`) as Promise<{ default_branch: string; description: string }>;
  }

  // Search repos
  async searchRepos(query: string): Promise<Array<{ full_name: string; description: string }>> {
    const data = await this.request(
      "GET",
      `/search/repositories?q=${encodeURIComponent(query)}&per_page=10`
    ) as { items: Array<{ full_name: string; description: string }> };

    return data.items;
  }
}
