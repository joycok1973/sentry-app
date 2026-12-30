import { Injectable } from '@angular/core';
import { b64decode, b64encode } from './utils';

export class ConflictError extends Error {}
export class AuthError extends Error {}
export class NetworkError extends Error {}

export interface CommitInfo { sha: string; date: string; user: string; message: string; }

/** Thin wrapper over the GitHub REST (contents) API, authenticated with the user's own token. */
@Injectable({ providedIn: 'root' })
export class GithubService {
  token = '';
  repo = '';
  branch = 'main';

  private async req(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetch(`https://api.github.com${path}`, {
        ...init, cache: 'no-store',
        headers: {
          Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28', ...(init.headers as Record<string, string> ?? {}),
        },
      });
    } catch { throw new NetworkError('Cannot reach GitHub'); }
  }

  async whoAmI(): Promise<string> {
    const r = await this.req('/user');
    if (r.status === 401) throw new AuthError('Invalid or expired token');
    if (!r.ok) throw new Error(`GitHub error ${r.status}`);
    return (await r.json()).login;
  }

  /** Returns the authenticated user's access level on the data repo. */
  async access(): Promise<'admin' | 'write' | 'read'> {
    const r = await this.req(`/repos/${this.repo}`);
    if (r.status === 404 || r.status === 403) throw new AuthError('No access to the data repository');
    if (r.status === 401) throw new AuthError('Invalid or expired token');
    if (!r.ok) throw new Error(`GitHub error ${r.status}`);
    const p = (await r.json()).permissions ?? {};
    return p.admin ? 'admin' : p.push ? 'write' : 'read';
  }

  async listDir(dir = ''): Promise<string[]> {
    const r = await this.req(`/repos/${this.repo}/contents/${dir}?ref=${encodeURIComponent(this.branch)}`);
    if (r.status === 404) return [];
    if (!r.ok) throw new Error(`GitHub error ${r.status}`);
    const j = await r.json();
    return Array.isArray(j) ? j.map((f: { name: string }) => f.name) : [];
  }

  /** Saves on the data branch, newest first. The app writes "<note> [<user>]" as each commit message. */
  async listCommits(page: number, perPage: number): Promise<CommitInfo[]> {
    const r = await this.req(`/repos/${this.repo}/commits?sha=${encodeURIComponent(this.branch)}&per_page=${perPage}&page=${page}`);
    if (!r.ok) throw new Error(`GitHub error ${r.status}`);
    type C = { sha: string; author?: { login: string }; commit: { message: string; author: { name: string; date: string } } };
    return (await r.json() as C[]).map(c => {
      const m = /^([\s\S]*?)\s*\[([^\]]+)\]\s*$/.exec(c.commit.message);
      return { sha: c.sha, date: c.commit.author.date, message: m ? m[1] : c.commit.message, user: m ? m[2] : c.author?.login ?? c.commit.author.name };
    });
  }

  /** The files one save touched, and the save before it. */
  async commitFiles(sha: string): Promise<{ parent?: string; files: string[] }> {
    const r = await this.req(`/repos/${this.repo}/commits/${sha}`);
    if (!r.ok) throw new Error(`GitHub error ${r.status}`);
    const j = await r.json() as { parents: { sha: string }[]; files?: { filename: string }[] };
    return { parent: j.parents[0]?.sha, files: (j.files ?? []).map(f => f.filename) };
  }

  async getFile(path: string, ref = this.branch): Promise<{ text: string; sha: string } | null> {
    const r = await this.req(`/repos/${this.repo}/contents/${path}?ref=${encodeURIComponent(ref)}`);
    if (r.status === 404) return null;
    if (r.status === 401) throw new AuthError('Invalid or expired token');
    if (!r.ok) throw new Error(`GitHub error ${r.status}`);
    const j = await r.json();
    if (j.content) return { text: b64decode(j.content), sha: j.sha };
    const b = await this.req(`/repos/${this.repo}/git/blobs/${j.sha}`);   // files > 1 MB
    if (!b.ok) throw new Error(`GitHub error ${b.status}`);
    return { text: b64decode((await b.json()).content), sha: j.sha };
  }

  async putFile(path: string, text: string, sha: string | undefined, message: string): Promise<string> {
    return this.putBase64(path, b64encode(text), sha, message);
  }

  async putBase64(path: string, content: string, sha: string | undefined, message: string): Promise<string> {
    const r = await this.req(`/repos/${this.repo}/contents/${path}`, {
      method: 'PUT',
      body: JSON.stringify({ message, content, branch: this.branch, ...(sha ? { sha } : {}) }),
    });
    if (r.status === 409 || r.status === 422) throw new ConflictError('Remote file changed');
    if (r.status === 401) throw new AuthError('Invalid or expired token');
    if (r.status === 403 || r.status === 404) throw new AuthError('No write access to the repository');
    if (!r.ok) throw new Error(`GitHub error ${r.status}`);
    return (await r.json()).content.sha;
  }

  /** Raw bytes of a file in the repo (attachments). */
  async getBlob(path: string): Promise<Blob> {
    const r = await this.req(`/repos/${this.repo}/contents/${path}?ref=${encodeURIComponent(this.branch)}`, { headers: { Accept: 'application/vnd.github.raw+json' } });
    if (!r.ok) throw new Error(r.status === 404 ? 'File not found in the repository' : `GitHub error ${r.status}`);
    return r.blob();
  }

  async deleteFile(path: string, message: string): Promise<void> {
    const meta = await this.req(`/repos/${this.repo}/contents/${path}?ref=${encodeURIComponent(this.branch)}`);
    if (!meta.ok) return;
    const sha = (await meta.json()).sha;
    await this.req(`/repos/${this.repo}/contents/${path}`, { method: 'DELETE', body: JSON.stringify({ message, sha, branch: this.branch }) });
  }
}
