const LOG_LEVELS: Record<string, number> = { trace: 0, debug: 1, info: 2, warn: 3, error: 4, fatal: 5 };

const currentLevel = LOG_LEVELS[
  (process.env.LOG_LEVEL || (process.env.NODE_ENV === 'production' ? 'info' : 'debug')).toLowerCase()
] ?? LOG_LEVELS.info;

const noop = () => {};

type LogFn = (...args: unknown[]) => void;

interface Logger {
  trace: LogFn;
  debug: LogFn;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
  fatal: LogFn;
  child: () => Logger;
}

const createLoggerInstance = (): Logger => ({
  trace: currentLevel <= LOG_LEVELS.trace ? (...args: unknown[]) => console.log('[TRACE]', ...args) : noop,
  debug: currentLevel <= LOG_LEVELS.debug ? (...args: unknown[]) => console.log('[DEBUG]', ...args) : noop,
  info:  currentLevel <= LOG_LEVELS.info  ? (...args: unknown[]) => console.log('[INFO]', ...args)  : noop,
  warn:  currentLevel <= LOG_LEVELS.warn  ? (...args: unknown[]) => console.warn('[WARN]', ...args) : noop,
  error: currentLevel <= LOG_LEVELS.error ? (...args: unknown[]) => console.error('[ERROR]', ...args) : noop,
  fatal: (...args: unknown[]) => console.error('[FATAL]', ...args),
  child: () => createLoggerInstance(),
});

export const logger = createLoggerInstance();

export function createLogger(context: Record<string, unknown> = {}): Logger {
  return logger;
}
