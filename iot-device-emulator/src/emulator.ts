import {Actuators, Config, IPublisher, Shadow, TelemetrySample} from "./types";
import {createState, currentSample, nextSample} from "./telemetry";
import {applyDelta, createActuators} from "./actuators";
import {createPublisher} from "./publisher";
import {buildPayload, buildShadowState, logShadowError, resolveTopic, sleep} from "./utils";
import {createShadow} from "./shadow";

type Connection = Awaited<ReturnType<typeof createPublisher>>['connection'];
type State = ReturnType<typeof createState>;

export class Emulator {
    private readonly state: State = createState();
    private readonly actuators: Actuators = createActuators();
    private readonly topic: string;
    private shadow: Shadow | null = null;
    private running = true;

    constructor(
        private readonly config: Config,
        private readonly publisher: IPublisher,
        private readonly connection: Connection
    ) {
        this.topic = resolveTopic(config.topic, config.deviceId);
    }

    async start(): Promise<void> {
        if (this.connection) {
            this.shadow = createShadow(
                this.connection,
                this.config.deviceId,
                (delta: Record<string, unknown>): void => this.handleDelta(delta)
            );
            await this.shadow.subscribe();
            await this.publishShadow(nextSample(this.state, this.actuators));
        }
        console.log(
            `Emulatore avviato: device=${this.config.deviceId} mode=${this.config.mode} ` +
            `topic=${this.topic} interval=${this.config.intervalMs}ms`
        );

        while (this.running) {
            const sample = nextSample(this.state, this.actuators);
            await this.publishTelemetry(sample);
            await this.publishShadowSafe(sample);
            await sleep(this.config.intervalMs);
        }
    }

    async stop(): Promise<void> {
        this.running = false;
        try {
            await this.publisher.close();
        } finally {
            process.exit(0);
        }
    }

    private handleDelta(delta: Record<string, unknown>): void {
        const applicate: string[] = applyDelta(this.actuators, delta);
        if (applicate.length > 0) {
            this.publishShadow(currentSample(this.state)).catch(logShadowError);
        }
    }

    private async publishTelemetry(sample: TelemetrySample): Promise<void> {
        try {
            await this.publisher.publish(
                this.topic,
                buildPayload(this.config.deviceId, sample, this.actuators)
            );
        } catch (err) {
            console.error(`Errore publish: ${(err as Error).message}`);
        }
    }

    private async publishShadow(sample: TelemetrySample): Promise<void> {
        if (!this.shadow) {
            return
        }
        await this.shadow.publish(buildShadowState(sample, this.actuators));
    }

    private async publishShadowSafe(sample: TelemetrySample): Promise<void> {
        try {
            await this.publishShadow(sample);
        } catch (err) {
            logShadowError(err as Error);
        }
    }
}
