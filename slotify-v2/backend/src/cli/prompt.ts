import readline from 'node:readline';

let piped: AsyncIterator<string> | null = null;

/**
 * Reads one answer. In a terminal, typed characters are hidden when `hidden` is true.
 * When input is piped (for example from a script or a test), answers are read line by line.
 */
export async function ask(question: string, hidden = false): Promise<string> {
  if (!process.stdin.isTTY) {
    if (!piped) {
      const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
      piped = rl[Symbol.asyncIterator]() as AsyncIterator<string>;
    }
    process.stdout.write(question);
    const next = await piped.next();
    process.stdout.write('\n');
    return next.done ? '' : next.value;
  }
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const rlAny = rl as unknown as { _writeToOutput: (s: string) => void };
    if (hidden) rlAny._writeToOutput = (s: string) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, answer => {
      if (hidden) process.stdout.write('\n');
      rl.close();
      resolve(answer);
    });
  });
}
