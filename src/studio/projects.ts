import { MemoryWorkspace } from "../devintelligence/MemoryWorkspace.ts";
import { reportStorageError } from "../app/storageEvents.ts";

/** Gerenciador de projetos locais do Studio. Persistido em `localStorage`. */

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** caminho -> conteúdo */
  files: Record<string, string>;
}

const KEY = "nexora.projects.v1";

export function listProjects(): Project[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Project[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveProjects(projects: Project[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(projects));
  } catch {
    // sem armazenamento: não finge que salvou e avisa a interface
    reportStorageError("Não foi possível salvar os projetos (armazenamento do aparelho cheio).");
  }
}

export function getProject(id: string): Project | null {
  return listProjects().find(p => p.id === id) ?? null;
}

export function createProject(name: string, files: Record<string, string> = starterFiles(name)): Project {
  const now = Date.now();
  const project: Project = {
    id: `proj-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim() || "Novo projeto",
    createdAt: now, updatedAt: now, files
  };
  const projects = listProjects();
  projects.unshift(project);
  saveProjects(projects);
  return project;
}

export function updateProject(id: string, patch: Partial<Pick<Project, "name" | "files">>): Project | null {
  const projects = listProjects();
  const index = projects.findIndex(p => p.id === id);
  if (index === -1) return null;
  projects[index] = { ...projects[index], ...patch, updatedAt: Date.now() };
  saveProjects(projects);
  return projects[index];
}

export function deleteProject(id: string): boolean {
  const projects = listProjects();
  const next = projects.filter(p => p.id !== id);
  if (next.length === projects.length) return false;
  saveProjects(next);
  return true;
}

export function duplicateProject(id: string): Project | null {
  const original = getProject(id);
  if (!original) return null;
  return createProject(`${original.name} (cópia)`, { ...original.files });
}

export function exportProject(project: Project): string {
  return JSON.stringify(project, null, 2);
}

export function importProject(json: string): Project {
  const parsed = JSON.parse(json) as Partial<Project>;
  if (typeof parsed.name !== "string" || typeof parsed.files !== "object" || parsed.files === null) {
    throw new Error("Backup inválido.");
  }
  const files: Record<string, string> = {};
  for (const [path, content] of Object.entries(parsed.files)) {
    if (typeof content === "string") files[path] = content;
  }
  return createProject(parsed.name, files);
}

export function projectWorkspace(project: Project, onChange: () => void): MemoryWorkspace {
  return new MemoryWorkspace(project.name, { ...project.files }, onChange);
}

function starterFiles(name: string): Record<string, string> {
  return {
    "README.md": `# ${name}\n\nProjeto local criado no NEXORA AI Studio.\n`,
    "src/main.ts": `export function main(): string {\n  return "NEXORA";\n}\n\nconsole.log(main());\n`,
    "package.json": JSON.stringify({
      name: slugify(name), version: "0.1.0", private: true,
      type: "module", scripts: { test: "node --test" }
    }, null, 2) + "\n"
  };
}

function slugify(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "nexora-project";
}
