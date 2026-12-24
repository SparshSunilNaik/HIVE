import { parentPort } from 'node:worker_threads';
import { asHiveError } from '../server/errors.ts';
import { TOOLS, type ToolContext } from './registry.ts';

parentPort!.on('message', ({ id, name, args, context }: { id: number; name: string; args: unknown; context: ToolContext }) => {
  try {
    parentPort!.postMessage({ id, result: TOOLS[name]!.run(args, context) });
  } catch (error) {
    const { code, message } = asHiveError(error);
    parentPort!.postMessage({ id, error: { code, message } });
  }
});
