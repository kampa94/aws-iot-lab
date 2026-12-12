import type { Clock } from "../clock";
import type { CoffeeService } from "../application/coffee-service";
import type { MachineSnapshot } from "../domain/coffee-machine";
import { DomainError } from "../domain/errors";
import type { mqtt } from "aws-iot-device-sdk-v2";

/**
 * Whitelisted desired-state delta, mirroring the backend contract.
 * Unknown fields in a delta are ignored: the device stays lenient.
 */
export interface DesiredDelta {
  readonly power?: "on" | "off";
  readonly waterMl?: number;
  readonly coffeeG?: number;
  readonly brew?: true;
}

/** Minimal shadow event surface used by the adapter; tests inject a fake. */
export interface ShadowDeltaEvent {
  readonly state?: unknown;
}

/** Result of a shadow read: only the sections the applier needs. */
export interface ShadowGetResult {
  readonly state?: {
    readonly desired?: unknown;
    readonly reported?: unknown;
    readonly delta?: unknown;
  };
}

export interface ShadowStateUpdate {
  readonly desired?: object;
  readonly reported?: object;
}

export interface ShadowDeltaStream {
  open(): void;
  close(): void;
  on(
    event: "incomingPublish",
    listener: (event: { message: ShadowDeltaEvent }) => void,
  ): void;
}

/** Minimal shadow service client surface; the AWS adapter implements it. */
export interface ShadowClientPort {
  getShadow(request: { thingName: string }): Promise<ShadowGetResult>;
  updateShadow(request: {
    thingName: string;
    state: ShadowStateUpdate;
  }): Promise<unknown>;
  createDeltaStream(config: { thingName: string }): ShadowDeltaStream;
  close(): void;
}

export type ShadowClientPortFactory = (
  connection: mqtt.MqttClientConnection,
) => ShadowClientPort;

export interface DeviceShadowOptions {
  readonly thingName: string;
  readonly service: CoffeeService;
  readonly clock: Clock;
  readonly writeErr: (text: string) => void;
  readonly createClientPort: ShadowClientPortFactory;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safeLevel(value: unknown): number | undefined {
  if (
    typeof value !== "number"
    || !Number.isSafeInteger(value)
    || value < 0
  ) {
    return undefined;
  }
  return value;
}

/** Picks the whitelisted fields from a raw shadow delta state. */
export function parseShadowDelta(state: unknown): DesiredDelta {
  if (typeof state !== "object" || state === null) {
    return {};
  }
  const source = state as Record<string, unknown>;
  const power = source.power === "on" || source.power === "off"
    ? source.power
    : undefined;
  const waterMl = safeLevel(source.waterMl);
  const coffeeG = safeLevel(source.coffeeG);
  const brew = source.brew === true ? true : undefined;
  if (
    power === undefined
    && waterMl === undefined
    && coffeeG === undefined
    && brew === undefined
  ) {
    return {};
  }
  return {
    ...(power === undefined ? {} : { power }),
    ...(waterMl === undefined ? {} : { waterMl }),
    ...(coffeeG === undefined ? {} : { coffeeG }),
    ...(brew === undefined ? {} : { brew }),
  };
}

/** Maps the machine snapshot to the shadow `reported` section. */
export function reportedFromSnapshot(
  snapshot: Readonly<MachineSnapshot>,
): object {
  return {
    state: snapshot.state,
    waterMl: snapshot.waterMl,
    coffeeG: snapshot.coffeeG,
    temperatureC: snapshot.temperatureC,
    espressosBrewed: snapshot.espressosBrewed,
    remainingBrewTimeMs: snapshot.remainingBrewTimeMs,
  };
}

function sameReported(
  left: object | undefined,
  right: object | undefined,
): boolean {
  if (left === undefined || right === undefined) {
    return false;
  }
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Classic-shadow digital twin: applies desired-state deltas to the machine
 * through the same CoffeeService handlers used by the CLI, then reports the
 * resulting snapshot. An unchanged snapshot is not republished, so an
 * unreachable desired target cannot loop between device and cloud.
 *
 * `brew: true` is a one-shot command. Once the delta has been processed the
 * flag is cleared from desired, including when the domain refuses it and the
 * reported snapshot is unchanged. Local CLI and REPL mutations are observed
 * on the service and reported the same way. The domain stays free of I/O.
 */
export class AwsIotDeviceShadow {
  private readonly options: DeviceShadowOptions;
  private readonly lastReported: Array<object | undefined> = [];
  private stream: ShadowDeltaStream | undefined;
  private client: ShadowClientPort | undefined;
  /** True while a cloud delta is applied, so the local observer does not double-publish. */
  private applyingDelta = false;

  public constructor(options: DeviceShadowOptions) {
    this.options = options;
    this.options.service.addStateListener(() => {
      this.onLocalStateChanged();
    });
  }

  /** Attaches to the live MQTT connection and resyncs with the cloud shadow. */
  public attach(connection: mqtt.MqttClientConnection): void {
    try {
      this.client = this.options.createClientPort(connection);
    } catch (error: unknown) {
      this.warn(`shadow client failed: ${describe(error)}.`);
      return;
    }

    try {
      const stream = this.client.createDeltaStream({
        thingName: this.options.thingName,
      });
      stream.on("incomingPublish", (event) => {
        void this.onDelta(event.message);
      });
      stream.open();
      this.stream = stream;
    } catch (error: unknown) {
      this.warn(`shadow delta subscription failed: ${describe(error)}.`);
    }

    void this.sync();
  }

  /** Releases the delta stream and the request-response shadow client. */
  public close(): void {
    try {
      this.stream?.close();
    } catch (error: unknown) {
      this.warn(`shadow delta close failed: ${describe(error)}.`);
    }
    this.stream = undefined;
    try {
      this.client?.close();
    } catch (error: unknown) {
      this.warn(`shadow client close failed: ${describe(error)}.`);
    }
    this.client = undefined;
  }

  private async sync(): Promise<void> {
    if (this.client === undefined) {
      return;
    }
    try {
      const result = await this.client.getShadow({
        thingName: this.options.thingName,
      });
      const clearDesiredBrew = this.apply(parseShadowDelta(result.state?.delta));
      await this.publishReported(clearDesiredBrew);
      return;
    } catch (error: unknown) {
      // A device never provisioned or without a shadow document yet.
      this.warn(`shadow resync skipped: ${describe(error)}.`);
    }
    await this.publishReported(false);
  }

  private async onDelta(event: ShadowDeltaEvent): Promise<void> {
    const clearDesiredBrew = this.apply(parseShadowDelta(event.state));
    await this.publishReported(clearDesiredBrew);
  }

  /** Publishes reported state after a CLI or REPL mutation. No-op during delta apply. */
  private onLocalStateChanged(): void {
    if (this.applyingDelta) {
      return;
    }
    void this.publishReported(false);
  }

  private apply(delta: DesiredDelta): boolean {
    this.applyingDelta = true;
    try {
      return this.applyDelta(delta);
    } finally {
      this.applyingDelta = false;
    }
  }

  private applyDelta(delta: DesiredDelta): boolean {
    const snapshot = this.options.service.snapshot();

    if (delta.waterMl !== undefined) {
      const target = delta.waterMl;
      if (target > snapshot.waterMl) {
        const amount = target - snapshot.waterMl;
        this.call("refillWater", () =>
          this.options.service.refillWater({ amount }));
      } else if (target < snapshot.waterMl) {
        this.warn(
          `desired waterMl ${target} is below the current level `
            + `${snapshot.waterMl}; the machine cannot drain water.`,
        );
      }
    }

    if (delta.coffeeG !== undefined) {
      const target = delta.coffeeG;
      if (target > snapshot.coffeeG) {
        const amount = target - snapshot.coffeeG;
        this.call("refillCoffee", () =>
          this.options.service.refillCoffee({ amount }));
      } else if (target < snapshot.coffeeG) {
        this.warn(
          `desired coffeeG ${target} is below the current level `
            + `${snapshot.coffeeG}; the machine cannot drain coffee.`,
        );
      }
    }

    if (delta.power === "on") {
      this.call("powerOn", () => this.options.service.powerOn());
    }
    if (delta.power === "off") {
      this.call("powerOff", () => this.options.service.powerOff());
    }

    if (delta.brew === true) {
      // Acknowledge the one-shot even when the domain refuses it. Leaving
      // desired.brew true would replay the command on the next reconnect.
      this.call("brew", () => this.options.service.brew());
      return true;
    }
    return false;
  }

  /** Invokes a CoffeeService handler; a domain refusal is warned, not fatal. */
  private call(operation: string, run: () => void): void {
    try {
      run();
    } catch (error: unknown) {
      if (error instanceof DomainError) {
        this.warn(`desired ${operation} refused: ${error.message}`);
        return;
      }
      throw error;
    }
  }

  private async publishReported(clearDesiredBrew: boolean): Promise<void> {
    const client = this.client;
    if (client === undefined) {
      return;
    }
    const reported = reportedFromSnapshot(this.options.service.snapshot());
    const previous = this.lastReported[0];
    const reportedChanged = !sameReported(previous, reported);
    // The one-shot acknowledgement must still go out when the snapshot is
    // unchanged. Republishing that same snapshot would not clear desired and
    // is what lets an unreachable target loop, so it stays omitted.
    if (!reportedChanged && !clearDesiredBrew) {
      return;
    }

    const state: { desired?: object; reported?: object } = {};
    if (clearDesiredBrew) {
      state.desired = { brew: null };
    }
    if (reportedChanged) {
      this.lastReported[0] = reported;
      state.reported = {
        ...reported,
        updatedAt: this.options.clock.now().toISOString(),
      };
    }

    try {
      await client.updateShadow({
        thingName: this.options.thingName,
        state,
      });
    } catch (error: unknown) {
      this.warn(`shadow report failed: ${describe(error)}.`);
      if (reportedChanged) {
        this.lastReported[0] = previous;
      }
    }
  }

  private warn(message: string): void {
    this.options.writeErr(`nesxpressed: aws iot shadow: ${message}\n`);
  }
}
