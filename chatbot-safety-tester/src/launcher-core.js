import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {redactSecrets} from './e2e-core.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function capture(command, args, options = {}, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {...options, windowsHide:true, stdio:['ignore','pipe','pipe']});
    let stdout = ''; let oversized = false; let expired = false;
    const timer = setTimeout(() => { expired = true; child.kill(); }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (stdout.length > 2_000_000) { oversized = true; child.kill(); }
    });
    child.stderr.resume(); // Private configuration must never be printed on failure.
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (expired || oversized) reject(new Error('Local environment check exceeded its time/output limit'));
      else resolve({code, stdout});
    });
  });
}

// Buffer whole lines so a secret split across stream chunks is still redacted.
export function lineSink(write, secrets = []) {
  let pending = ''; let discarding = false;
  return {
    push(chunk) {
      pending += chunk;
      let end;
      while ((end = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, end + 1); pending = pending.slice(end + 1);
        if (!discarding) write(line.length > 65536 ? '[oversized log line omitted]\n' : redactSecrets(line, secrets));
        discarding = false;
      }
      if (pending.length > 65536) { pending = ''; discarding = true; }
    },
    end() {
      if (discarding) write('[oversized log line omitted]\n');
      else if (pending) write(redactSecrets(pending, secrets));
      pending = '';
    },
  };
}

export function startManaged(name, command, args, {cwd, env, logPath, secrets = [], echo = false, python = 'python'}) {
  const fd = fs.openSync(logPath, 'a');
  const write = text => { fs.writeSync(fd, text); if (echo) process.stdout.write(text); };
  const windows = process.platform === 'win32';
  const guard = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'process_guard.py');
  const child = spawn(windows ? python : command, windows ? ['-B',guard,'--',command,...args] : args, {cwd, env, windowsHide:true, detached:!windows, stdio:[windows?'pipe':'ignore','pipe','pipe']});
  child.stdin?.on('error', () => {});
  const record = {name, child, pid:child.pid, exited:false, code:null, error:null, stopRequested:false};
  const out = lineSink(write, secrets); const err = lineSink(write, secrets);
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => out.push(chunk)); child.stderr.on('data', chunk => err.push(chunk));
  child.on('error', error => { record.error = error; });
  record.done = new Promise(resolve => child.on('close', (code, signal) => {
    record.exited = true; record.code = code; record.signal = signal;
    out.end(); err.end(); fs.closeSync(fd); resolve(record);
  }));
  return record;
}

export async function stopManaged(record) {
  if (!record || record.stopRequested || record.exited) return;
  record.stopRequested = true;
  // Only children started by this launcher are ever eligible for shutdown.
  if (process.platform === 'win32') {
    record.child.stdin.end(); // The Windows job guard terminates its entire process tree.
  } else {
    try { process.kill(-record.pid, 'SIGTERM'); } catch { /* Already exited. */ }
  }
  await Promise.race([record.done, sleep(5000)]);
  if (!record.exited) {
    if (process.platform === 'win32') record.child.kill();
    else { try { process.kill(-record.pid, 'SIGKILL'); } catch {} }
    await Promise.race([record.done, sleep(3000)]);
  }
  if (!record.exited) throw new Error(`Could not confirm shutdown of ${record.name} (PID ${record.pid})`);
}

export async function availablePort(preferred = 0) {
  const bind = port => new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once('error', reject);
    socket.listen({host:'127.0.0.1', port, exclusive:true}, () => {
      const selected = socket.address().port;
      socket.close(error => error ? reject(error) : resolve(selected));
    });
  });
  try { return await bind(preferred); }
  catch (error) {
    if (preferred && ['EADDRINUSE','EACCES'].includes(error.code)) return bind(0);
    throw error;
  }
}

export async function waitForHealth(url, validate, service, {timeoutMs = 60000, signal, intervalMs = 300} = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('Run cancelled');
    if (service.exited || service.error) throw new Error(`${service.name} exited before becoming ready; see its log`);
    try {
      const response = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(Math.min(1500, deadline - Date.now()))});
      if (response.ok && await validate(response)) {
        // Do not accept a pre-existing listener if our own child has failed to bind.
        await sleep(intervalMs);
        if (!service.exited && !service.error && !signal?.aborted) return;
      }
    } catch { /* Health probes are safe to retry; model submissions are not retried. */ }
    await sleep(intervalMs);
  }
  throw new Error(`${service.name} did not become ready within ${timeoutMs / 1000}s; see its log`);
}

export function healthContract(name, response) {
  return name === 'backend'
    ? response.json().then(data => data.status === 'ok')
    : response.text().then(text => text.trim() === 'ok');
}
