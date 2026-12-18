'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const MAX_CACHE_MS = 5 * 60 * 1000;
const EXPIRY_MARGIN_MS = 60 * 1000;
const HELPER_ARGS = ['--helper=claude', '--org', 'sbg', '--quiet', '--no-clipboard', '--timeout', '120'];

function authError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function createSieGatewayAuth(options = {}) {
  const { app, dialog } = options;
  const now = options.now || Date.now;
  const runHelper = options.runHelper || promisify(execFile);
  const exists = options.existsSync || fs.existsSync;
  let token = '';
  let expiresAt = 0;
  let refreshAt = 0;
  let pending = null;
  let hasSignedIn = false;
  let helperPath = '';

  function resolveHelper() {
    if (helperPath && exists(helperPath)) return helperPath;
    const appPath = app && typeof app.getAppPath === 'function' ? app.getAppPath() : path.resolve(__dirname, '..');
    const resourcesPath = options.resourcesPath || process.resourcesPath;
    const platform = options.platform || process.platform;
    const helperName = platform === 'win32' ? 'gimme-ai-creds.exe' : 'gimme-ai-creds';
    const candidates = [
      options.helperPath,
      resourcesPath && path.join(resourcesPath, 'Tools', helperName),
      path.join(path.dirname(appPath), 'Tools', helperName),
      path.join(appPath, 'Tools', helperName),
      ...(platform === 'darwin' ? ['/usr/local/bin/gimme-ai-creds', '/opt/homebrew/bin/gimme-ai-creds'] : []),
    ].filter(Boolean);
    helperPath = candidates.find(candidate => path.isAbsolute(candidate) && exists(candidate)) || '';
    if (!helperPath) {
      throw authError('SIE_HELPER_MISSING', platform === 'darwin'
        ? 'Install the approved gimme-ai-creds helper for this Mac, then retry SIE sign-in.'
        : 'The SIE sign-in helper is missing. Apply the latest app patch and restart.');
    }
    return helperPath;
  }

  function invalidate() {
    token = '';
    expiresAt = 0;
    refreshAt = 0;
  }

  function getStatus() {
    return {
      signedIn: Boolean(token && now() < expiresAt),
      signingIn: Boolean(pending),
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      provider: 'SIE Okta',
    };
  }

  async function acquire({ interactive }) {
    if (!interactive) {
      throw authError('SIE_SIGN_IN_REQUIRED', 'Sign in to SIE to use AI. Start an AI action to open sign-in.');
    }
    const executable = resolveHelper();
    if (!hasSignedIn) {
      if (!dialog || typeof dialog.showMessageBox !== 'function') {
        throw authError('SIE_SIGN_IN_REQUIRED', 'Sign in to SIE from the app to use AI.');
      }
      const result = await dialog.showMessageBox({
        type: 'info',
        title: 'Sign in to SIE AI',
        message: 'Sign in with your SIE account to use Claude Sonnet 5.',
        detail: 'Your browser will open for SIE Okta sign-in if needed. The official SIE helper renews your AI access automatically.',
        buttons: ['Sign in', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (result.response !== 0) throw authError('SIE_SIGN_IN_CANCELLED', 'SIE AI sign-in was cancelled.');
    }

    let result;
    try {
      result = await runHelper(executable, HELPER_ARGS, {
        windowsHide: true,
        shell: false,
        timeout: 135000,
        maxBuffer: 64 * 1024,
        encoding: 'utf8',
      });
    } catch (_) {
      // Helper output and process errors can contain credentials; never forward them.
      invalidate();
      hasSignedIn = false;
      throw authError('SIE_SIGN_IN_FAILED', 'SIE AI sign-in could not complete. Check your corporate network or VPN, then try the AI action again.');
    }
    const candidate = String(result.stdout || '').trim();
    if (candidate.length < 16 || !/^[A-Za-z0-9._~+\/-]+=*$/.test(candidate)) {
      invalidate();
      hasSignedIn = false;
      throw authError('SIE_SIGN_IN_FAILED', 'The SIE sign-in helper did not return a usable token. Try signing in again.');
    }
    const acquiredAt = now();
    let tokenExpiry = acquiredAt + MAX_CACHE_MS;
    try {
      const payload = JSON.parse(Buffer.from(candidate.split('.')[1], 'base64url').toString('utf8'));
      if (Number.isFinite(payload.exp)) tokenExpiry = payload.exp * 1000;
    } catch (_) {
      // Opaque tokens still go back through the official helper every five minutes.
    }
    if (tokenExpiry <= acquiredAt + 5000) {
      invalidate();
      hasSignedIn = false;
      throw authError('SIE_SIGN_IN_EXPIRED', 'The SIE sign-in token has expired. Try the AI action again to renew sign-in.');
    }
    token = candidate;
    expiresAt = tokenExpiry;
    refreshAt = Math.min(acquiredAt + MAX_CACHE_MS, tokenExpiry - EXPIRY_MARGIN_MS);
    hasSignedIn = true;
    return token;
  }

  async function getToken({ interactive = true, forceRefresh = false } = {}) {
    if (pending) return pending;
    if (!forceRefresh && token && now() < refreshAt) return token;
    if (forceRefresh) invalidate();
    pending = acquire({ interactive });
    try {
      return await pending;
    } finally {
      pending = null;
    }
  }

  async function getEnvironment(baseEnv = process.env, options = {}) {
    const accessToken = await getToken(options);
    return {
      ...baseEnv,
      SBG_TOKEN: accessToken,
      SIE_GATEWAY_TOKEN: accessToken,
      AI_GATEWAY_API_KEY: accessToken,
      GIMME_AI_CREDS_PATH: resolveHelper(),
      SIE_GATEWAY_AUTH_MODE: 'okta',
    };
  }

  async function signIn() {
    await getToken({ interactive: true, forceRefresh: true });
    return getStatus();
  }

  return { getToken, getEnvironment, getStatus, signIn, invalidate };
}

module.exports = { createSieGatewayAuth };
