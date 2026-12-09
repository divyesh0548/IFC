const originalConsole = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  debug: console.debug ? console.debug.bind(console) : console.log.bind(console),
  dir: console.dir ? console.dir.bind(console) : console.log.bind(console),
  table: console.table ? console.table.bind(console) : console.log.bind(console),
  trace: console.trace ? console.trace.bind(console) : console.log.bind(console),
};

function isDevelopmentLoggingEnabled() {
  return String(process.env.NODE_ENV || '').trim().toLowerCase() === 'development';
}

function isProductionLoggingEnabled() {
  return String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function configureRuntimeLogging() {
  if (!isProductionLoggingEnabled()) return;

  // API modules and dependencies contain diagnostic logs that can include
  // request data, user identifiers, SQL details, or storage keys. Suppress
  // those in production and emit only explicitly safe operational messages.
  for (const method of Object.keys(originalConsole)) {
    console[method] = () => {};
  }
}

function logProductionApiRequest(method, status, timestamp = new Date().toISOString()) {
  if (!isProductionLoggingEnabled()) return;
  originalConsole.log(`[${timestamp}] API request completed - ${method} - Status: ${status}`);
}

function devLog(...args) {
  if (isDevelopmentLoggingEnabled()) {
    console.log(...args);
  }
}

module.exports = {
  configureRuntimeLogging,
  devLog,
  isDevelopmentLoggingEnabled,
  logProductionApiRequest,
};
