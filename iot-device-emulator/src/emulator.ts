import {Actuators, Config, IPublisher, Shadow, ShadowDelta, TelemetrySample} from './types';
import {createState, currentSample, nextSample} from './telemetry';
import {applyDelta, createActuators} from './actuators';
import {buildPayload, buildShadowState, resolveTopic} from './payload';
import {errorMessage} from './errors';

type State = ReturnType<typeof createState>;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        const timeout = setTimeout(onDone, ms);
        signal.addEventListener('abort', onDone, {once: true});
        if (signal.aborted) onDone();

        function onDone(): void {
            clearTimeout(timeout);
            signal.removeEventListener('abort', onDone);
            resolve();
        }
    });
}

export class Emulator {
    private readonly state: State = createState();
    private readonly actuators: Actuators = createActuators();
    private readonly topic: string;
    private readonly abortController = new AbortController();

    constructor(
        private readonly config: Config,
        private readonly publisher: IPublisher,
        private readonly shadow: Shadow | null
    ) {
        this.topic = resolveTopic(config.topic, config.deviceId);
    }

    async start(): Promise<void> {
        const signal = this.abortController.signal;
        if (this.shadow && !signal.aborted) {
            await this.shadow.subscribe((delta: ShadowDelta): Promise<void> => this.handleDelta(delta));
        }
        if (signal.aborted) return;

        console.log(
            `Emulatore avviato: device=${this.config.deviceId} mode=${this.config.mode} ` +
            `topic=${this.topic} interval=${this.config.intervalMs}ms`
        );

        while (!signal.aborted) {
            const sample = nextSample(this.state, this.actuators);
            await this.publishTelemetry(sample);
            if (!signal.aborted) await sleep(this.config.intervalMs, signal);
        }
    }

    stop(): void {
        if (this.abortController.signal.aborted) return;
        console.log('Arresto emulatore richiesto');
        this.abortController.abort();
    }

    private async handleDelta(delta: ShadowDelta): Promise<void> {
        if (this.abortController.signal.aborted) return;
        const applicate: string[] = applyDelta(this.actuators, delta);
        if (applicate.length > 0 && !this.abortController.signal.aborted) {
            await this.publishShadow(currentSample(this.state));
        }
    }

    private async publishTelemetry(sample: TelemetrySample): Promise<void> {
        try {
            await this.publisher.publish(
                this.topic,
                buildPayload(this.config.deviceId, sample, this.actuators)
            );
        } catch (error: unknown) {
            console.error(`Errore publish su ${this.topic}: ${errorMessage(error)}`);
        }
    }

    private async publishShadow(sample: TelemetrySample): Promise<void> {
        if (!this.shadow || this.abortController.signal.aborted) return;
        await this.shadow.publish(buildShadowState(sample, this.actuators));
    }
}
