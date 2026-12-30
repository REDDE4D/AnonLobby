// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Python bridge — invoke Telethon helper scripts.
 *
 * Each script under server/scripts/tg/ reads a JSON input file (--input) and
 * writes a single JSON object to stdout. Diagnostic chatter goes to stderr
 * and is logged but discarded.
 */

import { spawn } from 'child_process';
import { mkdtemp, writeFile, rm } from 'fs/promises';
import { existsSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { config } from '../config.js';

export interface PyOk {
  ok: true;
  [k: string]: any;
}

export interface PyErr {
  ok: false;
  error: string;
  message: string;
  [k: string]: any;
}

export type PyResult = PyOk | PyErr;

const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * Run a python script with the given JSON payload.
 * The payload is written to a temp file and the path is passed via --input.
 */
export async function runPyScript(
  scriptName: string,
  payload: Record<string, any>,
  options: { timeoutMs?: number } = {},
): Promise<PyResult> {
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const scriptPath = path.join(config.tdataScriptsDir, scriptName);

  if (!existsSync(scriptPath)) {
    return {
      ok: false,
      error: 'script_missing',
      message: `Python script not found: ${scriptPath}`,
    };
  }
  if (!existsSync(config.tdataVenvPython)) {
    return {
      ok: false,
      error: 'venv_missing',
      message: `Python interpreter not found at ${config.tdataVenvPython}. Set TDATA_VENV_PYTHON or create the venv.`,
    };
  }

  const tmpDir = await mkdtemp(path.join(tmpdir(), 'tg-bridge-'));
  const inputPath = path.join(tmpDir, 'input.json');
  await writeFile(inputPath, JSON.stringify(payload), { mode: 0o600 });

  return new Promise<PyResult>((resolve) => {
    const child = spawn(
      config.tdataVenvPython,
      [scriptPath, '--input', inputPath],
      {
        cwd: config.tdataScriptsDir,
        env: { ...process.env, PYTHONUNBUFFERED: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = async (result: PyResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        await rm(tmpDir, { recursive: true, force: true });
      } catch { /* best effort */ }
      resolve(result);
    };

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      void finish({
        ok: false,
        error: 'timeout',
        message: `Python script ${scriptName} timed out after ${timeout}ms`,
      });
    }, timeout);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

    child.on('error', (err) => {
      void finish({ ok: false, error: 'spawn_failed', message: err.message });
    });

    child.on('close', (code) => {
      if (stderr) {
        console.warn(`[pythonBridge] ${scriptName} stderr: ${stderr.trim()}`);
      }
      const trimmed = stdout.trim();
      if (!trimmed) {
        // Include the tail of stderr so operators see the real failure
        // (e.g. ModuleNotFoundError) instead of a generic "no JSON output".
        // Capture enough lines/chars to include a full Python traceback —
        // the final line alone is rarely actionable.
        const fullErr = stderr.trim();
        const errTail = fullErr.split('\n').slice(-40).join('\n').slice(-6000);
        void finish({
          ok: false,
          error: 'no_output',
          message: errTail
            ? `Python script ${scriptName} exited with code ${code} before producing JSON. stderr: ${errTail}`
            : `Python script ${scriptName} exited with code ${code} but produced no JSON output.`,
          stderr: errTail || undefined,
          exitCode: code ?? undefined,
        });
        return;
      }
      try {
        const parsed = JSON.parse(trimmed);
        void finish(parsed as PyResult);
      } catch (err: any) {
        void finish({
          ok: false,
          error: 'invalid_output',
          message: `Failed to parse JSON from ${scriptName}: ${err.message}`,
          raw: trimmed.slice(0, 2000),
        });
      }
    });
  });
}
