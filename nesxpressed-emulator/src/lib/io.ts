/** Minimal writable text target; stdout, stderr and injected streams satisfy it. */
export interface TextSink {
  write(text: string): unknown;
}

export type TextWriter = (text: string) => void;

/** Wraps a writable stream in the text-writer callback used across the app. */
export function streamWriter(stream: TextSink): TextWriter {
  return (text) => {
    stream.write(text);
  };
}

/** Default stdout text writer. */
export const defaultWriteOut: TextWriter = (text) => {
  process.stdout.write(text);
};

/** Default stderr text writer. */
export const defaultWriteErr: TextWriter = (text) => {
  process.stderr.write(text);
};
