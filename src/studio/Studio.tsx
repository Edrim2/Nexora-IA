import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, ChevronDown, ChevronRight, Circle, Cpu, FilePlus, FolderGit2, GitBranch,
  GitCommit, History, HardDrive, KeyRound, Play, RefreshCw, Save, Search, ShieldCheck,
  Square, Pause, Trash2, Download, Upload, Plus, PackageCheck, Terminal
} from "lucide-react";
 
import { generateWithAi, getAiCore } from "../ai/aiSettings.ts";
import { useDialog } from "../app/dialogs.tsx";
import { explainError } from "../devintelligence/friendlyExplanation.ts";
import { appFetch } from "../app/capacitorFetch.ts";
import { CHAT_DEFAULT_MAX_TOKENS, trimHistory } from "../ai/localAiContract.ts";
import { LinuxTerminal } from "./LinuxTerminal.tsx";
import {
  DevBrain, FunctionCodeAssistant, GitHubConnector, LocalAgentBridgeRunner, MemoryWorkspace,
  ProjectMemory, RepoAnalyzer, TestRunner, unifiedDiff,
  type CommandRunner, type DevReport, type FileChange, type GitHubRepository,
  type PreparedCommit, type RepoAnalysis, type TestRunSummary
} from "../devintelligence/index.ts";
import { LinuxVmCommandRunner } from "./linuxVmRunner.ts";
import {
  applyPushedRemoteFile, buildFileCommitChanges, defaultCommitMessage,
  filterRemoteFiles, hasRemoteChanges, type RemoteFileEdit, type RemoteTreeEntry
} from "../devintelligence/githubFileEdit.ts";
import { buildPullRequestPayload } from "../devintelligence/autonomousHelper.ts";
import type { AgentState } from "../devintelligence/DevBrain.ts";
import { nexoraRuntime } from "../runtime/Runtime.ts";
import {
  createProject, deleteProject, duplicateProject, exportProject, getProject,
  importProject, listProjects, updateProject, type Project
} from "./projects.ts";
import QuickActions from "./components/QuickActions.tsx";
import TestsView from "./components/TestsView.tsx";
