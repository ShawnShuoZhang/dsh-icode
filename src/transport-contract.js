// Versioned iframe transport contract for DSH 0.4.0-rc.2. Loaded into the Host
// Web document before boot.js (src/index.js scripts order). Explicit allowlist
// only: nativeShared goes to the real DSH Host API, workerRpc goes to the
// verified iCode /icode/rpc bridge; everything else is denied in the iframe.
(() => {
  const contract = Object.freeze({
    schema: 'dsh-icode.transport-contract/1',
    dshVersion: '0.4.0-rc.2',
    revision: 1,
    unknownPolicy: 'deny-gateway-invocation-unavailable',
    nativeShared: Object.freeze([
      'settings/describe',
      'pluginInventory/list',
      'web/listProviders',
      'directoryPicker/pick',
      'directoryPicker/list',
      'directoryPicker/createDirectory',
      'remoteConnection/status',
    ]),
    // The one native path that is safe only for the two iCode-synced display
    // namespaces. Every other settings/mutate namespace is denied below.
    nativeConditional: Object.freeze([
      Object.freeze({path: 'settings/mutate', namespaces: Object.freeze(['ui-theme', 'locale'])}),
    ]),
    workerRpc: Object.freeze([
      // DSH inner shell startup/configuration/model/preset surfaces emulated by iCode.
      'agentPresets/list', 'agentPresets/select',
      'commands/list', 'commands/execute',
      'skills/list', 'icode/manual',
      'credentials/describe',
      'llm/listProviders', 'llm/listConfigurableProviders',
      'models/catalog',
      'permissionPresets/catalog', 'permissionPresets/set',
      'pluginManager/listBundles',
      'dynamicCordisRunner/inventory', 'dynamicCordisRunner/syncInspectManifest',
      // iCode config/resource/management bridge used by iCode-owned panels and DSH shell commands.
      'config/discoverModels', 'config/checkConnection', 'config/promptCache', 'config/themes',
      'config/mcpImportPreview', 'config/profiles', 'config/editor', 'config/settings',
      'config/saveSettings', 'config/saveProfile', 'config/mcpImport', 'config/removeProfile',
      'resource/list', 'resource/editor', 'resource/save', 'resource/delete',
      'manage/plugin', 'manage/run', 'manage/jobs', 'manage/poll', 'manage/cancel',
      // iCode views and runtime commands.
      'icode/usage', 'icode/guide', 'icode/taskText', 'icode/editor', 'icode/diagram', 'icode/history',
      'icode/logs', 'icode/migration', 'icode/defaultApproval', 'icode/buddy', 'icode/trace',
      'icode/runtime', 'icode/chats', 'icode/picker',
      'backend/refresh', 'backend/info',
      // Session lifecycle, read views, controls, projections and feedback.
      'session/create', 'session/list', 'session/header', 'session/sidebar', 'session/roots', 'session/branch',
      'session/filterFinished', 'session/referencePreview', 'session/prompt', 'session/retry', 'session/fork',
      'session/connect', 'session/selectModel', 'session/updateQueue', 'session/resumeQueue', 'session/monitor',
      'session/requests', 'session/preview', 'session/respond', 'session/jobLog', 'session/hookLog', 'session/side',
      'session/inject', 'session/controlAction', 'session/cancel', 'session/projections', 'session/events',
      'session/folds', 'session/export', 'session/rename', 'session/upload', 'session/uploadFile', 'session/attachment',
      'session/access', 'session/requestRelease', 'session/tools', 'session/release', 'session/identity',
      'session/openFolder', 'session/openTerminal', 'session/diff', 'session/rollbackPlan', 'session/rollback',
      'session/delete', 'session/clear', 'session/copy', 'session/reload', 'session/chdir', 'session/agent',
      'session/approval',
      // DSH shell interactive-event acknowledgement route backed by backend/main.py.
      '$events/result',
      'sessionStatus/mark', 'job/kill', 'messageFeedback/put', 'messageFeedback/list', 'messageFeedback/delete',
      'sessionReferenceResolver/candidates', 'fileUploads/upload',
      // Workflows, workspaces and terminal commands backed by the real iCode runtime.
      'workflow/list', 'workflow/inspect', 'workflow/inspectFile', 'workflow/validate', 'workflow/preview',
      'workflow/start', 'workflow/status', 'workflow/cancel', 'workflow/answer', 'workflow/retry', 'workflow/trace',
      'workflow/diff', 'workflow/history', 'workflow/rename', 'workflow/delete', 'workflow/model', 'workflow/rollback',
      'workflow/removeSource', 'workflow/filePreview',
      'workspace/catalog', 'workspace/create', 'workspace/initializeDefault', 'workspace/checkResources',
      'workspace/delete', 'workspace/updateEnvironment', 'workspace/addFolder', 'workspace/removeFolder',
      'workspace/rename', 'workspace/insertBefore', 'workspace/insertSessionBefore', 'workspace/archiveAllSessions',
      'workspace/pinSession', 'workspace/unpinSession', 'workspace/archiveSession', 'workspace/unarchiveSession',
      'workspace/recentDirectories',
      'terminal/environment', 'terminal/shells', 'terminal/list', 'terminal/create', 'terminal/close',
      'terminal/rename', 'terminal/handBack',
      // Workspace file reads/references handled by src/index.js fileRpc before the Python worker.
      'workspaceFiles/list', 'workspaceFiles/search', 'workspaceFiles/read', 'workspaceFiles/stat',
      'workspaceFiles/readBytes', 'fileReferences/list',
    ]),
  })
  Object.defineProperty(globalThis, '__DSH_ICODE_TRANSPORT_CONTRACT__', {
    value: contract, enumerable: false, configurable: false, writable: false,
  })
})()
