'use strict';

const fs = require('fs');
const path = require('path');

const TITLE_WORKFLOWS = new Set(['fix_list_build.py', 'test_design_csv_build.py']);

function resolveWorkflowTitleContext(scriptName, data, options = {}) {
    if (!TITLE_WORKFLOWS.has(scriptName) || !data || typeof data !== 'object' || Array.isArray(data)) return data;
    if (String(data.titleYamlPath || '').trim()) return data;
    const basePath = options.packaged ? options.resourcesPath : options.appRoot;
    if (!basePath) throw new Error('The bundled MLB27 title context location is unavailable.');
    const titleYamlPath = path.resolve(basePath, 'Base', 'title_configs', 'mlb27.yaml');
    const exists = options.existsSync || fs.existsSync;
    if (!exists(titleYamlPath)) {
        throw new Error('Bundled MLB27 title context is missing. Reinstall the latest TestRun update before building a CSV.');
    }
    return { ...data, titleYamlPath };
}

module.exports = { resolveWorkflowTitleContext };
