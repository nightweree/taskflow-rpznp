import { getContext } from '../context/index.js';

let sink = (line) => process.stdout.write(`${line}\n`);

export function setLogSink(fn) {
  sink = fn;
}

function write(level, msg, fields = {}) {
  const { processId, userId } = getContext();
  sink(JSON.stringify({ ts: new Date().toISOString(), level, msg, processId, userId, ...fields }));
}

export const logger = {
  debug: (msg, fields) => write('debug', msg, fields),
  info: (msg, fields) => write('info', msg, fields),
  warn: (msg, fields) => write('warn', msg, fields),
  error: (msg, fields) => write('error', msg, fields),
};
