// Write OpenCode's config once. A file that is already there is left
// alone, including one a person edited. The base URL comes from the
// environment and is placed with JSON.stringify, not a shell substitution.
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const home = process.env.HOME || '/data';
const dest = path.join(home, '.config', 'opencode', 'opencode.json');
const base = (process.env.OPENCODE_SPLASH_BASE_URL || '').trim();

if (!base) process.exit(0);

function warn(message) {
  process.stderr.write(`warning: ${message}; OpenCode config was not written\n`);
}

let parsed;
try {
  parsed = new URL(base);
} catch {
  warn('OPENCODE_SPLASH_BASE_URL is not a URL');
  process.exit(0);
}
if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
  warn('OPENCODE_SPLASH_BASE_URL must be http or https');
  process.exit(0);
}

try {
  await access(dest);
  process.exit(0);
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

const config = {
  $schema: 'https://opencode.ai/config.json',
  model: 'splash/local/atomicchat-uncensored',
  small_model: 'splash/local/atomicchat-uncensored',
  provider: {
    splash: {
      npm: '@ai-sdk/openai-compatible',
      name: 'Splash (mayflower)',
      options: {
        baseURL: base,
        apiKey: 'splash',
      },
      models: {
        'local/atomicchat-uncensored': {
          name: 'Inkling 2 Mini Uncensored (AtomicChat)',
          reasoning: true,
          attachment: false,
          modalities: {
            input: ['text'],
            output: ['text'],
          },
          variants: {
            none: { reasoningEffort: 'none' },
            low: { reasoningEffort: 'low' },
            medium: { reasoningEffort: 'medium' },
            high: { reasoningEffort: 'high' },
            xhigh: { reasoningEffort: 'xhigh' },
          },
          limit: {
            context: 131072,
            input: 98304,
            output: 32768,
          },
        },
      },
    },
  },
};

await mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
try {
  await writeFile(dest, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
} catch (error) {
  if (error?.code === 'EEXIST') process.exit(0);
  throw error;
}
process.stderr.write('wrote OpenCode config\n');
