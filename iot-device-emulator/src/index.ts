import {createPublisher} from './publisher';
import {loadConfig} from "./utils";
import {Emulator} from "./emulator";


async function main(): Promise<void> {
    const config = loadConfig();
    const {publisher, connection} = await createPublisher(config);
    const emulator = new Emulator(config, publisher, connection);

    process.on('SIGINT', emulator.stop.bind(emulator));
    await emulator.start();
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});