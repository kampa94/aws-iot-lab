import {createPublisher} from './publisher';
import {loadConfig} from './config';
import {Emulator} from './emulator';
import {runSetShadow} from './argsParser';
import {createShadow} from './shadow';
import {errorMessage} from './errors';
import {IPublisher} from './types';

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.length > 0) {
        process.exitCode = runSetShadow(args);
        return;
    }

    let emulator: Emulator | undefined;
    let publisher: IPublisher | undefined;
    let stopRequested = false;
    const onSignal = (): void => {
        if (emulator) emulator.stop();
        else stopRequested = true;
    };

    // Registro i segnali prima della connessione per non perdere uno stop in avvio.
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    try {
        const config = loadConfig();
        const connected = await createPublisher(config);
        publisher = connected.publisher;
        const shadow = connected.connection ? createShadow(connected.connection, config.deviceId) : null;
        emulator = new Emulator(config, publisher, shadow);
        if (stopRequested) emulator.stop();
        await emulator.start();
    } finally {
        process.removeListener('SIGINT', onSignal);
        process.removeListener('SIGTERM', onSignal);
        if (publisher) await publisher.close();
    }
}

main().catch((error: unknown) => {
    console.error(`Errore: ${errorMessage(error)}`);
    process.exitCode = 1;
});
