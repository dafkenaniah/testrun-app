const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
    // Configuration management
    getConfig: (configName) => ipcRenderer.invoke('get-config', configName),
    saveConfig: (configName, config) => ipcRenderer.invoke('save-config', configName, config),
    getConfigPath: () => ipcRenderer.invoke('get-config-path'),
    
    // Python script execution
    runPythonScript: (scriptName, args) => ipcRenderer.invoke('run-python-script', scriptName, args),
    runPythonScriptWithData: (scriptName, args, dataObject) => ipcRenderer.invoke('run-python-script-with-data', scriptName, args, dataObject),
    
    // File system operations
    selectFile: (options) => ipcRenderer.invoke('select-file', options),
    selectDirectory: () => ipcRenderer.invoke('select-directory'),
    readTextFile: (filePath) => ipcRenderer.invoke('read-text-file', filePath),
    getDefaultExportDirectory: () => ipcRenderer.invoke('get-default-export-directory'),
    
    // External operations
    openExternal: (url) => ipcRenderer.invoke('open-external', url),
    submitRoiEvent: (payload) => ipcRenderer.invoke('submit-roi-event', payload),
    checkAndInstallPatches: () => ipcRenderer.invoke('patch:check-and-install'),
    getTimeSavingsBackfill: () => ipcRenderer.invoke('get-time-savings-backfill'),
    
    // Logging
    getLogs: (date) => ipcRenderer.invoke('get-logs', date),
    onLogEntry: (callback) => ipcRenderer.on('log-entry', callback),
    onPatchProgress: (callback) => ipcRenderer.on('patch:progress', (event, payload) => callback(payload)),
    removeLogListener: (callback) => ipcRenderer.removeListener('log-entry', callback),
    
    // Utility functions
    platform: process.platform,
    versions: process.versions
});

// Log that preload script has loaded
console.log('Preload script loaded successfully');

contextBridge.exposeInMainWorld('bobAPI', { assist: (payload) => ipcRenderer.invoke('bob:assist', payload), feedback: (payload) => ipcRenderer.invoke('bob:feedback', payload), patchStatus: () => ipcRenderer.invoke('bob:patch-status'), setupPreview: (payload) => ipcRenderer.invoke('bob:setup-preview', payload), setupApply: (payload) => ipcRenderer.invoke('bob:setup-apply', payload) });
