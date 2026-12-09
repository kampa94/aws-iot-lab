import {createPublisher} from './publisher';
import {loadConfig} from "./utils";
import {Emulator} from "./emulator";
import {runSetShadow} from "./argsParser";


async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.length > 0) {
        runSetShadow(args);
        return;
    }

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