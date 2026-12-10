import type { Telemetry, TelemetryPublisher } from "./telemetry";

/** Adapter that writes one JSON document per line, without AWS dependencies. */
export class ConsoleTelemetryPublisher implements TelemetryPublisher {
  private readonly write: (text: string) => void;

  public constructor(
    write: (text: string) => void = (text) => {
      process.stdout.write(text);
    },
  ) {
    this.write = write;
  }

  public publish(telemetry: Readonly<Telemetry>): void {
    this.write(`${JSON.stringify(telemetry)}\n`);
  }
}
